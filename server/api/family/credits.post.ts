/**
 * One-time AI credits top-up: opens a hosted Creem checkout for the credits
 * product; the webhook links the purchase to the family's wallet.
 */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireOwner(event)
    const cfg = useRuntimeConfig(event)

    if (!creemEnabled() || !cfg.creem.creditsProductId) {
        throw createError({
            statusCode: 501,
            statusMessage: "AI credits are not available yet",
            data: {code: "billing_not_configured"}
        })
    }

    const url = await createCreemCheckout({
        productId: cfg.creem.creditsProductId,
        family,
        user,
        successUrl: `${cfg.public.siteUrl}/family?billing=credits#plan`
    })
    return {url}
})
