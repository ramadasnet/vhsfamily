export default defineEventHandler((event) => {
    if (["/auth/google", "/auth/microsoft", "/auth/x", "/auth/dev"].includes(getRequestURL(event).pathname)) {
        rememberLoginRedirect(event)
    }
})
