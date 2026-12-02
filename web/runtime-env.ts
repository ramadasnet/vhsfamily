export function removeLegacyOverrides(env: Record<string, string | undefined> = process.env) {
    for (const key of Object.keys(env)) {
        if (key.startsWith("NUXT_") || key.startsWith("NITRO_")) delete env[key]
    }
}
