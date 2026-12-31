/**
 * Wraps a stream so reading it fails once more than `maxBytes` came through
 * (a declared Content-Length is optional and can't be trusted), or once
 * `deadline` (epoch ms) passes, including while waiting on a stalled read.
 * The source is cancelled in both cases; a consumer such as
 * `putStreamMultipart` then aborts its upload.
 */
export function limitStream(
  source: ReadableStream<Uint8Array>,
  opts: { maxBytes?: number, deadline?: number, tooLarge: () => Error, timedOut: () => Error },
): ReadableStream<Uint8Array> {
  const maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY
  const deadline = opts.deadline ?? Number.POSITIVE_INFINITY
  const reader = source.getReader()
  let total = 0

  const read = (): ReturnType<typeof reader.read> => {
    if (!Number.isFinite(deadline)) return reader.read()
    const left = deadline - Date.now()
    if (left <= 0) return Promise.reject(opts.timedOut())
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(opts.timedOut()), left)
      }),
    ]).finally(() => clearTimeout(timer))
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await read()
        if (done) {
          controller.close()
          return
        }
        total += value?.byteLength ?? 0
        if (total > maxBytes) throw opts.tooLarge()
        controller.enqueue(value)
      } catch (err) {
        await reader.cancel().catch(() => {})
        controller.error(err)
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

/** Reads a request body into memory, never more than its declared Content-Length. */
export async function readStreamFully(stream: ReadableStream<Uint8Array>, expected: number): Promise<Uint8Array> {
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
