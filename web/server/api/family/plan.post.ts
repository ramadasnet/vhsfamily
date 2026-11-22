import {z} from "zod"

const schema = z.object({
    plan: z.enum(["free", "premium"])
})

/**
 * Plan changes through Creem: upgrading opens a hosted checkout, everything
 * else opens the customer portal. Without Creem configured, upgrading returns
 * 501; in development the plan can be toggled freely so the Premium
 * experience can be tested end-to-end.
 */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireOwner(event)
    const body = await readValidatedBody(event, schema.parse)
    const cfg = useRuntimeConfig(event)

    if (import.meta.dev && !creemEnabled()) {
        await updateFamilyBilling(family.id, {plan: body.plan})
        return {plan: body.plan, dev: true}
    }

    if (!creemEnabled()) {
        throw createError({
            statusCode: 501,
            statusMessage: "Premium subscriptions are coming soon",
            data: {code: "billing_not_configured"}
        })
    }

    const siteUrl = cfg.public.siteUrl
    if (body.plan === "premium" && family.plan !== "premium") {
        const url = await createCreemCheckout({
            productId: cfg.creem.premiumProductId,
            family,
            user,
            successUrl: `${siteUrl}/family?billing=premium#plan`
        })
        return {url}
    }

    if (!family.billingCustomerId) {
        throw createError({statusCode: 409, statusMessage: "No billing account yet", data: {code: "billing_no_customer"}})
    }
    return {url: await createCreemPortalLink(family.billingCustomerId)}
})
