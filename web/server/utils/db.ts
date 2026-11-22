import * as tables from '../db/schema'

// `db` (Drizzle instance) is auto-imported from `@nuxthub/db`.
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
