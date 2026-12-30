import type { Album, Family, FamilyInvite, User, Video, WatchProgress } from '../db/schema'
import type { AlbumDTO, FamilyDTO, FamilyInviteDTO, FamilyMemberDTO, MediaLocation, VideoDTO } from '~~/shared/types'

export function toMediaLocation(latitude: number | null, longitude: number | null, name: string | null, provider: MediaLocation['provider']): MediaLocation | null {
  return latitude !== null && longitude !== null ? { latitude, longitude, name, provider } : null
}

export function toFamilyDTO(f: Family): FamilyDTO {
  const promoEndsAt = f.plan === 'free' && premiumPromoActive() ? PREMIUM_PROMO_ENDS_AT : null
  return { id: f.id, name: f.name, plan: effectivePlan(f.plan), promoEndsAt, createdAt: f.createdAt.getTime() }
}

export function toMemberDTO(u: User): FamilyMemberDTO {
  return {
    id: u.id,
    name: u.name,
    email: u.email ?? null,
    avatarUrl: u.avatarUrl ?? null,
    role: u.role,
    createdAt: u.createdAt.getTime(),
  }
}

export function toInviteDTO(i: FamilyInvite, invitedByName: string, siteUrl: string): FamilyInviteDTO {
  return {
    id: i.id,
    token: i.token,
    email: i.email ?? null,
    url: `${siteUrl.replace(/\/$/, '')}/invite/${i.token}`,
    invitedByName,
    expiresAt: i.expiresAt.getTime(),
    acceptedAt: i.acceptedAt?.getTime() ?? null,
    emailedAt: i.emailedAt?.getTime() ?? null,
    createdAt: i.createdAt.getTime(),
  }
}

export function toAlbumDTO(a: Album, videoCount: number): AlbumDTO {
  return {
    id: a.id,
    name: a.name,
    description: a.description ?? null,
    coverUrl: a.coverStatus === 'ready' ? mediaUrl(a.coverKey, a.updatedAt) : null,
    coverStatus: a.coverStatus,
    coverVideoCount: a.coverVideoCount,
    videoCount,
    createdAt: a.createdAt.getTime(),
    updatedAt: a.updatedAt.getTime(),
  }
}

export function toVideoDTO(
  v: Video,
  extra: { albumName: string, uploadedByName: string, progress?: WatchProgress | null },
): VideoDTO {
  return {
    id: v.id,
    albumId: v.albumId,
    albumName: extra.albumName,
    title: v.title,
    description: v.description ?? null,
    streamUrl: mediaUrl(v.objectKey)!,
    thumbnailUrl: mediaUrl(v.thumbnailKey, v.updatedAt),
    mimeType: v.mimeType,
    sizeBytes: v.sizeBytes,
    durationSec: v.durationSec ?? null,
    width: v.width ?? null,
    height: v.height ?? null,
    status: v.status,
    mediaType: v.mediaType,
    source: v.source,
    recordedAt: v.recordedAt?.getTime() ?? null,
    location: toMediaLocation(v.latitude, v.longitude, v.locationName, v.locationProvider),
    uploadedByName: extra.uploadedByName,
    createdAt: v.createdAt.getTime(),
    progress: extra.progress
      ? {
          positionSec: extra.progress.positionSec,
          durationSec: extra.progress.durationSec,
          completed: extra.progress.completed,
        }
      : undefined,
  }
}
