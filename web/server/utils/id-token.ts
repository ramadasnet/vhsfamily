import {z} from "zod"

/** Issuer and key set of an OpenID provider whose RS256 ID tokens the native apps send. */
export interface IdTokenProvider {
    name: string
    issuers: string[]
    jwksUrl: string
}

const headerSchema = z.object({alg: z.literal("RS256"), kid: z.string().min(1)})
const claimsSchema = z.object({
    iss: z.string(),
    aud: z.string(),
    exp: z.number().finite(),
    sub: z.string().min(1),
    email: z.email().optional(),
    email_verified: z.union([z.boolean(), z.string()]).optional(),
    name: z.string().optional(),
    picture: z.url().optional()
})
const keysSchema = z.object({keys: z.array(z.object({kty: z.literal("RSA"), kid: z.string(), use: z.literal("sig"), alg: z.literal("RS256"), n: z.string(), e: z.string()}))})
type Jwk = z.infer<typeof keysSchema>["keys"][number]
const cachedKeys = new Map<string, {keys: Jwk[]; fetchedAt: number}>()
const KEYS_TTL = 60 * 60 * 1000
const KEYS_MIN_REFRESH = 5 * 60 * 1000

function decode(value: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url")
    return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))
}

/** Loads the provider's signing keys, refetching after the TTL or once when a rotated key id appears. */
async function signingKey(provider: IdTokenProvider, kid: string): Promise<Jwk | undefined> {
    let cached = cachedKeys.get(provider.jwksUrl)
    const stale = !cached || cached.fetchedAt + KEYS_TTL <= Date.now()
    const rotated = cached && !cached.keys.some(key => key.kid === kid) && cached.fetchedAt + KEYS_MIN_REFRESH <= Date.now()
    if (stale || rotated) {
        try {
            const jwks = keysSchema.parse(await $fetch(provider.jwksUrl, {timeout: 10000, retry: 0}))
            cached = {keys: jwks.keys, fetchedAt: Date.now()}
            cachedKeys.set(provider.jwksUrl, cached)
        } catch {
            throw createError({statusCode: 503, statusMessage: `${provider.name} sign-in temporarily unavailable`})
        }
    }
    return cached?.keys.find(key => key.kid === kid)
}

/** Verifies an RS256 ID token's signature, issuer, audience and expiry before trusting its profile claims. */
export async function verifyIdToken(token: string, provider: IdTokenProvider, audiences: string[]) {
    let header: z.infer<typeof headerSchema>
    let claims: z.infer<typeof claimsSchema>
    let signature: Uint8Array<ArrayBuffer>
    const parts = token.split(".")
    const invalid = () => createError({statusCode: 401, statusMessage: `Invalid or expired ${provider.name} identity token`})
    try {
        if (parts.length !== 3) throw invalid()
        header = headerSchema.parse(JSON.parse(new TextDecoder().decode(decode(parts[0]!))))
        claims = claimsSchema.parse(JSON.parse(new TextDecoder().decode(decode(parts[1]!))))
        signature = decode(parts[2]!)
        if (!provider.issuers.includes(claims.iss) || !audiences.includes(claims.aud) || claims.exp <= Date.now() / 1000) throw invalid()
    } catch {
        throw invalid()
    }

    const jwk = await signingKey(provider, header.kid)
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
