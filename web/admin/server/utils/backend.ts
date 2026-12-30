import type {H3Event} from "h3"

/** Allow only the operations provided by the Worker admin API. */
export function adminBackendPath(path: string, method: string): string | null {
    if (method === "GET" && /^(me|stats|subscriptions|families|users|settings)$/.test(path)) return path
    if (["GET", "PATCH", "DELETE"].includes(method) && /^(families|users)\/[a-zA-Z0-9_-]{1,128}$/.test(path)) return path
    return null
}

export function fetchAdminBackend(event: H3Event, identity: {subject: string, email: string}, path: string, method: "GET" | "PATCH" | "DELETE", body?: Record<string, unknown>): Promise<unknown> {
    const {adminBackendOrigin, adminServiceToken} = useRuntimeConfig(event)
    return $fetch<unknown>(`/api/internal/admin/${path}`, {
        baseURL: adminBackendOrigin,
        method,
        headers: {
            authorization: `Bearer ${adminServiceToken}`,
            "x-vhs-admin-subject": identity.subject,
            "x-vhs-admin-email": identity.email
        },
        query: method === "GET" && ["subscriptions", "families", "users"].includes(path) ? getQuery(event) : undefined,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        retry: 0
    }).catch((error: {statusCode?: number; statusMessage?: string; data?: {statusMessage?: string}}) => {
        const statusCode = error.statusCode
        if (statusCode && statusCode >= 400 && statusCode < 500 && statusCode !== 401) {
            throw createError({statusCode, statusMessage: error.data?.statusMessage || error.statusMessage})
        }
        throw createError({statusCode: 502, statusMessage: "Admin backend unavailable"})
    })
}
