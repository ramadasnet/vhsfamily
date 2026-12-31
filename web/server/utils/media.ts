import type { H3Event } from 'h3'
import type { BlobUploadedPart } from '@nuxthub/core/blob'
import {blob, readR2Object} from "./blob"
import { extractMediaMetadata } from './media-metadata'

/** Read bounded ranges from the stored original without downloading the video. */
export function readStoredMediaMetadata(key: string, size: number, mimeType: string) {
  return extractMediaMetadata(async (offset, length) => {
    if (readR2Object) {
      const response = await readR2Object(key, 'GET', `bytes=${offset}-${offset + length - 1}`)
      if (response.status !== 206 || Number(response.headers.get('content-length')) !== length) {
        await response.body?.cancel()
        throw new Error('Metadata range unavailable')
      }
      return new Uint8Array(await response.arrayBuffer())
    }
    const { dir } = blob.driver.options as { dir: string }
    const [{ join }, { open }] = await Promise.all([import('node:path'), import('node:fs/promises')])
    const file = await open(join(dir, key), 'r')
    try {
      const bytes = new Uint8Array(length)
      const { bytesRead } = await file.read(bytes, 0, length, offset)
      return bytes.subarray(0, bytesRead)
    } finally {
      await file.close()
    }
  }, size, mimeType)
}

/**
 * Object key conventions in the R2 bucket. Everything is namespaced by family
 * so ownership can be verified from the key alone when streaming.
 */
export const mediaKeys = {
  familyPrefix: (familyId: string) => `families/${familyId}/`,
  videoSource: (familyId: string, videoId: string, ext: string) =>
    `families/${familyId}/videos/${videoId}/source.${ext.replace(/^\./, '') || 'mp4'}`,
  videoPoster: (familyId: string, videoId: string) => `families/${familyId}/videos/${videoId}/poster.jpg`,
  photoSource: (familyId: string, photoId: string, ext: string) =>
    `families/${familyId}/photos/${photoId}/source.${ext.replace(/^\./, '') || 'jpg'}`,
  photoThumbnail: (familyId: string, photoId: string) => `families/${familyId}/photos/${photoId}/thumbnail.jpg`,
  albumCover: (familyId: string, albumId: string) => `families/${familyId}/albums/${albumId}/cover.png`,
  /** Folder of one cloud film: temporary files and the film itself, which stays here once it is saved. */
  highlight: (familyId: string, jobId: string) => `families/${familyId}/highlights/${jobId}`,
  /** Folder of one run of a cloud film, so stale or cancelled runs never touch a newer edit's files. */
  highlightRun: (familyId: string, jobId: string, run: number) => `families/${familyId}/highlights/${jobId}/run-${run}`,
  /** A member's own music for cloud films. */
  music: (familyId: string, id: string, ext: string) => `families/${familyId}/music/${id}.${ext}`,
  /** The app's own music, uploaded by `scripts/upload-music.ts` at every deploy. */
  track: (id: string) => `music/${id}.mp3`,
  albumStory: (familyId: string, albumId: string) => `families/${familyId}/albums/${albumId}/story.mp4`,
}

/** Public (authenticated) URL that streams the object with range support. */
export function mediaUrl(key: string | null | undefined, version?: number | Date | null): string | null {
  if (!key) return null
  const v = version instanceof Date ? version.getTime() : version
  return `/media/${key}${v ? `?v=${v}` : ''}`
}

export function extensionForMime(mime: string, fallbackName = ''): string {
  const map: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'video/x-matroska': 'mkv',
    'video/x-m4v': 'm4v',
    'video/mpeg': 'mpeg',
    'video/3gpp': '3gp',
    'video/x-msvideo': 'avi',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'image/avif': 'avif',
  }
  const type = normalizeMime(mime)
  if (map[type]) return map[type]
  const m = fallbackName.match(/\.([a-z0-9]+)$/i)
  return m ? m[1]!.toLowerCase() : type.startsWith('image/') ? 'jpg' : 'mp4'
}

export const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-m4v',
  'video/mpeg',
  'video/3gpp',
  'video/x-msvideo',
])

/**
 * The MIME type essence: no parameters, lower case (`Image/SVG+XML; charset=utf-8` → `image/svg+xml`).
 * Check and store this form so parameters or casing can't slip a type past the checks.
 */
export function normalizeMime(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase()
}

export function isAllowedVideoType(mime: string): boolean {
  const type = normalizeMime(mime)
  return ALLOWED_VIDEO_TYPES.has(type) || type.startsWith('video/')
}

/** Photos are stored alongside videos (`videos.media_type = 'photo'`). SVG can carry scripts, so it is never accepted. */
export function isAllowedPhotoType(mime: string): boolean {
  const type = normalizeMime(mime)
  return type.startsWith('image/') && !type.startsWith('image/svg')
}

// ---------------------------------------------------------------------------
// Range-aware streaming
// ---------------------------------------------------------------------------

interface ParsedRange {
  start: number
  end: number
}

function parseRange(header: string | undefined, size: number): ParsedRange | null | 'invalid' {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return 'invalid'
  const [, s, e] = m
  if (s === '' && e === '') return 'invalid'
  let start: number
  let end: number
  if (s === '') {
    // suffix range: last N bytes
    const n = Number(e)
    if (n === 0) return 'invalid'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(s)
    end = e === '' ? size - 1 : Math.min(Number(e), size - 1)
  }
  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) return 'invalid'
  return { start, end }
}

/**
 * Streams a blob with HTTP Range support (required for video seeking).
 * Uses streamed S3 responses in production and node streams in local dev.
 */
export async function streamMedia(event: H3Event, key: string) {
  const rangeHeader = getRequestHeader(event, 'range')
  setResponseHeader(event, 'Accept-Ranges', 'bytes')
  // Stored content types come from uploaders; never let the browser sniff them into HTML.
  setResponseHeader(event, 'X-Content-Type-Options', 'nosniff')
  setResponseHeader(event, 'Cache-Control', 'private, max-age=3600')

  if (readR2Object) {
    const head = await readR2Object(key, 'HEAD')
    if (head.status === 404) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    if (!head.ok) throw createError({ statusCode: 502, statusMessage: 'Media storage unavailable' })

    const size = Number(head.headers.get('content-length') ?? NaN)
    if (!Number.isSafeInteger(size) || size < 0) throw createError({ statusCode: 502, statusMessage: 'Invalid media size' })
    const contentType = head.headers.get('content-type') || 'application/octet-stream'
    setResponseHeader(event, 'Content-Type', contentType)
    const etag = head.headers.get('etag')
    if (etag) setResponseHeader(event, 'ETag', etag)

    const range = parseRange(rangeHeader, size)
    if (range === 'invalid') {
      setResponseStatus(event, 416)
      setResponseHeader(event, 'Content-Range', `bytes */${size}`)
      return ''
    }

    if (event.method === 'HEAD') {
      setResponseHeader(event, 'Content-Length', size)
      return ''
    }

    const obj = await readR2Object(key, 'GET', range ? `bytes=${range.start}-${range.end}` : undefined)
    if (obj.status === 404) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    if (obj.status !== (range ? 206 : 200) || !obj.body) {
      await obj.body?.cancel()
      throw createError({ statusCode: 502, statusMessage: 'Media storage unavailable' })
    }
    if (range) {
      setResponseStatus(event, 206)
      setResponseHeader(event, 'Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      setResponseHeader(event, 'Content-Length', range.end - range.start + 1)
    } else {
      setResponseHeader(event, 'Content-Length', size)
    }
    return obj.body
  }

  // Local development: filesystem driver.
  if (blob.driver.name === 'fs') {
    const { dir } = blob.driver.options as { dir: string }
    const [{ join }, fs, fsp] = await Promise.all([
      import('node:path'),
      import('node:fs'),
      import('node:fs/promises'),
    ])
    const fullPath = join(dir, key)
    let stat
    try {
      stat = await fsp.stat(fullPath)
    } catch {
      throw createError({ statusCode: 404, statusMessage: 'Not found' })
    }
    const size = stat.size
    const meta = await blob.head(key).catch(() => null)
    const contentType = meta?.contentType || guessContentType(key)
    setResponseHeader(event, 'Content-Type', contentType)

    const range = parseRange(rangeHeader, size)
    if (range === 'invalid') {
      setResponseStatus(event, 416)
      setResponseHeader(event, 'Content-Range', `bytes */${size}`)
      return ''
    }
    if (event.method === 'HEAD') {
      setResponseHeader(event, 'Content-Length', size)
      return ''
    }
    if (range) {
      setResponseStatus(event, 206)
      setResponseHeader(event, 'Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      setResponseHeader(event, 'Content-Length', range.end - range.start + 1)
      return sendStream(event, fs.createReadStream(fullPath, { start: range.start, end: range.end }))
    }
    setResponseHeader(event, 'Content-Length', size)
    return sendStream(event, fs.createReadStream(fullPath))
  }

  // Other drivers (S3, Vercel): fall back to the buffered serve helper.
  return blob.serve(event, key)
}

export function guessContentType(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mpeg: 'video/mpeg',
    '3gp': 'video/3gpp',
    avi: 'video/x-msvideo',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    avif: 'image/avif',
  }
  return (ext && map[ext]) || 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Server-side ingestion of remote streams (imports)
// ---------------------------------------------------------------------------

const IMPORT_PART_SIZE = 8 * 1024 * 1024 // 8 MiB (R2 minimum is 5 MiB)

/** Part size for browser uploads. */
export const UPLOAD_PART_SIZE = 10 * 1024 * 1024

/**
 * Pipes a ReadableStream of unknown length into blob storage using a
 * multipart upload, keeping memory bounded to one part at a time.
 * R2 requires every part but the last to have the same size, so the stream's
 * chunks (whatever size the network delivers) are re-cut into exact parts.
 * Returns the total number of bytes written.
 */
export async function putStreamMultipart(
  key: string,
  stream: ReadableStream<Uint8Array>,
  contentType: string,
  partSize = IMPORT_PART_SIZE,
): Promise<number> {
  const mpu = await blob.createMultipartUpload(key, { contentType })
  const parts: BlobUploadedPart[] = []
  let total = 0
  let part = new Uint8Array(partSize)
  let filled = 0

  const flush = async () => {
    if (filled === 0) return
    parts.push(await mpu.uploadPart(parts.length + 1, filled === partSize ? part : part.subarray(0, filled)))
    part = new Uint8Array(partSize)
    filled = 0
  }

  const reader = stream.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      total += value.byteLength
      let offset = 0
      while (offset < value.byteLength) {
        const n = Math.min(partSize - filled, value.byteLength - offset)
        part.set(value.subarray(offset, offset + n), filled)
        filled += n
        offset += n
        if (filled === partSize) await flush()
      }
    }
    await flush()
    if (parts.length === 0) {
      await mpu.abort()
      throw createError({ statusCode: 422, statusMessage: 'Empty media stream' })
    }
    await mpu.complete(parts)
    return total
  } catch (err) {
    await reader.cancel().catch(() => {})
    await mpu.abort().catch(() => {})
    throw err
  }
}

export async function deleteBlobs(keys: Array<string | null | undefined>) {
  const list = keys.filter((k): k is string => !!k)
  if (!list.length) return
  await blob.del(list).catch(() => {})
}
