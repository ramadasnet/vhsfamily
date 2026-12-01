import {drizzle} from "drizzle-orm/sqlite-proxy"
import {createLocalDb} from "../db/local"
import * as tables from '../db/schema'
import {createD1Rest} from "./d1-rest"

const adapter = import.meta.dev ? createLocalDb() : createD1Rest()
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
