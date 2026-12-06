import type {Message} from "@cloudflare/workers-types"
import {runTask} from "nitropack/runtime"

/**
 * Runs background imports: the Worker consumes the IMPORTS queue (one item per
 * message, see server/worker-entry.ts), Bun resumes leftovers every minute.
 */
export default defineNitroPlugin((nitro) => {
    if (import.meta.preset === "cloudflare-module") {
        nitro.hooks.hook("cloudflare:queue", async ({batch}) => {
            await initWorkerConfig()
            for (const message of batch.messages as readonly Message<ImportQueueMessage>[]) {
                const outcome = await processImportItem(message.body.itemId).catch((error: unknown) => {
                    console.error(`[imports] item ${message.body.itemId} crashed`, error)
                    return "retry" as const
                })
                if (outcome === "retry") message.retry({delaySeconds: 60 * message.attempts})
                else message.ack()
            }
        })
        return
    }

    let running = false
    async function tick() {
        if (running) return
        running = true
        try {
            await runTask("imports:resume", {payload: {}})
        } catch (error) {
            console.error("[imports:resume] failed", error)
        } finally {
            running = false
        }
    }
    const interval = setInterval(() => void tick(), 60_000)
    interval.unref()
    nitro.hooks.hook("close", () => clearInterval(interval))
    // Items interrupted by a restart wait for their lease; queued ones resume right away.
    void tick()
})
