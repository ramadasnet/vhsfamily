import type { H3Event } from 'h3'
import { blob } from 'hub:blob'
import type { BlobUploadedPart } from '@nuxthub/core/blob'

/**
 * Object key conventions in the R2 bucket. Everything is namespaced by family
 * so ownership can be verified from the key alone when streaming.
 */
export const mediaKeys = {
  familyPrefix: (familyId: string) => `families/${familyId}/`,
  videoSource: (familyId: string, videoId: string, ext: string) =>
    `families/${familyId}/videos/${videoId}/source.${ext.replace(/^\./, '') || 'mp4'}`,
  videoPoster: (familyId: string, videoId: string) => `families/${familyId}/videos/${videoId}/poster.jpg`,
  albumCover: (familyId: string, albumId: string) => `families/${familyId}/albums/${albumId}/cover.png`,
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
  }
  if (map[mime]) return map[mime]
  const m = fallbackName.match(/\.([a-z0-9]+)$/i)
  return m ? m[1]!.toLowerCase() : 'mp4'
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

export function isAllowedVideoType(mime: string): boolean {
  return ALLOWED_VIDEO_TYPES.has(mime) || mime.startsWith('video/')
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

/** Minimal subset of the Cloudflare R2 binding API we rely on (avoids pulling in workers-types globally). */
interface R2Bucket {
  head(key: string): Promise<{ size: number, httpEtag?: string, httpMetadata?: { contentType?: string } } | null>
  get(
    key: string,
    options?: { range?: { offset: number, length: number } },
  ): Promise<{ body: ReadableStream<Uint8Array> } | null>
}

/** Access the raw R2 bucket binding when running on Cloudflare. */
function getR2Bucket(event: H3Event): R2Bucket | null {
  const driver = blob.driver
  if (driver.name !== 'cloudflare-r2') return null
  const binding = (driver.options as { binding?: string }).binding || 'BLOB'
  const cfEnv = (event.context.cloudflare as { env?: Record<string, unknown> } | undefined)?.env
  const g = globalThis as unknown as Record<string, unknown> & { __env__?: Record<string, unknown> }
  const bucket = cfEnv?.[binding] ?? g[binding] ?? g.__env__?.[binding] ?? process.env[binding]
  return (bucket as R2Bucket | undefined) ?? null
}

/**
 * Streams a blob with HTTP Range support (required for video seeking).
 * Uses the R2 binding directly in production and node streams in local dev.
 */
export async function streamMedia(event: H3Event, key: string) {
  const rangeHeader = getRequestHeader(event, 'range')
  setResponseHeader(event, 'Accept-Ranges', 'bytes')
  setResponseHeader(event, 'Cache-Control', 'private, max-age=3600')

  const bucket = getR2Bucket(event)
  if (bucket) {
    const head = await bucket.head(key)
    if (!head) throw createError({ statusCode: 404, statusMessage: 'Not found' })

    const size = head.size
    const contentType = head.httpMetadata?.contentType || 'application/octet-stream'
    setResponseHeader(event, 'Content-Type', contentType)
    if (head.httpEtag) setResponseHeader(event, 'ETag', head.httpEtag)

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
      const length = range.end - range.start + 1
      const obj = await bucket.get(key, { range: { offset: range.start, length } })
      if (!obj) throw createError({ statusCode: 404, statusMessage: 'Not found' })
      setResponseStatus(event, 206)
      setResponseHeader(event, 'Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      setResponseHeader(event, 'Content-Length', length)
      return obj.body
    }

    const obj = await bucket.get(key)
    if (!obj) throw createError({ statusCode: 404, statusMessage: 'Not found' })
    setResponseHeader(event, 'Content-Length', size)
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
  }
  return (ext && map[ext]) || 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Server-side ingestion of remote streams (imports)
// ---------------------------------------------------------------------------

const IMPORT_PART_SIZE = 8 * 1024 * 1024 // 8 MiB (R2 minimum is 5 MiB)

/** Part size for browser uploads: 10 MiB per request keeps well under the Workers body limit. */
export const UPLOAD_PART_SIZE = 10 * 1024 * 1024

/**
 * Pipes a ReadableStream of unknown length into blob storage using a
 * multipart upload, keeping memory bounded to one part at a time.
 * Returns the total number of bytes written.
 */
export async function putStreamMultipart(
  key: string,
  stream: ReadableStream<Uint8Array>,
  contentType: string,
): Promise<number> {
  const mpu = await blob.createMultipartUpload(key, { contentType })
  const parts: BlobUploadedPart[] = []
  let partNumber = 1
  let total = 0
  let buffered: Uint8Array[] = []
  let bufferedBytes = 0

  const flush = async () => {
    if (bufferedBytes === 0) return
    const chunk = concat(buffered, bufferedBytes)
    buffered = []
    bufferedBytes = 0
    parts.push(await mpu.uploadPart(partNumber++, chunk))
  }

  const reader = stream.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      buffered.push(value)
      bufferedBytes += value.byteLength
      total += value.byteLength
      if (bufferedBytes >= IMPORT_PART_SIZE) await flush()
    }
    await flush()
    if (parts.length === 0) {
      await mpu.abort()
      throw createError({ statusCode: 422, statusMessage: 'Empty media stream' })
    }
    await mpu.complete(parts)
    return total
  } catch (err) {
    await mpu.abort().catch(() => {})
    throw err
  }
}

function concat(chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!
  const out = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

export async function deleteBlobs(keys: Array<string | null | undefined>) {
  const list = keys.filter((k): k is string => !!k)
  if (!list.length) return
  await blob.del(list).catch(() => {})
}
