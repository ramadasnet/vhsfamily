import { parse } from 'exifr'

type ReadRange = (offset: number, length: number) => Promise<Uint8Array>
type Metadata = { latitude?: number, longitude?: number, recordedAt?: Date }

const decoder = new TextDecoder()
const photoLimit = 1024 * 1024
const photoSignatures = new Set([0xffd8, 0x4949, 0x4d4d, 0x8950]) // JPEG, TIFF, PNG
const videoChunk = 64 * 1024
const videoReads = 16
const videoTypes = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/3gpp'])
const quickTimeEpoch = Date.UTC(1904, 0, 1)

function coordinates(latitude: unknown, longitude: unknown): Metadata {
  return typeof latitude === 'number' && typeof longitude === 'number' && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : {}
}

function isoLocation(value: string): Metadata {
  const match = /^([+-]\d{2}(?:\.\d+)?)([+-]\d{3}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?\/?$/.exec(value)
  return match ? coordinates(Number(match[1]), Number(match[2])) : {}
}

function photoDate(value: unknown, offset: unknown): Date | undefined {
  if (typeof value !== 'string') return
  const match = /^(\d{4})[:-](\d{2})[:-](\d{2}) (\d{2}:\d{2}:\d{2})(?: UTC)?$/.exec(value.trim())
  if (!match) return
  const zone = typeof offset === 'string' && /^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(offset) ? offset : 'Z'
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}${zone}`)
  if (Number.isFinite(date.getTime())) return date
}

function uint32(bytes: Uint8Array, offset = 0) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset)
}

interface Atom {
  type: number
  start: number
  end: number
}

const atomType = (name: string) => [...name].reduce((type, char) => type * 256 + char.charCodeAt(0), 0)

/** Walk only the QuickTime metadata containers, skipping media payloads and track indexes. */
async function videoMetadata(read: ReadRange, size: number): Promise<Metadata> {
  const chunks = new Map<number, Uint8Array>()
  async function bytes(offset: number, length: number) {
    const result = new Uint8Array(length)
    for (let i = 0; i < length;) {
      const start = Math.floor((offset + i) / videoChunk) * videoChunk
      let chunk = chunks.get(start)
      if (!chunk) {
        if (chunks.size >= videoReads) throw new Error('Media metadata exceeds read limit')
        const count = Math.min(videoChunk, size - start)
        chunk = await read(start, count)
        if (chunk.length !== count) throw new Error('Incomplete media metadata')
        chunks.set(start, chunk)
      }
      const from = offset + i - start
      const count = Math.min(length - i, chunk.length - from)
      if (count <= 0) throw new Error('Invalid media metadata offset')
      result.set(chunk.subarray(from, from + count), i)
      i += count
    }
    return result
  }

  let remaining = 1024
  async function* atoms(start: number, end: number): AsyncGenerator<Atom> {
    for (let offset = start; offset + 8 <= end && remaining-- > 0;) {
      const header = await bytes(offset, 8)
      let length = uint32(header)
      let headerSize = 8
      if (length === 1) {
        if (offset + 16 > end) return
        const wide = await bytes(offset + 8, 8)
        length = uint32(wide) * 2 ** 32 + uint32(wide, 4)
        headerSize = 16
      } else if (length === 0) length = end - offset
      if (length < headerSize || length > end - offset) return
      yield { type: uint32(header, 4), start: offset + headerSize, end: offset + length }
      offset += length
    }
  }

  const result: Metadata = {}
  let movieCreatedAt: Date | undefined
  let lociLocation: Metadata | undefined
  async function walk(start: number, end: number, level = 0) {
    if (level > 3) return
    for await (const atom of atoms(start, end)) {
      if (atom.type === atomType('moov') || atom.type === atomType('udta')) {
        await walk(atom.start, atom.end, level + 1)
      } else if (atom.type === atomType('mvhd') && atom.end - atom.start >= 8) {
        const header = await bytes(atom.start, Math.min(12, atom.end - atom.start))
        const seconds = header[0] === 0 ? uint32(header, 4)
          : header[0] === 1 && header.length === 12 ? uint32(header, 4) * 2 ** 32 + uint32(header, 8) : 0
        const date = new Date(quickTimeEpoch + seconds * 1000)
        if (seconds > 0 && Number.isFinite(date.getTime())) movieCreatedAt = date
      } else if (atom.type === atomType('©xyz') && atom.end - atom.start > 4 && atom.end - atom.start <= 256) {
        const value = await bytes(atom.start, atom.end - atom.start)
        Object.assign(result, isoLocation(decoder.decode(value.subarray(4)).replace(/\0+$/, '')))
      } else if (atom.type === atomType('loci') && atom.end - atom.start >= 20 && atom.end - atom.start <= 4096) {
        const value = await bytes(atom.start, atom.end - atom.start)
        const nameEnd = value.indexOf(0, 6) // Skip version/flags and language.
        const start = nameEnd + 2 // Skip the name terminator and location role.
        if (value[0] === 0 && nameEnd !== -1 && start + 12 <= value.length) {
          const view = new DataView(value.buffer, value.byteOffset, value.byteLength)
          const location = coordinates(view.getInt32(start + 4) / 65536, view.getInt32(start) / 65536)
          if (location.latitude !== undefined) lociLocation = location
        }
      } else if (atom.type === atomType('meta')) {
        // ISO MP4 meta is a full box; older QuickTime versions omit the four-byte version/flags.
        const first = atom.end - atom.start >= 4 ? uint32(await bytes(atom.start, 4)) : 0
        const keys = new Map<number, string>()
        let values: Atom | undefined
        for await (const child of atoms(atom.start + (first === 0 ? 4 : 0), atom.end)) {
          if (child.type === atomType('ilst')) values = child
          if (child.type !== atomType('keys') || child.end - child.start < 8) continue
          let index = 0
          for await (const key of atoms(child.start + 8, child.end)) {
            index++
            if (key.type === atomType('mdta') && key.end - key.start <= 128) {
              keys.set(index, decoder.decode(await bytes(key.start, key.end - key.start)))
            }
          }
        }
        if (!values) continue
        for await (const item of atoms(values.start, values.end)) {
          const key = keys.get(item.type)
          if (key !== 'com.apple.quicktime.location.ISO6709' && key !== 'com.apple.quicktime.creationdate') continue
          for await (const data of atoms(item.start, item.end)) {
            if (data.type !== atomType('data') || data.end - data.start < 8 || data.end - data.start > 256) continue
            const value = decoder.decode(await bytes(data.start + 8, data.end - data.start - 8))
            if (key === 'com.apple.quicktime.location.ISO6709') Object.assign(result, isoLocation(value))
            else if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
              const date = new Date(value)
              if (Number.isFinite(date.getTime())) result.recordedAt = date
            }
          }
        }
      }
    }
  }
  try {
    await walk(0, size)
  } catch {
    // Keep the location and date found before a malformed or truncated atom.
  }
  if (!result.recordedAt && movieCreatedAt) result.recordedAt = movieCreatedAt
  if (result.latitude === undefined && lociLocation) Object.assign(result, lociLocation)
  return result
}

/** Best-effort metadata: unknown formats, malformed files and storage errors do not block ingest. */
export async function extractMediaMetadata(read: ReadRange, size: number, mimeType: string): Promise<Metadata> {
  try {
    if (mimeType.startsWith('image/')) {
      const data = await read(0, Math.min(photoLimit, size))
      // The HEIF/AVIF parser can fail to advance on an invalid box; use only the supported safe readers.
      if (data.length < 2 || !photoSignatures.has(data[0]! * 256 + data[1]!)) return {}
      const tags = await parse(data, { gps: true, exif: { pick: ['DateTimeOriginal', 'OffsetTimeOriginal'], reviveValues: false } })
      const result = coordinates(tags?.latitude, tags?.longitude)
      const recordedAt = photoDate(tags?.DateTimeOriginal, tags?.OffsetTimeOriginal)
      if (recordedAt) result.recordedAt = recordedAt
      return result
    }
    if (videoTypes.has(mimeType)) return await videoMetadata(read, size)
  } catch {
    // Metadata is optional.
  }
  return {}
}
