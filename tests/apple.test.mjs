import {expect, test} from "bun:test"
import {verifyAppleIdentityToken} from "../server/utils/apple"

globalThis.createError = ({statusCode, statusMessage}) => Object.assign(new Error(statusMessage), {statusCode})

test("Apple identity verification trusts only signed, current claims for this app", async () => {
    const pair = await crypto.subtle.generateKey({name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256"}, true, ["sign", "verify"])
    const jwk = {...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "test", alg: "RS256", use: "sig"}
    let fetches = 0
    globalThis.$fetch = async () => { fetches++; return {keys: [jwk]} }
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url")
    const claims = {iss: "https://appleid.apple.com", aud: "net.ramadas.vhsfamily", exp: Date.now() / 1000 + 300, sub: "apple-user", email: "user@example.com", email_verified: "true"}
    const token = async (overrides = {}, header = {}) => {
        const input = `${encode({alg: "RS256", kid: "test", ...header})}.${encode({...claims, ...overrides})}`
        const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input))
        return `${input}.${Buffer.from(signature).toString("base64url")}`
    }
    const verify = value => verifyAppleIdentityToken(value, claims.aud)
    expect(await verify(await token())).toEqual(claims)
    expect((await verify(await token({email: undefined, email_verified: undefined}))).sub).toBe(claims.sub)
    for (const value of ["", "garbage", "a.b.c", await token({aud: "another-app"}), await token({iss: "https://attacker.example"}), await token({exp: 0}), await token({sub: ""}), await token({}, {alg: "none"}), await token({}, {kid: "unknown"})]) {
        await expect(verify(value)).rejects.toMatchObject({statusCode: 401})
    }
    const valid = await token()
    const parts = valid.split(".")
    parts[1] = encode({...claims, sub: "tampered"})
    await expect(verify(parts.join("."))).rejects.toMatchObject({statusCode: 401})
    expect(fetches).toBe(1)
})
