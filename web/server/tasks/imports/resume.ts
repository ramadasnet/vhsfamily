/** Picks up imports whose queue message was lost or whose worker stopped mid-item. */
export default defineTask<{resumed: number}>({
    meta: {
        name: "imports:resume",
        description: "Resume interrupted background imports"
    },
    async run() {
        const worker = import.meta.preset === "cloudflare-module"
        if (worker) await initWorkerConfig()
        // Without a queue, a Worker cron processes items itself and must stay inside its 15-minute limit:
        // an item still running at the deadline is stopped and retried later. Bun only stops starting new items.
        return {result: {resumed: await resumeImports(Date.now() + (worker ? 13 : 10) * 60_000, worker)}}
    }
})
