import type {Plan, PlanLimits} from "../types"

export const GB = 1024 * 1024 * 1024

/**
 * Plan entitlements. Free is capped at 3 albums / 20 videos / 2 GB per file
 * plus 2 lifetime AI creations (extra ones can be bought with AI credits).
 * Premium is unlimited with 100 GB of included storage and 2 AI creations
 * per UTC month; overage is metered and billed via Creem.
 */
export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
    free: {
        plan: "free",
        maxAlbums: 3,
        maxVideos: 20,
        maxVideoBytes: 2 * GB,
        includedStorageBytes: null,
        includedAiCreations: 2,
        aiCreationsPeriod: "lifetime"
    },
    premium: {
        plan: "premium",
        maxAlbums: null,
        maxVideos: null,
        maxVideoBytes: 10 * GB,
        includedStorageBytes: 100 * GB,
        includedAiCreations: 2,
        aiCreationsPeriod: "month"
    }
}

/** Launch promo: every family gets Premium for free through February 15, 2027 (UTC). */
export const PREMIUM_PROMO_ENDS_AT = Date.UTC(2027, 1, 16)

export function premiumPromoActive(at = Date.now()): boolean {
    return at < PREMIUM_PROMO_ENDS_AT
}

/** The plan a family is entitled to: its billed plan, upgraded to Premium while the promo runs. */
export function effectivePlan(plan: Plan, at = Date.now()): Plan {
    return premiumPromoActive(at) ? "premium" : plan
}

export function getPlanLimits(plan: Plan, at = Date.now()): PlanLimits {
    return PLAN_LIMITS[effectivePlan(plan, at)] ?? PLAN_LIMITS.free
}

export function canCreateAlbum(plan: Plan, currentAlbums: number): boolean {
    const {maxAlbums} = getPlanLimits(plan)
    return maxAlbums === null || currentAlbums < maxAlbums
}

export function canAddVideo(plan: Plan, currentVideos: number): boolean {
    const {maxVideos} = getPlanLimits(plan)
    return maxVideos === null || currentVideos < maxVideos
}
