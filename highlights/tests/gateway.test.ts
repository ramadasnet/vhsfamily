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

const file = new Uint8Array(1000)
const bucket = {
    get: async (key: string, {range}: {range: Headers}) => {
        if (key === "missing") return null
        if (key === "broken") throw new Error("r2 outage")
        const [, from, to] = range.get("range")?.match(/bytes=(\d*)-(\d*)/) ?? []
        if (from && Number(from) >= file.length) throw new Error("range")
        const offset = from ? Number(from) : 0
        const length = (to ? Number(to) + 1 : file.length) - offset
        const part = from === "" ? {suffix: Number(to)} : {offset, length}
        return {
            size: file.length,
            httpEtag: '"a"',
            range: part,
            writeHttpMetadata: () => {},
            body: file.slice(0, "suffix" in part ? part.suffix : length)
        }
    },
    createMultipartUpload: async () => ({uploadId: "u1"})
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

test("answers partial reads the way ffmpeg expects", async () => {
    const middle = await request("families/a/one.mp4", {
        headers: {range: "bytes=100-199"}
    })
    expect([middle.status, middle.headers.get("content-range"), middle.headers.get("content-length")]).toEqual([206, "bytes 100-199/1000", "100"])
    const end = await request("families/a/one.mp4", {
        headers: {range: "bytes=-50"}
    })
    expect(end.headers.get("content-range")).toBe("bytes 950-999/1000")
    const largeSuffix = await request("families/a/one.mp4", {
        headers: {range: "bytes=-5000"}
    })
    expect([largeSuffix.status, largeSuffix.headers.get("content-range"), largeSuffix.headers.get("content-length")]).toEqual([206, "bytes 0-999/1000", "1000"])
    const pastEnd = await request("families/a/one.mp4", {
        headers: {range: "bytes=900-5000"}
    })
    expect([pastEnd.status, pastEnd.headers.get("content-range"), pastEnd.headers.get("content-length")]).toEqual([206, "bytes 900-999/1000", "100"])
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
    expect((await request("families/a/one.mp4")).status).toBe(200)
    expect((await request("families/a/one.mp4", {headers: {range: "bytes=5000-"}})).status).toBe(416)
    expect((await request("missing")).status).toBe(404)
    await expect(request("broken")).rejects.toThrow("r2 outage")
})

test("only serves the files of its own film and only writes to its own folder", async () => {
    expect((await request("families/b/other.mp4")).status).toBe(403)
    expect((await request("families/a/one.mp4?uploads", {method: "POST"})).status).toBe(403)
    expect((await request("families/a/drafts/12/film.mp4?uploads", {method: "POST"})).status).toBe(403)
    expect(
        (
            await request("families/a/drafts/1/../../../b/film.mp4?uploads", {
                method: "POST"
            })
        ).status
    ).toBe(403)
    expect((await request("families/a/drafts/1/film.mp4", {method: "DELETE"})).status).toBe(400)
    expect((await request("families/a/drafts/1/film.mp4?uploadId=u1", {method: "DELETE"})).status).toBe(405)
    expect((await request("families/a/drafts/1/film.mp4?uploads", {method: "POST"})).status).toBe(200)
})
