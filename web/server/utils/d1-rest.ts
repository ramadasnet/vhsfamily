import type {AsyncBatchRemoteCallback, AsyncRemoteCallback} from "drizzle-orm/sqlite-proxy"
import {d1Connection} from "./cloudflare"

type Query = {sql: string; params: unknown[]}
type RawResult = {success?: boolean; results?: {rows?: unknown[][]}}

export function createD1Rest(connection = d1Connection(), request = fetch) {
    const {accountId, databaseId, token} = connection
    if (!accountId || !databaseId || !token) throw new Error("Configure VHS_CLOUDFLARE_ACCOUNT_ID, VHS_D1_DATABASE_ID and a D1 API token")
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/raw`

    async function execute(body: Query | {batch: Query[]}, count: number) {
        const response = await request(url, {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
            body: JSON.stringify(body),
            redirect: "error",
            signal: AbortSignal.timeout(30_000)
        })
        if (!response.ok) throw new Error(`Cloudflare D1 request failed: HTTP ${response.status}`)
        const data = (await response.json()) as {success: boolean; result?: RawResult[]}
        if (!data.success || data.result?.length !== count || data.result.some((result) => !result.success)) {
            throw new Error("Cloudflare D1 did not complete all statements")
        }
        return data.result.map((result) => result.results?.rows ?? [])
    }

    const query: AsyncRemoteCallback = async (sql, params, method) => {
        const [rows] = await execute({sql, params}, 1)
        return {rows: method === "get" ? (rows![0] as unknown[]) : rows!}
    }
    const batch: AsyncBatchRemoteCallback = async (queries) => {
        if (!queries.length) return []
        const results = await execute({batch: queries.map(({sql, params}) => ({sql, params}))}, queries.length)
        return results.map((rows, index) => ({rows: queries[index]!.method === "get" ? (rows[0] as unknown[]) : rows}))
    }
    return {query, batch}
}
