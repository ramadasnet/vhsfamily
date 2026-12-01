/**
 * Global auth guard. Pages opt out with `definePageMeta({ auth: false })`
 * (landing, login, invite preview). Logged-in visitors of `/` and `/login`
 * are sent straight to the browse screen.
 */
export default defineNuxtRouteMiddleware((to) => {
    if (!to.matched.length) return

    const {loggedIn} = useUserSession()
    const isPublic = to.meta.auth === false

    if (import.meta.dev && !loggedIn.value && to.query.test === "1") {
        const query = {...to.query}
        delete query.test
        const redirect = to.path === "/login" && typeof query.redirect === "string" ? query.redirect : {path: to.path, query}
        const path = typeof redirect === "string" ? redirect : useRouter().resolve(redirect).fullPath
        return navigateTo(`/auth/dev?redirect=${encodeURIComponent(path)}`, {external: true})
    }

    if (isPublic) {
        if (loggedIn.value && (to.path === "/" || to.path === "/login")) {
            const redirect = to.query.redirect
            return navigateTo(typeof redirect === "string" && redirect.startsWith("/") && !redirect.startsWith("//") && !/[\\\u0000-\u0020]/.test(redirect) ? redirect : "/browse")
        }
        return
    }

    if (!loggedIn.value) {
        return navigateTo({path: "/login", query: to.fullPath !== "/browse" ? {redirect: to.fullPath} : {}})
    }
})
