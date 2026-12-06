import {expect, mock, test} from "bun:test"

// Records the parts sent to the (mocked) R2 multipart upload.
const uploaded: Array<{partNumber: number; bytes: Uint8Array}> = []
let completed: Array<{partNumber: number; etag: string}> | null = null
void mock.module("../../server/utils/blob", () => ({
    readR2Object: null,
    blob: {
        createMultipartUpload: async () => ({
            uploadPart: async (partNumber: number, bytes: Uint8Array) => {
                uploaded.push({partNumber, bytes: bytes.slice()})
                return {partNumber, etag: `etag-${partNumber}`}
            },
            complete: async (parts: Array<{partNumber: number; etag: string}>) => {
                completed = parts
            },
            abort: async () => {}
        })
    }
}))
;(globalThis as Record<string, unknown>).createError ??= (input: {statusMessage: string}) => Object.assign(new Error(input.statusMessage), input)

const {putStreamMultipart} = await import("../../server/utils/media")

function streamOf(sizes: number[]) {
    let next = 0
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            const size = sizes.shift()
            if (size === undefined) return controller.close()
            controller.enqueue(Uint8Array.from({length: size}, () => next++ % 251))
        }
    })
}

test("uneven network chunks are re-cut into equal parts with only the last one shorter", async () => {
    const sizes = [3, 17, 1, 40, 9, 64, 2, 5, 33]
    const total = sizes.reduce((a, b) => a + b, 0)
    expect(await putStreamMultipart("key", streamOf([...sizes]), "video/mp4", 16)).toBe(total)

    expect(uploaded.map(p => p.partNumber)).toEqual(uploaded.map((_, i) => i + 1))
    expect(uploaded.slice(0, -1).every(p => p.bytes.byteLength === 16)).toBe(true)
    expect(uploaded.at(-1)!.bytes.byteLength).toBe(total % 16 || 16)
    expect(completed!.map(p => p.partNumber)).toEqual(uploaded.map(p => p.partNumber))

    const joined = new Uint8Array(total)
    let offset = 0
    for (const p of uploaded) {
        joined.set(p.bytes, offset)
        offset += p.bytes.byteLength
    }
    expect(joined).toEqual(Uint8Array.from({length: total}, (_, i) => i % 251))
})
