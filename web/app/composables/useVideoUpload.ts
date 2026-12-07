import type { UploadInitResponse, UploadedPart, VideoDTO } from '~~/shared/types'

export interface VideoMetadata {
  durationSec: number | null
  width: number | null
  height: number | null
  poster: Blob | null
  posterUrl: string | null
}

export interface UploadTarget {
  albumId?: string
  newAlbum?: { name: string, description?: string }
}

export interface UploadItem {
  id: string
  file: File
  title: string
  description: string
  meta: VideoMetadata | null
  status: 'pending' | 'uploading' | 'done' | 'error' | 'cancelled'
  progress: number
  error: string | null
  videoId: string | null
  result: VideoDTO | null
}

const MAX_PARALLEL_PARTS = 3

/**
 * Reads duration/dimensions and grabs a poster frame from a local video file
 * using an off-screen <video> + <canvas>. Fails gracefully for codecs the
 * browser can't decode (the server will still accept the upload).
 */
export async function extractVideoMetadata(file: File): Promise<VideoMetadata> {
  const empty: VideoMetadata = { durationSec: null, width: null, height: null, poster: null, posterUrl: null }
  if (!import.meta.client) return empty

  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.preload = 'metadata'
  video.muted = true
  video.playsInline = true
  video.src = url

  try {
    await waitFor(video, 'loadedmetadata', 8000)
    const durationSec = Number.isFinite(video.duration) ? video.duration : null
    const width = video.videoWidth || null
    const height = video.videoHeight || null

    let poster: Blob | null = null
    let posterUrl: string | null = null
    try {
      // Seek to ~10% in (min 0.5s) for a representative frame instead of a black first frame.
      const target = durationSec ? Math.min(Math.max(durationSec * 0.1, 0.5), Math.max(durationSec - 0.1, 0.5)) : 0.5
      video.currentTime = target
      await waitFor(video, 'seeked', 5000)
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1280 / (width || 1280))
      canvas.width = Math.round((width || 1280) * scale)
      canvas.height = Math.round((height || 720) * scale)
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
      poster = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
      posterUrl = poster ? URL.createObjectURL(poster) : null
    } catch {
      // poster is optional
    }

    return { durationSec, width, height, poster, posterUrl }
  } catch {
    return empty
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

/** Reads a photo's dimensions and draws a JPEG thumbnail (the browser may not decode e.g. HEIC). */
export async function extractPhotoMetadata(file: File): Promise<VideoMetadata> {
  const empty: VideoMetadata = { durationSec: null, width: null, height: null, poster: null, posterUrl: null }
  if (!import.meta.client) return empty
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      // JPEG has no alpha: flatten transparent pixels onto white instead of black.
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    }
    const poster = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    const meta = { durationSec: null, width: bitmap.width, height: bitmap.height, poster, posterUrl: poster ? URL.createObjectURL(poster) : null }
    bitmap.close()
    return meta
  } catch {
    return empty
  }
}

export function isPhotoFile(file: File) {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name)
}

function waitFor(el: HTMLMediaElement, eventName: string, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`${eventName} timeout`))
    }, timeoutMs)
    const onOk = () => {
      cleanup()
      resolve()
    }
    const onErr = () => {
      cleanup()
      reject(new Error('media error'))
    }
    const cleanup = () => {
      clearTimeout(timer)
      el.removeEventListener(eventName, onOk)
      el.removeEventListener('error', onErr)
    }
    el.addEventListener(eventName, onOk, { once: true })
    el.addEventListener('error', onErr, { once: true })
  })
}

export function useVideoUpload() {
  const items = ref<UploadItem[]>([])
  const isUploading = computed(() => items.value.some(i => i.status === 'uploading'))
  const aborted = new Set<string>()
  /** Metadata extraction per item; photos wait for it before uploading. */
  const metaReady = new Map<string, Promise<VideoMetadata>>()

  async function addFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const photo = isPhotoFile(file)
      if (!photo && !file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv|avi|mpeg|3gp)$/i.test(file.name)) continue
      if (file.type === 'image/svg+xml') continue
      const item: UploadItem = reactive({
        id: crypto.randomUUID(),
        file,
        title: titleFromFilename(file.name),
        description: '',
        meta: null,
        status: 'pending',
        progress: 0,
        error: null,
        videoId: null,
        result: null,
      })
      items.value.push(item)
      const ready = (photo ? extractPhotoMetadata(file) : extractVideoMetadata(file)).then((meta) => {
        item.meta = meta
        // Albums show photos through this JPEG thumbnail: without one (e.g. HEIC outside Safari) the photo can't be shown.
        if (photo && !meta.poster) {
          item.status = 'error'
          item.error = useNuxtApp().$t('upload.photoNoPreview')
        }
        return meta
      })
      metaReady.set(item.id, ready)
    }
  }

  function remove(id: string) {
    const item = items.value.find(i => i.id === id)
    if (item?.meta?.posterUrl) URL.revokeObjectURL(item.meta.posterUrl)
    items.value = items.value.filter(i => i.id !== id)
    metaReady.delete(id)
  }

  function clearFinished() {
    items.value = items.value.filter(i => i.status !== 'done' && i.status !== 'cancelled')
  }

  /**
   * Uploads all pending items into the given target. The first item may create
   * the album; subsequent ones reuse the returned albumId.
   */
  async function uploadAll(target: UploadTarget, fallbackCity?: string): Promise<{ albumId: string | null, uploaded: VideoDTO[] }> {
    let albumId = target.albumId ?? null
    const uploaded: VideoDTO[] = []
    for (const item of items.value) {
      if (item.status !== 'pending' && item.status !== 'error') continue
      const res = await uploadOne(item, albumId ? { albumId } : target, fallbackCity)
      if (res) {
        albumId = res.albumId
        uploaded.push(res)
      }
    }
    return { albumId, uploaded }
  }

  async function uploadOne(item: UploadItem, target: UploadTarget, fallbackCity?: string): Promise<VideoDTO | null> {
    if (isPhotoFile(item.file)) {
      const meta = await metaReady.get(item.id)
      if (!meta?.poster) {
        item.status = 'error'
        item.error = useNuxtApp().$t('upload.photoNoPreview')
        return null
      }
    }
    item.status = 'uploading'
    item.progress = 0
    item.error = null
    const file = item.file
    const mimeType = file.type || guessMime(file.name)

    try {
      const init = await $fetch<UploadInitResponse & { albumId: string }>('/api/upload/init', {
        method: 'POST',
        body: {
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
          title: item.title.trim() || titleFromFilename(file.name),
          description: item.description.trim() || undefined,
          albumId: target.albumId,
          newAlbum: target.albumId ? undefined : target.newAlbum,
          durationSec: item.meta?.durationSec ?? undefined,
          width: item.meta?.width ?? undefined,
          height: item.meta?.height ?? undefined,
          recordedAt: file.lastModified || undefined,
        },
      })
      item.videoId = init.videoId

      // Poster upload runs alongside the parts.
      const posterPromise = item.meta?.poster
        ? uploadPoster(init.videoId, item.meta.poster).catch(() => null)
        : Promise.resolve(null)

      const totalParts = Math.ceil(file.size / init.partSize)
      const parts: UploadedPart[] = []
      const loaded = new Array<number>(totalParts).fill(0)
      const updateProgress = () => {
        item.progress = Math.min(0.99, loaded.reduce((a, b) => a + b, 0) / file.size)
      }

      let next = 0
      const worker = async () => {
        while (next < totalParts) {
          const index = next++
          if (aborted.has(item.id)) throw new Error('cancelled')
          const start = index * init.partSize
          const end = Math.min(start + init.partSize, file.size)
          const chunk = file.slice(start, end)
          const part = await putPartWithProgress(init.videoId, index + 1, chunk, (sent) => {
            loaded[index] = sent
            updateProgress()
          })
          loaded[index] = end - start
          updateProgress()
          parts.push(part)
        }
      }
      await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_PARTS, totalParts) }, worker))

      await posterPromise
      const video = await $fetch<VideoDTO>('/api/upload/complete', {
        method: 'POST',
        body: { videoId: init.videoId, parts, fallbackCity },
      })
      item.progress = 1
      item.status = 'done'
      item.result = video
      return { ...video, albumId: init.albumId }
    } catch (err) {
      if (aborted.has(item.id)) {
        item.status = 'cancelled'
        if (item.videoId) await $fetch('/api/upload/abort', { method: 'POST', body: { videoId: item.videoId } }).catch(() => {})
        return null
      }
      item.status = 'error'
      item.error = errorMessage(err)
      if (item.videoId) await $fetch('/api/upload/abort', { method: 'POST', body: { videoId: item.videoId } }).catch(() => {})
      item.videoId = null
      return null
    }
  }

  function cancel(id: string) {
    aborted.add(id)
    const item = items.value.find(i => i.id === id)
    if (item && item.status === 'pending') item.status = 'cancelled'
  }

  return { items, isUploading, addFiles, remove, clearFinished, uploadAll, cancel }
}

async function uploadPoster(videoId: string, poster: Blob) {
  const form = new FormData()
  form.append('file', poster, 'poster.jpg')
  return $fetch(`/api/upload/poster?videoId=${encodeURIComponent(videoId)}`, { method: 'POST', body: form })
}

/** PUT a chunk with XHR so we get upload progress events. */
function putPartWithProgress(videoId: string, partNumber: number, chunk: Blob, onProgress: (sent: number) => void) {
  return new Promise<UploadedPart>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `/api/upload/part?videoId=${encodeURIComponent(videoId)}&partNumber=${partNumber}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => onProgress(e.loaded)
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadedPart)
        } catch {
          reject(new Error(useNuxtApp().$t('upload.invalidResponse')))
        }
      } else {
        let message = useNuxtApp().$t('upload.failed', { status: xhr.status })
        try {
          message = JSON.parse(xhr.responseText).message || JSON.parse(xhr.responseText).statusMessage || message
        } catch {
          // ignore
        }
        reject(new Error(message))
      }
    }
    xhr.onerror = () => reject(new Error(useNuxtApp().$t('upload.networkError')))
    xhr.send(chunk)
  })
}

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    mpeg: 'video/mpeg',
    '3gp': 'video/3gpp',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    avif: 'image/avif',
  }
  return (ext && map[ext]) || 'video/mp4'
}

export function errorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { data?: { statusMessage?: string, message?: string }, statusMessage?: string, message?: string }
    return e.data?.statusMessage || e.data?.message || e.statusMessage || e.message || useNuxtApp().$t('common.error')
  }
  return String(err)
}
