import {beforeAll, beforeEach, describe, expect, test} from "bun:test"

// Nitro auto-imports these globals in the server bundle; stub them for the module under test.
const globals = globalThis as Record<string, unknown>
let jwks: {keys: JsonWebKey[]} = {keys: []}
let fetches = 0
globals.createError = (input: {statusCode: number; statusMessage: string}) => Object.assign(new Error(input.statusMessage), input)
globals.$fetch = async () => {
    fetches++
    return jwks
}
const {verifyIdToken} = await import("../../server/utils/id-token")
globals.verifyIdToken = verifyIdToken
const {verifyGoogleIdToken} = await import("../../server/utils/google")

const audience = "web-client.apps.googleusercontent.com"
let keys: CryptoKeyPair
let otherKeys: CryptoKeyPair

const encode = (value: string | Uint8Array) =>
    Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

async function publicJwk(pair: CryptoKeyPair, kid: string) {
    return {...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, use: "sig", alg: "RS256"}
}

async function sign(claims: Record<string, unknown>, {kid = "k1", pair = keys} = {}) {
    const head = encode(JSON.stringify({alg: "RS256", kid, typ: "JWT"}))
    const body = encode(JSON.stringify(claims))
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`))
    return `${head}.${body}.${encode(new Uint8Array(signature))}`
}

const claims = (overrides: Record<string, unknown> = {}) => ({
    iss: "https://accounts.google.com",
    aud: audience,
    sub: "1234567890",
    email: "ana@example.com",
    email_verified: true,
    name: "Ana",
    exp: Math.floor(Date.now() / 1000) + 600,
    ...overrides
})

async function rejection(promise: Promise<unknown>) {
    try {
        await promise
    } catch (error) {
        return (error as {statusCode: number}).statusCode
    }
    throw new Error("Expected the token to be rejected")
}

beforeAll(async () => {
    const algorithm = {name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256"}
    keys = (await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"])) as CryptoKeyPair
    otherKeys = (await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"])) as CryptoKeyPair
    jwks = {keys: [await publicJwk(keys, "k1")]}
})

beforeEach(() => {
    fetches = 0
})

describe("verifyGoogleIdToken", () => {
    test("accepts a valid token and returns its claims", async () => {
        const result = await verifyGoogleIdToken(await sign(claims({iss: "accounts.google.com"})), [audience])
        expect(result.sub).toBe("1234567890")
        expect(result.email).toBe("ana@example.com")
    })

    test("rejects a token for another audience", async () => {
        expect(await rejection(verifyGoogleIdToken(await sign(claims({aud: "someone-else"})), [audience]))).toBe(401)
    })

    test("rejects an expired token", async () => {
        expect(await rejection(verifyGoogleIdToken(await sign(claims({exp: Math.floor(Date.now() / 1000) - 1})), [audience]))).toBe(401)
    })

    test("rejects a token from another issuer", async () => {
        expect(await rejection(verifyGoogleIdToken(await sign(claims({iss: "https://appleid.apple.com"})), [audience]))).toBe(401)
    })

    test("rejects a token signed with a key Google did not publish", async () => {
        expect(await rejection(verifyGoogleIdToken(await sign(claims(), {pair: otherKeys}), [audience]))).toBe(401)
    })

    test("rejects malformed tokens without fetching keys", async () => {
        expect(await rejection(verifyGoogleIdToken("not.a-token", [audience]))).toBe(401)
        expect(fetches).toBe(0)
    })

    test("is unavailable until an audience is configured", async () => {
        expect(await rejection(verifyGoogleIdToken(await sign(claims()), []))).toBe(503)
    })
})
