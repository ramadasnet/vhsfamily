import {createHash} from "node:crypto"
import {expect, test} from "bun:test"
import {removeLegacyOverrides} from "../../runtime-env"
import {d1Connection, r2Connection} from "../../server/utils/cloudflare"
import {smtpOptions} from "../../server/utils/mail"
import {loadSettings} from "../../server/utils/settings"

test("loads only VHS_ settings and the shared token without coercing secrets", () => {
    const env = {
        VHS_SESSION_PASSWORD: "false",
        NUXT_SESSION_PASSWORD: "old",
        NITRO_SESSION_PASSWORD: "old",
        VHS_INFISICAL_CLIENT_SECRET: "bootstrap",
        CLOUDFLARE_API_TOKEN: "shared"
    }
    expect(loadSettings(env)).toEqual({VHS_SESSION_PASSWORD: "false", CLOUDFLARE_API_TOKEN: "shared"})
    removeLegacyOverrides(env)
    expect(Object.keys(env)).toEqual(["VHS_SESSION_PASSWORD", "VHS_INFISICAL_CLIENT_SECRET", "CLOUDFLARE_API_TOKEN"])
})

test("Cloudflare SMTP is the default, but never lends its token to a custom relay", () => {
    const config = {CLOUDFLARE_API_TOKEN: "shared"}
    expect(smtpOptions(config)).toEqual({host: "smtp.mx.cloudflare.net", port: 465, secure: true, auth: {user: "api_token", pass: "shared"}})
    expect(smtpOptions({...config, VHS_SMTP_PASSWORD: "specific"}).auth?.pass).toBe("specific")
    expect(smtpOptions({...config, VHS_SMTP_HOST: "smtp.example.com"}).auth).toBeUndefined()
    expect(smtpOptions({...config, VHS_SMTP_USER: "another-user"}).auth).toBeUndefined()
})

test("D1 and R2 prefer feature credentials and otherwise use the shared Cloudflare token", () => {
    const config = {CLOUDFLARE_API_TOKEN: "shared", VHS_CLOUDFLARE_ACCOUNT_ID: "account", VHS_CLOUDFLARE_API_TOKEN_ID: "shared-id"}
    expect(d1Connection(config).token).toBe("shared")
    expect(d1Connection({...config, VHS_D1_API_TOKEN: "d1"}).token).toBe("d1")
    expect(r2Connection(config)).toMatchObject({accessKeyId: "shared-id", secretAccessKey: createHash("sha256").update("shared").digest("hex")})
    expect(r2Connection({...config, VHS_R2_API_TOKEN: "r2", VHS_R2_API_TOKEN_ID: "r2-id"})).toMatchObject({
        accessKeyId: "r2-id",
        secretAccessKey: createHash("sha256").update("r2").digest("hex")
    })
    expect(r2Connection({...config, VHS_R2_API_TOKEN: "r2"})).toBeNull()
})
