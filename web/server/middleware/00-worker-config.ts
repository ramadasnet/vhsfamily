import {mergeRuntimeConfig} from "../utils/runtime-config-merge"

export default defineEventHandler(async (event) => {
    if (import.meta.preset === "cloudflare-module") {
        mergeRuntimeConfig(useRuntimeConfig(event), await initWorkerConfig())
    }
})
