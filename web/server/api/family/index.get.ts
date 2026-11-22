import {eq, desc} from "drizzle-orm"

export default defineEventHandler(async (event) => {
    const {family} = await requireUser(event)
    const members = await db.select().from(tables.users).where(eq(tables.users.familyId, family.id)).orderBy(desc(tables.users.role), tables.users.createdAt)

    // Wallet balance is a live Creem call; failures must never break the page.
    const cfg = useRuntimeConfig(event).creem
    const enabled = creemEnabled()
    let creditBalance: number | null = null
    if (enabled && family.billingCustomerId) {
        creditBalance = await getCreditBalance(family.billingCustomerId).catch(() => null)
    }

    return {
        family: toFamilyDTO(family),
        members: members.map(toMemberDTO),
        limits: getPlanLimits(family.plan),
        usage: await familyUsage(family.id, family.plan),
        billing: {
            enabled,
            canBuyCredits: enabled && !!cfg.creditsProductId,
            creditBalance,
            aiCreditPrice: Number(cfg.aiCreditPrice) || 0
        }
    }
})
