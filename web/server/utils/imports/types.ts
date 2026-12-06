/**
 * Abstraction for external media sources (Google Photos today, Apple Photos /
 * other drives later). Each provider implements a "pick → list → fetch" flow.
 */

export interface ImportableItem {
  /** Provider specific stable id, used to de-duplicate imports. */
  id: string
  mediaType: 'video' | 'photo'
  filename: string
  mimeType: string
  /** When the media was captured. */
  createdAt: Date | null
  durationMs: number | null
  width: number | null
  height: number | null
  /** URL of a still image suitable as poster (may require the provider's access token). */
  thumbnailUrl: string | null
  /** Provider specific handle/URL used by `fetchMedia` (opaque to callers). */
  mediaUrl: string | null
}

export interface ImportSession {
  id: string
  /** URL the user opens to select media in the provider's UI. */
  pickerUri: string
  /** True once the user has finished selecting. */
  itemsReady: boolean
  pollIntervalMs: number
  expiresAt: Date | null
}

export interface MediaFetchResult {
  stream: ReadableStream<Uint8Array>
  mimeType: string
  /** Total size when known. */
  sizeBytes: number | null
}

export interface MediaImportProvider {
  readonly id: string
  readonly label: string

  /** Whether the given user has granted the provider access. */
  isConnected(userId: string): Promise<boolean>

  createSession(userId: string): Promise<ImportSession>
  getSession(userId: string, sessionId: string): Promise<ImportSession>
  deleteSession(userId: string, sessionId: string): Promise<void>

  /** Lists the videos and photos the user selected in the session. */
  listSelectedItems(userId: string, sessionId: string): Promise<ImportableItem[]>

  /** Opens a byte stream for the given item. */
  fetchMedia(userId: string, item: ImportableItem): Promise<MediaFetchResult>

  /** Fetches poster image bytes for the item, if the provider offers one. */
  fetchThumbnail(userId: string, item: ImportableItem): Promise<Blob | null>
}
