import {drizzle} from "drizzle-orm/sqlite-proxy"
import type {AsyncBatchRemoteCallback, AsyncRemoteCallback} from "drizzle-orm/sqlite-proxy"
import * as tables from '../db/schema'
import {createD1Rest} from "./d1-rest"
import {workerBinding} from "./worker-bindings"

const query: AsyncRemoteCallback = async (sql, params, method) => {
  const rows = await workerBinding("DB").prepare(sql).bind(...params).raw()
  return {rows: method === "get" ? rows[0]! : rows}
}
const batch: AsyncBatchRemoteCallback = async (queries) => {
  const binding = workerBinding("DB")
  const results = await binding.batch(queries.map(({sql, params}) => binding.prepare(sql).bind(...params)))
  return results.map(({results}, index) => {
    const rows = results.map(row => Object.values(row as Record<string, unknown>))
    return {rows: queries[index]!.method === "get" ? rows[0]! : rows}
  })
}
const adapter = import.meta.dev ? (await import("../db/local")).createLocalDb()
  : import.meta.preset === "cloudflare-module" ? {query, batch} : createD1Rest()
export const db = drizzle(adapter.query, adapter.batch, {schema: tables, casing: "snake_case"})
export { tables }

export function newId(): string {
  return crypto.randomUUID()
}

/** URL-safe random token (invites, etc.). */
export function newToken(bytes = 24): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  let s = ''
  for (const b of buf) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function now(): Date {
  return new Date()
}
