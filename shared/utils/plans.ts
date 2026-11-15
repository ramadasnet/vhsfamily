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

export function getPlanLimits(plan: Plan): PlanLimits {
    return PLAN_LIMITS[plan] ?? PLAN_LIMITS.free
}

export function canCreateAlbum(plan: Plan, currentAlbums: number): boolean {
    const {maxAlbums} = getPlanLimits(plan)
    return maxAlbums === null || currentAlbums < maxAlbums
}

export function canAddVideo(plan: Plan, currentVideos: number): boolean {
    const {maxVideos} = getPlanLimits(plan)
    return maxVideos === null || currentVideos < maxVideos
}
