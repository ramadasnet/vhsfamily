export function sanitizeLoginRedirect(value: unknown): string | null {
    if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(value)) return null
    return value
}

export function sanitizeAdminRedirect(value: unknown): string | null {
    const path = sanitizeLoginRedirect(value)
    if (!path || path.length > 1024) return null
    const {pathname} = new URL(path, "https://admin.invalid")
    return pathname === "/admin" || pathname.startsWith("/admin/") ? path : null
}
