import {createBlobStorage} from "@nuxthub/core/blob"
import {createDriver as createR2Driver} from "@nuxthub/core/blob/drivers/cloudflare-r2"
import {createDriver as createFsDriver} from "@nuxthub/core/blob/drivers/fs"
import {createDriver as createS3Driver} from "@nuxthub/core/blob/drivers/s3"
import {r2Connection} from "./cloudflare"
import {createR2Reader} from "./r2-s3"
import {workerBinding} from "./worker-bindings"

const worker = import.meta.preset === "cloudflare-module"
const r2 = import.meta.dev || worker ? null : r2Connection()
if (!import.meta.dev && !worker && !r2) throw new Error("Configure VHS_cloudflare_account_id and a matching R2 token and token ID")

export const blob = createBlobStorage(worker ? createR2Driver({binding: "BLOB"}) : r2 ? createS3Driver(r2) : createFsDriver({dir: ".data/blob"}))

export const readR2Object = worker ? readWorkerObject : r2 ? createR2Reader(r2) : null

async function readWorkerObject(key: string, method: "HEAD" | "GET", range?: string) {
    const bucket = workerBinding("BLOB")
    const object = method === "HEAD" ? await bucket.head(key) : await bucket.get(key, range ? {range: new Headers({range})} : undefined)
    if (!object) return new Response(null, {status: 404})
    const headers = new Headers()
    if (object.httpMetadata?.contentType) headers.set("content-type", object.httpMetadata.contentType)
    const length = "range" in object && object.range && "length" in object.range ? object.range.length : object.size
    headers.set("content-length", String(length))
    headers.set("etag", object.httpEtag)
    return new Response("body" in object ? object.body as ReadableStream : null, {status: range ? 206 : 200, headers})
}
