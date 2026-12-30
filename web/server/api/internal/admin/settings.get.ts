import type {AdminSettings} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminSettings> => {
    await requireAdmin(event)
    const isWorker = import.meta.preset === "cloudflare-module"
    const emailBinding = isWorker && Boolean(optionalWorkerBinding("EMAIL"))
    const highlightsBinding = Boolean(optionalWorkerBinding("HIGHLIGHTS") && optionalWorkerBinding("HIGHLIGHT_STEPS"))
    return buildAdminSettings(activeSettings(), {emailBinding, highlightsBinding, isWorker, isDev: Boolean(import.meta.dev)})
})
