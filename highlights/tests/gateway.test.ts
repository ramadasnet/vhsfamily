// Run with `bun test highlights/tests` from the repository root.
import {expect, mock, test} from "bun:test"

mock.module("cloudflare:workers", () => ({
    WorkerEntrypoint: class {
        constructor(
            public ctx: unknown,
            public env: unknown
        ) {}
    }
}))
const {StorageGateway, objectResponse} = await import("../src/gateway")

const file = Uint8Array.from({length: 1000}, (_, index) => index % 251)
const aborted: Array<{key: string; uploadId: string}> = []
const bucket = {
    get: async (key: string, {range}: {range: Headers}) => {
        if (key === "missing") return null
        if (key === "broken") throw new Error("r2 outage")
        const header = range.get("range")
        if (!header) {
            return {
                size: file.length,
                httpEtag: '"a"',
                writeHttpMetadata: () => {},
                body: file
            }
        }
        const match = /^bytes=(\d*)-(\d*)$/.exec(header)
        if (!match || (match[1] === "" && match[2] === "")) throw new Error("get: The requested range is not satisfiable (10039)")
        const [, from, to] = match
        if (from === "") {
            const suffix = Number(to)
            if (suffix <= 0) throw new Error("get: The requested range is not satisfiable (10039)")
            const start = Math.max(0, file.length - suffix)
            return {
                size: file.length,
                httpEtag: '"a"',
                range: {suffix},
                writeHttpMetadata: () => {},
                body: file.slice(start)
            }
        }
        const offset = Number(from)
        const end = to === "" ? file.length - 1 : Math.min(Number(to), file.length - 1)
        if (offset >= file.length || end < offset) throw new Error("get: The requested range is not satisfiable (10039)")
        const length = end - offset + 1
        return {
            size: file.length,
            httpEtag: '"a"',
            range: {offset, length},
            writeHttpMetadata: () => {},
            body: file.slice(offset, offset + length)
        }
    },
    createMultipartUpload: async () => ({uploadId: "u1"}),
    resumeMultipartUpload: (key: string, uploadId: string) => ({
        abort: async () => {
            aborted.push({key, uploadId})
        }
    })
}
const gateway = new StorageGateway(
    {
        props: {
            read: ["families/a/one.mp4", "missing", "broken"],
            write: "families/a/drafts/1"
        }
    } as any,
    {MEDIA: bucket} as any
)
const request = (key: string, init?: RequestInit) => gateway.fetch(new Request(`http://media.r2/${key}`, init))
const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer())

test("answers partial reads the way ffmpeg expects", async () => {
    const middle = await request("families/a/one.mp4", {
        headers: {range: "bytes=100-199"}
    })
    expect([middle.status, middle.headers.get("content-range"), middle.headers.get("content-length")]).toEqual([206, "bytes 100-199/1000", "100"])
    expect(await bytes(middle)).toEqual(file.slice(100, 200))

    const end = await request("families/a/one.mp4", {
        headers: {range: "bytes=-50"}
    })
    expect([end.status, end.headers.get("content-range"), end.headers.get("content-length")]).toEqual([206, "bytes 950-999/1000", "50"])
    expect(await bytes(end)).toEqual(file.slice(950, 1000))

    const largeSuffix = await request("families/a/one.mp4", {
        headers: {range: "bytes=-5000"}
    })
    expect([largeSuffix.status, largeSuffix.headers.get("content-range"), largeSuffix.headers.get("content-length")]).toEqual([206, "bytes 0-999/1000", "1000"])
    expect(await bytes(largeSuffix)).toEqual(file)

    const pastEnd = await request("families/a/one.mp4", {
        headers: {range: "bytes=900-5000"}
    })
    expect([pastEnd.status, pastEnd.headers.get("content-range"), pastEnd.headers.get("content-length")]).toEqual([206, "bytes 900-999/1000", "100"])
    expect(await bytes(pastEnd)).toEqual(file.slice(900, 1000))

    const openEnd = await request("families/a/one.mp4", {
        headers: {range: "bytes=950-"}
    })
    expect([openEnd.status, openEnd.headers.get("content-range"), openEnd.headers.get("content-length")]).toEqual([206, "bytes 950-999/1000", "50"])
    expect(await bytes(openEnd)).toEqual(file.slice(950, 1000))

    expect(
        objectResponse(
            {
                size: 0,
                httpEtag: '"e"',
                writeHttpMetadata: () => {},
                body: new Uint8Array(0)
            } as any,
            true
        ).status
    ).toBe(416)

    const full = await request("families/a/one.mp4")
    expect(full.status).toBe(200)
    expect(await bytes(full)).toEqual(file)

    expect((await request("families/a/one.mp4", {headers: {range: "bytes=5000-"}})).status).toBe(416)
    expect((await request("missing")).status).toBe(404)
    await expect(request("broken")).rejects.toThrow("r2 outage")
    await expect(request("broken", {headers: {range: "bytes=0-99"}})).rejects.toThrow("r2 outage")
})

test("only serves the files of its own film and only writes to its own folder", async () => {
    aborted.length = 0
    expect((await request("families/b/other.mp4")).status).toBe(403)
    expect((await request("families/a/one.mp4?uploads", {method: "POST"})).status).toBe(403)
    expect((await request("families/a/one.mp4?uploadId=u1", {method: "DELETE"})).status).toBe(403)
    expect((await request("families/a/drafts/12/film.mp4?uploads", {method: "POST"})).status).toBe(403)
    expect(
        (
            await request("families/a/drafts/1/../../../b/film.mp4?uploads", {
                method: "POST"
            })
        ).status
    ).toBe(403)
    expect((await request("families/a/drafts/1/film.mp4", {method: "DELETE"})).status).toBe(400)
    expect((await request("families/a/drafts/1/film.mp4?uploadId=u1", {method: "PATCH"})).status).toBe(405)
    expect((await request("families/a/drafts/1/film.mp4?uploadId=u1", {method: "DELETE"})).status).toBe(204)
    expect(aborted).toEqual([{key: "families/a/drafts/1/film.mp4", uploadId: "u1"}])
    expect((await request("families/a/drafts/1/film.mp4?uploads", {method: "POST"})).status).toBe(200)
})
