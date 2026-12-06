/** Picks up imports whose queue message was lost or whose worker stopped mid-item. */
export default defineTask<{resumed: number}>({
    meta: {
        name: "imports:resume",
        description: "Resume interrupted background imports"
    },
    async run() {
        if (import.meta.preset === "cloudflare-module") await initWorkerConfig()
        // Without a queue, a Worker cron processes items itself; stay inside its 15-minute limit.
        return {result: {resumed: await resumeImports(Date.now() + 10 * 60_000)}}
    }
})
