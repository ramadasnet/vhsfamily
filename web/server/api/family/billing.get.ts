export default defineEventHandler(async event => {
    const {family} = await requireUser(event)
    const config = useRuntimeConfig(event).creem
    const enabled = creemEnabled()
    const [creditBalance, subscription] = await Promise.all([
        enabled && family.billingCustomerId ? getCreditBalance(family.billingCustomerId).catch(() => null) : null,
        enabled && family.billingSubscriptionId ? getCreemSubscription(family.billingSubscriptionId, AbortSignal.timeout(3000)).catch(() => null) : null
    ])
    const periodEndsAt = subscription?.current_period_end_date ? Date.parse(subscription.current_period_end_date) : NaN
    return {
        family: toFamilyDTO(family),
        canBuyCredits: enabled && !!config.creditsProductId,
        hasSubscription: !!family.billingSubscriptionId,
        subscription: subscription ? {
            status: subscription.status,
            periodEndsAt: Number.isFinite(periodEndsAt) ? periodEndsAt : null
        } : null,
        creditBalance,
        aiCreditPrice: Number(config.aiCreditPrice) || 0
    }
})
