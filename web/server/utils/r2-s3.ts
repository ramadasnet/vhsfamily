import {AwsClient} from "aws4fetch"
import type {r2Connection} from "./cloudflare"

export function createR2Reader(options: NonNullable<ReturnType<typeof r2Connection>>, request = fetch) {
    const client = new AwsClient({...options, service: "s3"})
    return async (key: string, method: "HEAD" | "GET", range?: string) => {
        const path = key.split("/").map(encodeURIComponent).join("/")
        const url = `${options.endpoint}/${encodeURIComponent(options.bucket)}/${path}`
        const signed = await client.sign(url, {method, headers: range ? {Range: range} : undefined})
        return request(signed, {redirect: "error"})
    }
}
