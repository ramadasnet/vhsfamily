import type {D1Database, Queue, R2Bucket, SendEmail} from "@cloudflare/workers-types"
import type {HighlightMessage, HighlightService} from "./highlights/engine"

type Bindings = {
    DB: D1Database
    BLOB: R2Bucket
    IMPORTS?: Queue<{itemId: string}>
    EMAIL?: SendEmail
    HIGHLIGHTS?: HighlightService
    HIGHLIGHT_STEPS?: Queue<HighlightMessage>
}

export function workerBinding<Key extends keyof Bindings>(key: Key): NonNullable<Bindings[Key]> {
    const binding = optionalWorkerBinding(key)
    if (!binding) throw new Error(`Missing Worker binding: ${key}`)
    return binding
}

/** A binding that may be absent (e.g. the import queue outside production, or any binding under Bun). */
export function optionalWorkerBinding<Key extends keyof Bindings>(key: Key): Bindings[Key] | undefined {
    return (globalThis as typeof globalThis & {__env__?: Bindings}).__env__?.[key]
}
