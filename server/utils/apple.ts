import {z} from "zod"

const issuer = "https://appleid.apple.com"
const headerSchema = z.object({alg: z.literal("RS256"), kid: z.string().min(1)})
const claimsSchema = z.object({
    iss: z.literal(issuer),
    aud: z.string(),
    exp: z.number().finite(),
    sub: z.string().min(1),
    email: z.email().optional(),
    email_verified: z.union([z.boolean(), z.string()]).optional()
})
const keysSchema = z.object({keys: z.array(z.object({kty: z.literal("RSA"), kid: z.string(), use: z.literal("sig"), alg: z.literal("RS256"), n: z.string(), e: z.string()}))})
let cachedKeys: {keys: z.infer<typeof keysSchema>["keys"]; expiresAt: number} | undefined

function decode(value: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url")
    return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))
}

/** Verifies Apple's signature and required identity claims before trusting a profile. */
export async function verifyAppleIdentityToken(token: string, audience: string) {
    let header: z.infer<typeof headerSchema>
    let claims: z.infer<typeof claimsSchema>
    let signature: Uint8Array<ArrayBuffer>
    const parts = token.split(".")
    const invalid = () => createError({statusCode: 401, statusMessage: "Invalid or expired Apple identity token"})
    try {
        if (parts.length !== 3) throw invalid()
        header = headerSchema.parse(JSON.parse(new TextDecoder().decode(decode(parts[0]!))))
        claims = claimsSchema.parse(JSON.parse(new TextDecoder().decode(decode(parts[1]!))))
        signature = decode(parts[2]!)
        if (claims.aud !== audience || claims.exp <= Date.now() / 1000) throw invalid()
    } catch {
        throw invalid()
    }

    if (!cachedKeys || cachedKeys.expiresAt <= Date.now()) {
        try {
            const jwks = keysSchema.parse(await $fetch(`${issuer}/auth/keys`, {timeout: 10000, retry: 0}))
            cachedKeys = {keys: jwks.keys, expiresAt: Date.now() + 60 * 60 * 1000}
        } catch {
            throw createError({statusCode: 503, statusMessage: "Apple sign-in temporarily unavailable"})
        }
    }
    const jwk = cachedKeys.keys.find(key => key.kid === header.kid)
    if (!jwk) throw invalid()
    try {
        const key = await crypto.subtle.importKey("jwk", jwk, {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["verify"])
        const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))
        if (!valid) throw invalid()
    } catch {
        throw invalid()
    }
    return claims
}
