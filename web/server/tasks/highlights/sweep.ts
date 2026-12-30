/** Wakes up cloud films that lost their message, and removes orphaned and expired ones. */
export default defineTask<{woken: number; removed: number}>({
    meta: {
        name: "highlights:sweep",
        description: "Resume interrupted cloud highlights and clean up old ones"
    },
    async run() {
        if (import.meta.preset === "cloudflare-module") await initWorkerConfig()
        return {result: await sweepHighlights()}
    }
})
