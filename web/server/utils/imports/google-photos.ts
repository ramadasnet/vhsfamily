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

interface GoogleErrorBody {
  error?: { code?: number, status?: string, message?: string, details?: Array<{ reason?: string }> } | string
  error_description?: string
}

/**
 * Logs a failed Google call (status and reason only, never tokens) and returns
 * an error with a message the user can act on.
 */
export function googlePhotosError(action: string, status: number, body?: GoogleErrorBody | null) {
  const err = typeof body?.error === 'object' ? body.error : null
  const reason = err?.details?.find(d => d.reason)?.reason || err?.status || (typeof body?.error === 'string' ? body.error : '')
  const detail = err?.message || body?.error_description || ''
  console.error(`[google photos] ${action} failed: ${status} ${reason} ${detail}`.trim())

  if (status === 401 || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || reason === 'invalid_grant') {
    return createError({ statusCode: 412, statusMessage: 'Google Photos access expired, please reconnect', data: { code: 'not_connected' } })
  }
  if (reason === 'SERVICE_DISABLED' || reason === 'accessNotConfigured') {
    return createError({ statusCode: 503, statusMessage: 'The Google Photos Picker API is not enabled for this app yet', data: { code: 'provider_disabled' } })
  }
  if (status === 403) {
    return createError({ statusCode: 403, statusMessage: 'Google Photos denied access to this request', data: { code: 'provider_denied' } })
  }
  if (status === 404) {
    return createError({ statusCode: 404, statusMessage: 'The Google Photos selection expired, please pick again', data: { code: 'session_expired' } })
  }
  if (status === 400 && reason === 'FAILED_PRECONDITION') {
    return createError({ statusCode: 409, statusMessage: 'Finish picking your videos in Google Photos first' })
  }
  if (status === 429) {
    return createError({ statusCode: 429, statusMessage: 'Google Photos is busy, please try again in a minute' })
  }
  return createError({ statusCode: 502, statusMessage: `Google Photos request failed (${status || 'network error'})` })
}

/** `$fetch` against Google with readable errors instead of unhandled 500s. */
async function googleFetch<T>(action: string, url: string, opts: Parameters<typeof $fetch>[1]): Promise<T> {
  try {
    return await $fetch<T>(url, opts as never) as T
  } catch (e) {
    const fe = e as { status?: number, response?: { status?: number }, data?: GoogleErrorBody }
    throw googlePhotosError(action, fe.response?.status ?? fe.status ?? 0, fe.data)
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

  const refreshed = await googleFetch<{ access_token: string, expires_in: number, scope?: string }>('token refresh', TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: account.refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
  }).catch(() => {
    // Any refresh failure (already logged) means the stored grant is unusable: ask the user to reconnect.
    throw createError({ statusCode: 412, statusMessage: 'Google Photos access expired, please reconnect', data: { code: 'not_connected' } })
  })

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
    const session = await googleFetch<PickerSession>('create picker session', `${PICKER_API}/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: {},
    })
    return toSession(session)
  },

  async getSession(userId, sessionId) {
    const token = await getAccessToken(userId)
    const session = await googleFetch<PickerSession>('get picker session', `${PICKER_API}/sessions/${encodeURIComponent(sessionId)}`, {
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
      const page = await googleFetch<{ mediaItems?: PickedMediaItem[], nextPageToken?: string }>('list picked items', `${PICKER_API}/mediaItems`, {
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
    const res = await fetch(item.mediaUrl, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
    if (!res || !res.ok || !res.body) {
      const body = (await res?.json().catch(() => null)) as GoogleErrorBody | null
      throw googlePhotosError('video download', !res ? 0 : res.ok ? 502 : res.status, body)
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
