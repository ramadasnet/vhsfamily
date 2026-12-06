import type {ExecutionContext, MessageBatch} from "@cloudflare/workers-types"
import worker from "nitropack/presets/cloudflare/runtime/cloudflare-module"
import {useNitroApp} from "nitropack/runtime"

/**
 * Nitro's Worker entry, except queue batches are awaited: Nitro hands them to
 * `waitUntil`, so Cloudflare would acknowledge a batch before its import ran
 * and cut long downloads off ~30s after the handler returned.
 */
export default {
    ...worker,
    async queue(batch: MessageBatch, env: Record<string, unknown>, context: ExecutionContext) {
        ;(globalThis as {__env__?: unknown}).__env__ = env
        await useNitroApp().hooks.callHook("cloudflare:queue", {batch, event: batch, env, context})
    }
}
