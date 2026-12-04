import type {D1Database, R2Bucket} from "@cloudflare/workers-types"

type Bindings = {DB: D1Database; BLOB: R2Bucket}

export function workerBinding<Key extends keyof Bindings>(key: Key): Bindings[Key] {
    const env = (globalThis as typeof globalThis & {__env__?: Bindings}).__env__
    const binding = env?.[key]
    if (!binding) throw new Error(`Missing Worker binding: ${key}`)
    return binding
}
