import {and, count, eq, gte, inArray, isNull} from "drizzle-orm"
import type {Family} from "../db/schema"
import type {Plan} from "~~/shared/types"

/**
 * Billing state on the family row (plan + Creem customer/subscription ids).
 * The Creem webhook is the only writer in production; in development the plan
 * can be toggled instantly from the Family page.
 *
 * AI gate: each plan includes `includedAiCreations` album covers (lifetime on
 * Free, per UTC month on Premium). Beyond that, Premium creations are billed
 * through Creem's AI meter and Free creations are debited from the prepaid
 * credit wallet; both soft-block with 402 when the wallet can't cover them.
 */
export async function updateFamilyBilling(familyId: string, fields: {plan?: Plan; customerId?: string | null; subscriptionId?: string | null}, {onlyActive = false} = {}) {
    const set: Partial<typeof tables.families.$inferInsert> = {updatedAt: now()}
    if (fields.plan !== undefined) set.plan = fields.plan
    if (fields.customerId !== undefined) set.billingCustomerId = fields.customerId
    if (fields.subscriptionId !== undefined) set.billingSubscriptionId = fields.subscriptionId
    const [updated] = await db.update(tables.families).set(set)
        .where(and(eq(tables.families.id, familyId), onlyActive ? isNull(tables.families.deletingAt) : undefined))
        .returning({id: tables.families.id})
    return !!updated
}

/** AI creations used: all time on Free, current UTC month on Premium. */
export async function countAiCreations(family: Pick<Family, "id" | "plan">): Promise<number> {
    const conditions = [eq(tables.aiJobs.familyId, family.id), eq(tables.aiJobs.kind, "album_cover"), inArray(tables.aiJobs.status, ["done", "running"])]
    if (getPlanLimits(family.plan).aiCreationsPeriod === "month") {
        conditions.push(gte(tables.aiJobs.createdAt, startOfUtcMonth()))
    }
    const [row] = await db
        .select({n: count()})
        .from(tables.aiJobs)
        .where(and(...conditions))
    return row?.n ?? 0
}

/** How a creation is paid for: free allowance, Premium AI meter, or a wallet debit to reverse on failure. */
export type AiCharge = {kind: "included"} | {kind: "metered"} | {kind: "debited"; accountId: string; transactionId: string}

/**
 * Checks whether the family may create another AI cover. Returns null instead
 * of throwing when `includedOnly` is set (background auto-covers must never
 * spend paid credits). Otherwise throws 402 `ai_credits_required` when the
 * creation can't be covered by the included allowance or the Creem wallet.
 */
export async function reserveAiCreation(family: Family, jobId: string, opts: {includedOnly?: boolean} = {}): Promise<AiCharge | null> {
    const limits = getPlanLimits(family.plan)
    const used = await countAiCreations(family)
    if (used < limits.includedAiCreations) return {kind: "included"}
    if (opts.includedOnly) return null

    const message = limits.aiCreationsPeriod === "month" ? "You have used the AI creations included this month. Buy AI credits to create more." : "You have used the 2 free AI creations. Buy AI credits to create more."
    const price = Number(publicRuntimeConfig().creem.aiCreditPrice) || 0
    if (!creemEnabled() || price <= 0 || !family.billingCustomerId) {
        throw createError({statusCode: 402, statusMessage: message, data: {code: "ai_credits_required"}})
    }

    if (family.plan === "premium") {
        // Creem bills extra creations through the AI meter, settled from the wallet.
        const balance = await getCreditBalance(family.billingCustomerId)
        if (balance >= price) return {kind: "metered"}
        throw createError({statusCode: 402, statusMessage: message, data: {code: "ai_credits_required"}})
    }

    // Free: charge the wallet upfront so a failure never costs a credit.
    const debit = await debitCredits(family.billingCustomerId, price, `ai:${jobId}`)
    return {kind: "debited", ...debit}
}

/** Retries a Creem call a few times to ride out transient failures. */
async function retryCreem<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
    let lastErr: unknown
    for (let i = 0; i < attempts; i++) {
        try {
            return await fn()
        } catch (err) {
            lastErr = err
            if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)))
        }
    }
    throw lastErr
}

/**
 * Reports a successful creation to Creem's AI meter. Only Premium usage is
 * metered (Creem's free_allowance covers the 2 included creations); Free
 * creations are billed via wallet debits in `reserveAiCreation` instead.
 * Retries transient failures; a final failure is logged (event_id is idempotent).
 */
export async function settleAiCreation(family: Family, jobId: string): Promise<void> {
    if (family.plan !== "premium" || !family.billingCustomerId || !creemEnabled()) return
    const customerId = family.billingCustomerId
    try {
        await retryCreem(`report AI usage for job ${jobId}`, () =>
            ingestUsageEvents([
                {
                    name: publicRuntimeConfig().creem.aiEventName,
                    customer_id: customerId,
                    event_id: `ai:${jobId}`,
                    timestamp: now().toISOString(),
                    properties: {kind: "album_cover"}
                }
            ])
        )
    } catch (err) {
        console.error(`[billing] failed to report AI usage for job ${jobId}`, err)
    }
}

/** Reverses a wallet debit when the generation it paid for failed. Retries transient failures. */
export async function releaseAiCreation(charge: AiCharge | null): Promise<void> {
    if (charge?.kind !== "debited") return
    try {
        await retryCreem(`reverse credit debit ${charge.transactionId}`, () => reverseCredits(charge.accountId, charge.transactionId))
    } catch (err) {
        console.error(`[billing] failed to reverse credit debit ${charge.transactionId}`, err)
    }
}

function startOfUtcMonth(): Date {
    const d = now()
    d.setUTCDate(1)
    d.setUTCHours(0, 0, 0, 0)
    return d
}
