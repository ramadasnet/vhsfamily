import type { Plan, PlanLimits } from '../types'

export const GB = 1024 * 1024 * 1024

/**
 * Plan entitlements. Free accounts are capped at 3 albums / 20 videos,
 * Premium is unlimited. Prices & the payment provider are decided later.
 */
export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    plan: 'free',
    maxAlbums: 3,
    maxVideos: 20,
    maxVideoBytes: 2 * GB,
  },
  premium: {
    plan: 'premium',
    maxAlbums: null,
    maxVideos: null,
    maxVideoBytes: 10 * GB,
  },
}

export function getPlanLimits(plan: Plan): PlanLimits {
  return PLAN_LIMITS[plan] ?? PLAN_LIMITS.free
}

export function canCreateAlbum(plan: Plan, currentAlbums: number): boolean {
  const { maxAlbums } = getPlanLimits(plan)
  return maxAlbums === null || currentAlbums < maxAlbums
}

export function canAddVideo(plan: Plan, currentVideos: number): boolean {
  const { maxVideos } = getPlanLimits(plan)
  return maxVideos === null || currentVideos < maxVideos
}
