export default defineEventHandler(async (event): Promise<unknown> => {
    const {secure} = await getUserSession(event)
    if (!secure?.adminIdentity) throw createError({statusCode: 401, statusMessage: "Admin sign-in required"})

    const method = event.method
    const path = adminBackendPath(getRouterParam(event, "path") ?? "", method)
    if (!path || (method !== "GET" && method !== "PATCH" && method !== "DELETE")) {
        throw createError({statusCode: 404, statusMessage: "Admin operation not found"})
    }
    return fetchAdminBackend(event, secure.adminIdentity, path, method, method === "PATCH" ? await readBody(event) : undefined)
})
