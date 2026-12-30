import type {AdminSettings} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminSettings> => {
    await requireAdmin(event)
    const emailBinding = import.meta.preset === "cloudflare-module" && Boolean(optionalWorkerBinding("EMAIL"))
    return buildAdminSettings(activeSettings(), {emailBinding})
})
