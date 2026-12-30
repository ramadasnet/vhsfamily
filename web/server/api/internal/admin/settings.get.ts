import type {AdminSettings} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminSettings> => {
    await requireAdmin(event)
    const isWorker = import.meta.preset === "cloudflare-module"
    const emailBinding = isWorker && Boolean(optionalWorkerBinding("EMAIL"))
    return buildAdminSettings(activeSettings(), {emailBinding, isWorker, isDev: Boolean(import.meta.dev)})
})
