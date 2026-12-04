export default defineNitroPlugin(() => {
    if (import.meta.dev || import.meta.preset === "cloudflare-module") return
    validatePublicConfig(useRuntimeConfig())
})
