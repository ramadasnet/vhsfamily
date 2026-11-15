/**
 * Global auth guard. Pages opt out with `definePageMeta({ auth: false })`
 * (landing, login, invite preview). Logged-in visitors of `/` and `/login`
 * are sent straight to the browse screen.
 */
export default defineNuxtRouteMiddleware((to) => {
    const {loggedIn} = useUserSession()
    const isPublic = to.meta.auth === false

    if (import.meta.dev && !loggedIn.value && to.query.test === "1") {
        return navigateTo("/auth/dev", {external: true})
    }

    if (isPublic) {
        if (loggedIn.value && (to.path === "/" || to.path === "/login")) {
            return navigateTo("/browse")
        }
        return
    }

    if (!loggedIn.value) {
        return navigateTo({path: "/login", query: to.fullPath !== "/browse" ? {redirect: to.fullPath} : {}})
    }
})
