import {WorkerEntrypoint} from "cloudflare:workers"

export interface GatewayEnv {
    MEDIA: R2Bucket
}

/** What one container may touch: the files of its film to read, and one folder to write. */
export interface GatewayProps {
    read: string[]
    write: string
}

/** Turns an R2 answer to a (ranged) read into the HTTP answer ffmpeg expects. */
export const objectResponse = (object: R2ObjectBody | R2Object | null, ranged: boolean): Response => {
    if (!object) return new Response("Not found", {status: 404})
    const headers = new Headers({
        "accept-ranges": "bytes",
        etag: object.httpEtag
    })
    object.writeHttpMetadata(headers)
    if (!("body" in object)) {
        headers.set("content-length", String(object.size))
        return new Response(null, {headers})
    }
    const range = object.range as {offset?: number; length?: number; suffix?: number} | undefined
    const suffix = range?.suffix !== undefined ? Math.min(range.suffix, object.size) : undefined
    const start = suffix !== undefined ? object.size - suffix : Math.min(range?.offset ?? 0, object.size)
    const length = Math.max(0, Math.min(suffix ?? range?.length ?? object.size - start, object.size - start))
    if (ranged && (object.size === 0 || length === 0)) return new Response("Range not satisfiable", {status: 416})
    headers.set("content-length", String(length))
    if (ranged) headers.set("content-range", `bytes ${start}-${start + length - 1}/${object.size}`)
    return new Response(object.body, {status: ranged ? 206 : 200, headers})
}

const isRangeError = (error: unknown): boolean => {
    if (typeof error === "object" && error !== null) {
        const record = error as {code?: unknown; v4Code?: unknown; status?: unknown}
        if (record.code === 10039 || record.v4Code === 10039 || record.status === 416) return true
    }
    const message = error instanceof Error ? error.message : String(error)
    return /\(10039\)|range\b.*not satisfiable|invalid\s*range/i.test(message)
}

/** The container's only way out: `http://media.r2/<key>`. It holds no credentials, and can't name another family's file. */
export class StorageGateway extends WorkerEntrypoint<GatewayEnv, GatewayProps> {
    override async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url)
        const key = decodeURIComponent(url.pathname.slice(1))
        const {read, write} = this.ctx.props
        const writable = key.startsWith(`${write}/`)
        if (request.method === "GET" || request.method === "HEAD") {
            if (!writable && !read.includes(key)) return new Response("Forbidden", {status: 403})
            if (request.method === "HEAD") return objectResponse(await this.env.MEDIA.head(key), false)
            const ranged = request.headers.has("range")
            try {
                return objectResponse(await this.env.MEDIA.get(key, {range: request.headers}), ranged)
            } catch (error) {
                if (ranged && isRangeError(error)) return new Response("Range not satisfiable", {status: 416})
                throw error
            }
        }
        if (!writable) return new Response("Forbidden", {status: 403})
        const uploadId = url.searchParams.get("uploadId")
        if (request.method === "POST" && !uploadId) {
            const upload = await this.env.MEDIA.createMultipartUpload(key, {
                httpMetadata: {
                    contentType: url.searchParams.get("type") ?? undefined
                }
            })
            return Response.json({uploadId: upload.uploadId})
        }
        if (!uploadId) return new Response("Bad request", {status: 400})
        if (request.method !== "PUT" && request.method !== "POST" && request.method !== "DELETE") return new Response("Method not allowed", {status: 405})
        const upload = this.env.MEDIA.resumeMultipartUpload(key, uploadId)
        if (request.method === "DELETE") {
            await upload.abort()
            return new Response(null, {status: 204})
        }
        if (request.method === "PUT") return Response.json(await upload.uploadPart(Number(url.searchParams.get("partNumber")), await request.arrayBuffer()))
        await upload.complete(await request.json())
        return Response.json({ok: true})
    }
}
