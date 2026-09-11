import { blob } from 'hub:blob'
import { z } from 'zod'
import type { UploadedPart } from '~~/shared/types'

const querySchema = z.object({
  videoId: z.string().min(1),
  partNumber: z.coerce.number().int().min(1).max(10_000),
})

/** Step 2: upload one raw part of the file. */
export default defineEventHandler(async (event): Promise<UploadedPart> => {
  const { family } = await requireUser(event)
  const { videoId, partNumber } = await getValidatedQuery(event, querySchema.parse)

  const video = await requireVideoRow(family.id, videoId)
  if (video.status !== 'uploading' || !video.uploadId) {
    throw createError({ statusCode: 409, statusMessage: 'This upload is no longer active' })
  }

  const contentLength = Number(getRequestHeader(event, 'content-length') || '0')
  if (!contentLength || contentLength > UPLOAD_PART_SIZE * 2) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid part size' })
  }

  const stream = getRequestWebStream(event)
  if (!stream) throw createError({ statusCode: 400, statusMessage: 'Missing request body' })
  const body = await readStreamFully(stream, contentLength)

  const mpu = await blob.resumeMultipartUpload(video.objectKey, video.uploadId)
  const part = await mpu.uploadPart(partNumber, body)
  return { partNumber: part.partNumber, etag: part.etag }
})

async function readStreamFully(stream: ReadableStream<Uint8Array>, expected: number): Promise<Uint8Array> {
  const out = new Uint8Array(expected)
  let offset = 0
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    if (offset + value.byteLength > expected) {
      throw createError({ statusCode: 400, statusMessage: 'Body exceeds Content-Length' })
    }
    out.set(value, offset)
    offset += value.byteLength
  }
  return offset === expected ? out : out.subarray(0, offset)
}
