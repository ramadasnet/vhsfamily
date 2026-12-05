/**
 * Overlays the Worker's settings on the event runtime config. Sections are merged rather than
 * replaced, so build-time module defaults (for example nuxt-auth-utils' `public.auth`) survive,
 * and undefined settings keep the existing value.
 */
export function mergeRuntimeConfig<Target extends Record<string, unknown>>(target: Target, source: Record<string, unknown>): Target {
    const merged = target as Record<string, unknown>
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined) continue
        const current = merged[key]
        merged[key] = isPlainObject(current) && isPlainObject(value) ? mergeRuntimeConfig({...current}, value) : value
    }
    return target
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}
