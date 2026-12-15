import {eq} from "drizzle-orm"
import type {Family} from "../../db/schema"

/** Subscription statuses that keep the Premium plan active. */
const PREMIUM_STATUSES = ["active", "trialing", "past_due", "scheduled_cancel"]

interface CreemWebhookPayload {
    id?: string
    eventType?: string
    created_at?: string
    object?: Record<string, unknown>
}

/**
 * Creem webhook receiver (signature = hex HMAC-SHA256 of the raw body).
 * Handlers are state-based, not event-based, so retried or out-of-order
 * deliveries converge to the same result: checkout completions attach the
 * Creem customer, and subscriptions are re-fetched before updating the plan.
 */
export default defineEventHandler(async (event) => {
    const signature = getRequestHeader(event, "creem-signature") ?? null
    const rawBody = await readRawBody(event, "utf8")
    if (!rawBody || !(await verifyCreemSignature(rawBody, signature))) {
        throw createError({statusCode: 401, statusMessage: "Invalid webhook signature"})
    }

    const payload = JSON.parse(rawBody) as CreemWebhookPayload
    const type = payload.eventType ?? ""
    const object = payload.object ?? {}

    if (type === "checkout.completed") {
        const familyId = (object.metadata as Record<string, unknown> | undefined)?.familyId
        const order = object.order as Record<string, unknown> | undefined
        const customerId = creemObjectId(object.customer) ?? creemObjectId(order?.customer)
        if (typeof familyId === "string") {
            const subscriptionId = creemObjectId(object.subscription)
            if (subscriptionId) await applySubscription(await getCreemSubscription(subscriptionId), familyId)
            if (customerId) await updateFamilyBilling(familyId, {customerId}, {onlyActive: true})
        }
        return {received: true}
    }

    // Fetch errors bubble up as 5xx so Creem retries the delivery.
    if (type.startsWith("subscription.")) {
        const sub = typeof object.id === "string" ? await getCreemSubscription(object.id) : null
        if (sub) await applySubscription(sub)
        return {received: true}
    }

    return {received: true}
})

/** Syncs the family's plan and billing ids from a freshly fetched subscription. */
async function applySubscription(sub: {id: string; status: string; product?: string | {id?: string}; customer?: string | {id?: string}; metadata?: Record<string, unknown>}, checkoutFamilyId?: string) {
    const cfg = publicRuntimeConfig().creem
    const productId = typeof sub.product === "object" ? sub.product?.id : sub.product
    if (!cfg.premiumProductId || productId !== cfg.premiumProductId) return

    const premium = PREMIUM_STATUSES.includes(sub.status)

    // Find the family via checkout metadata, else via the stored subscription id.
    const metaFamilyId = typeof sub.metadata?.familyId === "string" ? sub.metadata.familyId : checkoutFamilyId
    const byMeta = typeof metaFamilyId === "string" ? await db.select().from(tables.families).where(eq(tables.families.id, metaFamilyId)).limit(1) : []
    const family: Family | undefined = byMeta[0] ?? (await db.select().from(tables.families).where(eq(tables.families.billingSubscriptionId, sub.id)).limit(1))[0]
    const familyId = family?.id ?? metaFamilyId
    if (!familyId) return

    // An inactive old subscription must not downgrade a newer one.
    if (family?.billingSubscriptionId && family.billingSubscriptionId !== sub.id && !premium) return

    if (family && await updateFamilyBilling(familyId, {
        plan: premium ? "premium" : "free",
        customerId: creemObjectId(sub.customer) ?? undefined,
        ...(premium ? {subscriptionId: sub.id} : {})
    }, {onlyActive: true})) return

    if (sub.status === "canceled" || sub.status === "expired") return
    // Billing preflight can still roll back. Retry rather than cancel a surviving family's subscription.
    const [current] = await db.select({deletingAt: tables.families.deletingAt}).from(tables.families)
        .where(eq(tables.families.id, familyId)).limit(1)
    if (current && (current.deletingAt?.getTime() ?? 0) <= 0) {
        throw createError({statusCode: 503, statusMessage: "Family billing is being updated; retry the webhook"})
    }
    await cancelCreemSubscription(sub.id)
}

/** Creem references can be objects or bare id strings. */
function creemObjectId(value: unknown): string | null {
    if (typeof value === "string") return value
    if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
        return value.id
    }
    return null
}
