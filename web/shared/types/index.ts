/**
 * Types shared between the Nuxt app (client) and the Nitro server.
 * Everything in `shared/types` is auto-imported on both sides.
 */
import type {MessageKey} from "../i18n"

export type Plan = "free" | "premium"
export type FamilyRole = "owner" | "member"
export type VideoStatus = "uploading" | "ready" | "failed"
/** Photos are stored and listed like videos, flagged by `mediaType`. */
export type MediaType = "video" | "photo"
export type VideoSource = "upload" | "google_photos" | "apple_photos" | "vhs_ripper" | "highlights"
export type CoverStatus = "none" | "generating" | "ready" | "failed"
export type AuthProvider = "google" | "apple" | "microsoft"

export interface PlanLimits {
    plan: Plan
    maxAlbums: number | null
    maxVideos: number | null
    /** Max size of a single video file in bytes. */
    maxVideoBytes: number
    /** Storage included in the plan; usage beyond it is billed (Premium only). */
    includedStorageBytes: number | null
    /** AI creations covered by the plan per `aiCreationsPeriod`. */
    includedAiCreations: number
    /** Whether `includedAiCreations` is a lifetime total or renews each UTC month. */
    aiCreationsPeriod: "lifetime" | "month"
}

export interface PlanUsage {
    albums: number
    videos: number
    /** Total size in bytes of non-failed videos and photos. */
    storageBytes: number
    /** AI creations used (lifetime on Free, current UTC month on Premium). */
    aiCreations: number
}

export interface SessionUser {
    id: string
    name: string
    email: string | null
    avatarUrl: string | null
    familyId: string
    role: FamilyRole
    locale: string | null
}

export interface FamilyDTO {
    id: string
    name: string
    /** Plan the family is entitled to right now (Premium while the launch promo runs). */
    plan: Plan
    /** Set while the family has Premium only through the launch promo: when it ends (epoch ms). */
    promoEndsAt: number | null
    createdAt: number
}

export interface FamilyMemberDTO {
    id: string
    name: string
    email: string | null
    avatarUrl: string | null
    role: FamilyRole
    createdAt: number
}

export interface FamilyInviteDTO {
    id: string
    token: string
    email: string | null
    url: string
    invitedByName: string
    expiresAt: number
    acceptedAt: number | null
    /** When the invitation email was sent; null when only the link exists. */
    emailedAt: number | null
    createdAt: number
}

/** `limited`: too many invitation emails lately; `unavailable`: this server can't send email. */
export type InviteEmailStatus = "sent" | "failed" | "limited" | "unavailable"

/** A new invite, with what happened to its email; null when no address was given. */
export interface CreatedInviteDTO extends FamilyInviteDTO {
    emailStatus: InviteEmailStatus | null
}

export interface InvitePreviewDTO {
    familyName: string
    invitedByName: string
    memberCount: number
    expiresAt: number
    valid: boolean
}

export interface AlbumDTO {
    id: string
    name: string
    description: string | null
    coverUrl: string | null
    coverStatus: CoverStatus
    /** Number of videos the album had when the cover was generated (0 = never). */
    coverVideoCount: number
    videoCount: number
    createdAt: number
    updatedAt: number
}

export interface VideoDTO {
    id: string
    albumId: string
    albumName: string
    title: string
    description: string | null
    /** Streaming URL (range-request capable). */
    streamUrl: string
    thumbnailUrl: string | null
    mimeType: string
    sizeBytes: number
    durationSec: number | null
    width: number | null
    height: number | null
    status: VideoStatus
    mediaType: MediaType
    source: VideoSource | string
    recordedAt: number | null
    location: MediaLocation | null
    uploadedByName: string
    createdAt: number
    /** Present when the current user has watch progress on this video. */
    progress?: {
        positionSec: number
        durationSec: number
        completed: boolean
    }
}

export type GeocodingProvider = 'locationiq' | 'geoapify'

export interface MediaLocation {
    latitude: number
    longitude: number
    name: string | null
    provider: GeocodingProvider | null
}

export interface CityLocation extends MediaLocation {
    name: string
    provider: GeocodingProvider
}

export interface CitySuggestion {
    name: string
    provider: GeocodingProvider
    token: string
}

export interface TimelineEntry {
    albumId: string
    albumName: string
    timestamp: number
    media: Pick<VideoDTO, "id" | "title" | "mediaType" | "thumbnailUrl" | "location"> | null
}

export interface MeResponse {
    user: SessionUser
    family: FamilyDTO
    limits: PlanLimits
    usage: PlanUsage
    connectedProviders: string[]
}

/** Returned by POST /api/auth/app/token when the desktop app exchanges a login code. */
export interface AppTokenResponse {
    token: string
    user: SessionUser
    family: FamilyDTO
}

export interface HomeFeed {
    featured: VideoDTO | null
    continueWatching: VideoDTO[]
    recentlyAdded: VideoDTO[]
    albums: Array<AlbumDTO & {videos: VideoDTO[]}>
}

export interface UploadInitResponse {
    videoId: string
    uploadId: string
    objectKey: string
    /** Suggested part size in bytes. */
    partSize: number
}

export interface UploadedPart {
    partNumber: number
    etag: string
}

export interface GooglePhotosSessionDTO {
    id: string
    pickerUri: string
    mediaItemsSet: boolean
    pollIntervalMs: number
    expireTime: string
}

export interface GooglePhotosPickedItem {
    id: string
    mediaType: MediaType
    /** Opaque sealed reference to the provider item; pass it back to import. */
    ref: string
    filename: string
    mimeType: string
    createTime: string
    durationMs: number | null
    thumbnailUrl: string | null
    width: number | null
    height: number | null
}

export type ImportItemStatus = "queued" | "running" | "done" | "skipped" | "failed"

/** A background import and its per-item progress, as stored on the server. */
export interface ImportJobDTO {
    id: string
    provider: string
    albumId: string
    albumName: string
    createdAt: number
    finishedAt: number | null
    /** Number of items in the import. */
    total: number
    counts: Record<ImportItemStatus, number>
    /** Only the running and failed items (the rest are summed up in `counts`). */
    items: Array<{id: string; filename: string; mediaType: MediaType; status: ImportItemStatus; error: string | null}>
}

/** What an AI model does for a film: write the title, write a caption per moment, or help choose the moments. */
export type HighlightAiStep = "title" | "caption" | "judge"
export type HighlightMood = "warm" | "upbeat" | "nostalgic" | "calm"
export type HighlightState = "queued" | "looking" | "choosing" | "rendering" | "ready" | "saved" | "failed" | "cancelled" | "expired"
/**
 * Why a film (or its last re-edit) stopped: `no_moments` nothing usable in the album, `budget` it reached the
 * most one film may cost, `music` the chosen music can't be played, `engine` it kept failing.
 */
export type HighlightError = "no_moments" | "budget" | "music" | "engine"
/** One of the app's own tracks, or one the member uploaded. */
export type HighlightMusic = {kind: "track" | "upload"; id: string}

interface MusicDTO {
    id: string
    title: string
    seconds: number
    /** Streams the whole file (authenticated, with range support): to listen before choosing, or to make a film on the phone. */
    url: string
}

/** One of the app's own tracks. Free to use, also commercially and without credit (CC0). */
export interface MusicTrackDTO extends MusicDTO {
    kind: "track"
    artist: string
    /** The mood it suits best; any track goes with any mood. */
    mood: HighlightMood
    /** Page with the track and its licence. */
    source: string
}

/** Music a member uploaded. Nobody else sees it. */
export interface MusicUploadDTO extends MusicDTO {
    kind: "upload"
    sizeBytes: number
    createdAt: number
}

export interface MusicResponse {
    tracks: MusicTrackDTO[]
    uploads: MusicUploadDTO[]
    /** What may be uploaded. Not `available` while cloud films are off or the plan doesn't include them. */
    upload: {available: boolean; types: string[]; maxBytes: number; minSeconds: number; maxSeconds: number; maxFiles: number}
}

export interface HighlightSceneDTO {
    /** Identifies the scene when it is kept, moved or captioned in a re-edit. */
    id: string
    mediaId: string
    mediaType: MediaType
    startSec: number
    seconds: number
    caption: string
}

/** A film of an album made in the cloud. Only the member who started it sees it until it is saved. */
export interface HighlightDTO {
    id: string
    albumId: string
    state: HighlightState
    /** 0 to 1, over the current run. */
    progress: number
    mood: HighlightMood
    seconds: number
    portrait: boolean
    music: HighlightMusic | null
    title: string | null
    subtitle: string | null
    scenes: HighlightSceneDTO[]
    /** Set as soon as there is a film; during a re-edit it is still the previous one. */
    filmUrl: string | null
    posterUrl: string | null
    filmBytes: number | null
    filmSeconds: number | null
    /** Photos and videos that couldn't be used. */
    skipped: number
    error: HighlightError | null
    editsLeft: number
    /** When an unsaved film is deleted. */
    expiresAt: number | null
    savedVideoId: string | null
    createdAt: number
    updatedAt: number
}

/** What a member agrees to before a film is made in the cloud, translated. Show all of it, and send back its `version`. */
export interface HighlightConsentText {
    version: string
    title: string
    intro: string
    sections: {title: string; text: string}[]
    /** The confirmation every film needs. */
    people: string
    /** The optional permission for AI models; null when none is used. */
    ai: {title: string; label: string; intro: string; uses: string[]; details: string[]} | null
    /** Label and path of the privacy policy. */
    policy: string
    policyUrl: string
}

export interface AlbumHighlightsResponse {
    cloud: {
        /** False while the feature is off, on this server or for this plan. Films made earlier are still listed. */
        available: boolean
        /** The feature is on, but needs Premium. */
        needsPremium: boolean
        /** Films this member can still make of this album this month. */
        filmsLeft: number
        /** Films per album and member each month, re-edits per film, and days an unsaved film is kept. */
        limits: {films: number; edits: number; draftDays: number}
        /**
         * `version` is the wording to show; `given` is false until this member agreed to exactly that one.
         * `stored` is true while any consent of theirs is kept, also to older wording, and can be withdrawn.
         * `steps` is what AI models do when the member agrees to `ai`; without any there is nothing to ask.
         */
        consent: {version: string; given: boolean; stored: boolean; ai: boolean; steps: HighlightAiStep[]}
    }
    films: HighlightDTO[]
}

/** Video filters applied in the player (purely client-side CSS). */
export interface VideoFilterPreset {
    id: string
    /** i18n key of the filter name, under `filters`. */
    labelKey: MessageKey
    /** i18n key of the filter description, under `filters`. */
    descriptionKey: MessageKey
    /** CSS `filter` value applied to the <video> element. */
    css: string
    /** Optional overlay effects rendered above the video. */
    overlay?: "vignette" | "grain" | "scanlines" | "vhs"
}
