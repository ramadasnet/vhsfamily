import type {Message} from "@cloudflare/workers-types"

/** Makes cloud films: every queue message is one step of one film (see server/utils/highlights/steps.ts). */
export default defineNitroPlugin((nitro) => {
    if (import.meta.preset !== "cloudflare-module") return
    nitro.hooks.hook("cloudflare:queue", async ({batch}) => {
        if (batch.queue !== HIGHLIGHT_QUEUE) return
        await initWorkerConfig()
        for (const message of batch.messages as readonly Message<HighlightMessage>[]) {
            // Never retried by the queue: a step that ran isn't run again, and the sweep wakes up a film without a next message.
            await stepHighlight(message.body).catch((error: unknown) => console.error(`[highlights] ${message.body.jobId} step crashed: ${error instanceof Error ? error.name : "unknown"}`))
            message.ack()
        }
    })
})
