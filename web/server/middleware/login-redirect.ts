export default defineEventHandler((event) => {
    if (event.method === "GET" && ["/auth/google", "/auth/apple", "/auth/microsoft", "/auth/dev"].includes(getRequestURL(event).pathname)) {
        rememberLoginRedirect(event)
    }
})
