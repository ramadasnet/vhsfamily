import type {AdminMe} from "~~/shared/types/admin"

export default defineNuxtRouteMiddleware(async () => {
    const admin = useState<AdminMe | null>("admin-account", () => null)
    const forbidden = useState("admin-forbidden", () => false)
    try {
        admin.value = await useRequestFetch()<AdminMe>("/api/admin/me")
        forbidden.value = false
    } catch (error) {
        admin.value = null
        const status = (error as {statusCode?: number}).statusCode
        if (status === 403) forbidden.value = true
        else if (status === 401) return navigateTo("/login")
        else throw createError({statusCode: status ?? 500, statusMessage: "Unable to check admin access. Please try again."})
    }
})
