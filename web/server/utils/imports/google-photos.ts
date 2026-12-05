import { and, eq } from 'drizzle-orm'
import type { ImportSession, ImportableItem, MediaFetchResult, MediaImportProvider } from './types'

export const GOOGLE_PHOTOS_PROVIDER = 'google_photos'
export const GOOGLE_PHOTOS_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'

const PICKER_API = 'https://photospicker.googleapis.com/v1'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

interface PickerSession {
  id: string
  pickerUri: string
  pollingConfig?: { pollInterval?: string, timeoutIn?: string }
  expireTime?: string
  mediaItemsSet?: boolean
}

interface PickedMediaItem {
  id: string
  createTime: string
  type: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED'
  mediaFile: {
    baseUrl: string
    mimeType: string
    filename: string
    mediaFileMetadata?: {
      width?: number
      height?: number
      videoMetadata?: { fps?: number, processingStatus?: string }
    }
  }
}

function parseDurationSeconds(v?: string): number | null {
  if (!v) return null
  const m = /^([\d.]+)s$/.exec(v)
  return m ? Number(m[1]) : null
}

async function getAccount(userId: string) {
  const [account] = await db
    .select()
    .from(tables.oauthAccounts)
    .where(and(eq(tables.oauthAccounts.userId, userId), eq(tables.oauthAccounts.provider, GOOGLE_PHOTOS_PROVIDER)))
    .limit(1)
  return account ?? null
}

/** Returns a valid access token, refreshing it with the stored refresh token when expired. */
async function getAccessToken(userId: string): Promise<string> {
  const account = await getAccount(userId)
  if (!account?.accessToken) {
    throw createError({ statusCode: 412, statusMessage: 'Google Photos is not connected', data: { code: 'not_connected' } })
  }

  const expiresAt = account.accessTokenExpiresAt?.getTime() ?? 0
  const stillValid = expiresAt > Date.now() + 60_000
  if (stillValid) return account.accessToken

  if (!account.refreshToken) {
    throw createError({ statusCode: 412, statusMessage: 'Google Photos access expired, please reconnect', data: { code: 'not_connected' } })
  }

  const cfg = publicRuntimeConfig()
  const clientId = cfg.googlePhotos.clientId || cfg.oauth.google.clientId
  const clientSecret = cfg.googlePhotos.clientSecret || cfg.oauth.google.clientSecret

  const refreshed = await $fetch<{ access_token: string, expires_in: number, scope?: string }>(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: account.refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  }).catch(() => null)

  if (!refreshed?.access_token) {
    throw createError({ statusCode: 412, statusMessage: 'Google Photos access expired, please reconnect', data: { code: 'not_connected' } })
  }

  await db
    .update(tables.oauthAccounts)
    .set({
      accessToken: refreshed.access_token,
      accessTokenExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
      updatedAt: now(),
    })
    .where(eq(tables.oauthAccounts.id, account.id))

  return refreshed.access_token
}

function toSession(s: PickerSession): ImportSession {
  const interval = parseDurationSeconds(s.pollingConfig?.pollInterval) ?? 3
  return {
    id: s.id,
    pickerUri: s.pickerUri,
    itemsReady: !!s.mediaItemsSet,
    pollIntervalMs: Math.max(1500, Math.round(interval * 1000)),
    expiresAt: s.expireTime ? new Date(s.expireTime) : null,
  }
}

function toItem(m: PickedMediaItem): ImportableItem {
  const meta = m.mediaFile.mediaFileMetadata
  return {
    id: m.id,
    filename: m.mediaFile.filename,
    mimeType: m.mediaFile.mimeType,
    createdAt: m.createTime ? new Date(m.createTime) : null,
    durationMs: null, // Picker API doesn't expose duration; the player reads it from the file.
    width: meta?.width ?? null,
    height: meta?.height ?? null,
    // `-no` removes the play-button overlay from video thumbnails.
    thumbnailUrl: `${m.mediaFile.baseUrl}=w1280-h720-no`,
    // `=dv` downloads a high quality transcoded version of the video.
    mediaUrl: `${m.mediaFile.baseUrl}=dv`,
  }
}

export const googlePhotosProvider: MediaImportProvider = {
  id: GOOGLE_PHOTOS_PROVIDER,
  label: 'Google Photos',

  async isConnected(userId) {
    const account = await getAccount(userId)
    return !!(account?.accessToken || account?.refreshToken)
  },

  async createSession(userId) {
    const token = await getAccessToken(userId)
    const session = await $fetch<PickerSession>(`${PICKER_API}/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: {},
    })
    return toSession(session)
  },

  async getSession(userId, sessionId) {
    const token = await getAccessToken(userId)
    const session = await $fetch<PickerSession>(`${PICKER_API}/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    return toSession(session)
  },

  async deleteSession(userId, sessionId) {
    const token = await getAccessToken(userId)
    await $fetch(`${PICKER_API}/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {})
  },

  async listSelectedItems(userId, sessionId) {
    const token = await getAccessToken(userId)
    const items: ImportableItem[] = []
    let pageToken: string | undefined
    do {
      const page = await $fetch<{ mediaItems?: PickedMediaItem[], nextPageToken?: string }>(`${PICKER_API}/mediaItems`, {
        headers: { Authorization: `Bearer ${token}` },
        query: { sessionId, pageSize: 100, pageToken },
      })
      for (const m of page.mediaItems ?? []) {
        if (m.type !== 'VIDEO') continue
        items.push(toItem(m))
      }
      pageToken = page.nextPageToken
    } while (pageToken)
    return items
  },

  async fetchMedia(userId, item): Promise<MediaFetchResult> {
    if (!item.mediaUrl) throw createError({ statusCode: 422, statusMessage: 'Item has no downloadable media' })
    const token = await getAccessToken(userId)
    const res = await fetch(item.mediaUrl, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok || !res.body) {
      throw createError({ statusCode: 502, statusMessage: `Google Photos download failed (${res.status})` })
    }
    const len = res.headers.get('content-length')
    return {
      stream: res.body as ReadableStream<Uint8Array>,
      mimeType: res.headers.get('content-type')?.split(';')[0] || item.mimeType || 'video/mp4',
      sizeBytes: len ? Number(len) : null,
    }
  },

  async fetchThumbnail(userId, item) {
    if (!item.thumbnailUrl) return null
    const token = await getAccessToken(userId)
    const res = await fetch(item.thumbnailUrl, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
    if (!res?.ok) return null
    const buf = await res.arrayBuffer()
    return new Blob([buf], { type: res.headers.get('content-type') || 'image/jpeg' })
  },
}
