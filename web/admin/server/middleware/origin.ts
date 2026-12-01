export default defineEventHandler(event => {
    if (!["GET", "HEAD", "OPTIONS"].includes(event.method) &&
        getRequestHeader(event, "origin") !== useRuntimeConfig(event).adminOrigin) {
        throw createError({statusCode: 403, statusMessage: "Invalid request origin"})
    }
})
