export default defineEventHandler(async (event) => {
    if (import.meta.preset === "cloudflare-module") {
        Object.assign(useRuntimeConfig(event), await initWorkerConfig())
    }
})
