import {createHash} from "node:crypto"
import {expect, test} from "bun:test"
import {removeLegacyOverrides} from "../../runtime-env"
import {d1Connection, r2Connection} from "../../server/utils/cloudflare"
import {configuredLoginProviders} from "../../server/utils/login-providers"
import {smtpOptions} from "../../server/utils/mail"
import {runtimeSettings} from "../../server/utils/runtime-settings"
import {loadSettings} from "../../server/utils/settings"

test("loads native SetMeUp paths without coercing the session password", () => {
    const vars = {
        VHS_session_password: "false",
        VHS_creem_api_key: "example-creem-key",
        VHS_SESSION_PASSWORD: "old",
        VHS_CREEM_WEBHOOK_SECRET: "old",
        NUXT_SESSION_PASSWORD: "old",
        NITRO_SESSION_PASSWORD: "old",
        CLOUDFLARE_API_TOKEN: "shared"
    }
    const prior = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]))
    try {
        Object.assign(process.env, vars)
        const settings = loadSettings()
        expect(settings.session.password).toBe("false")
        expect(settings.creem.api.key).toBe("example-creem-key")
        expect(settings.creem.webhook.secret).toBe("")
        expect(settings.sharedCloudflareToken).toBe("shared")
        removeLegacyOverrides(process.env)
        expect(process.env.NUXT_SESSION_PASSWORD).toBeUndefined()
        expect(process.env.NITRO_SESSION_PASSWORD).toBeUndefined()
    } finally {
        for (const [key, value] of Object.entries(prior)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
})

test("settings.json is production-ready and the development file only overrides selected defaults", () => {
    const production = loadSettings(false, false, true)
    const development = loadSettings(false, true, true)
    expect(production.public.site.url).toBe("https://vhsfamily.com")
    expect(production.session.cookie?.secure).toBe(true)
    expect(development.public.site.url).toBe("http://localhost:3003")
    expect(development.session.cookie?.secure).toBe(false)
    expect(development.session.cookie?.path).toBe("/")
    expect(development.smtp).toEqual(production.smtp)
})

test("loads an explicit Infisical snapshot over bundled defaults", () => {
    const settings = loadSettings(true, false, false, {
        VHS: {public: {app: {name: "Snapshot app"}}, oauth: {google: {client: {id: "id", secret: "secret"}}}}
    })
    expect(settings.public.app.name).toBe("Snapshot app")
    expect(settings.public.site.url).toBe("https://vhsfamily.com")
    expect(settings.oauth.google.client).toEqual({id: "id", secret: "secret"})
})

test("the Apple redirect URL defaults to the configured site URL and an explicit value wins", () => {
    const apple = {client: {id: "services-id"}, team: {id: "team"}, key: {id: "key-id"}, private: {key: "private-key"}}
    const production = runtimeSettings(loadSettings(true, false, false, {VHS: {oauth: {apple}}}))
    expect(production.oauth.apple.redirectURL).toBe("https://vhsfamily.com/auth/apple")
    expect(configuredLoginProviders(production).web).toEqual(["apple"])
    // Infisical overrides settings.development.json, and the trailing slash does not double up.
    const development = runtimeSettings(loadSettings(true, true, false, {VHS: {public: {site: {url: "https://dev.vhsfamily.com/"}}}}))
    expect(development.oauth.apple.redirectURL).toBe("https://dev.vhsfamily.com/auth/apple")
    const explicit = loadSettings(true, true, false, {VHS: {oauth: {apple: {...apple, redirect: {url: "https://example.com/auth/apple"}}}}})
    expect(runtimeSettings(explicit).oauth.apple.redirectURL).toBe("https://example.com/auth/apple")
})

test("an environment site URL overrides Infisical and the development defaults", () => {
    const prior = process.env.VHS_public_site_url
    try {
        process.env.VHS_public_site_url = "https://dev.vhsfamily.com"
        const settings = loadSettings(true, true, false, {VHS: {public: {site: {url: "https://other.example"}}}})
        expect(runtimeSettings(settings).oauth.apple.redirectURL).toBe("https://dev.vhsfamily.com/auth/apple")
    } finally {
        if (prior === undefined) delete process.env.VHS_public_site_url
        else process.env.VHS_public_site_url = prior
    }
})

test("Cloudflare SMTP is the default, but never lends its token to a custom relay", () => {
    const config = {...loadSettings(false), sharedCloudflareToken: "shared"}
    expect(smtpOptions(config)).toEqual({host: "smtp.mx.cloudflare.net", port: 465, secure: true, auth: {user: "api_token", pass: "shared"}})
    expect(smtpOptions({...config, smtp: {...config.smtp, password: "specific"}}).auth?.pass).toBe("specific")
    expect(smtpOptions({...config, smtp: {...config.smtp, host: "smtp.example.com"}}).auth).toBeUndefined()
    expect(smtpOptions({...config, smtp: {...config.smtp, user: "another-user"}}).auth).toBeUndefined()
})

test("D1 and R2 prefer feature credentials and otherwise use the shared Cloudflare token", () => {
    const config = loadSettings(false)
    config.sharedCloudflareToken = "shared"
    config.cloudflare.account.id = "account"
    config.cloudflare.api.token.id = "shared-id"
    expect(d1Connection(config).token).toBe("shared")
    config.d1.api.token = "d1"
    expect(d1Connection(config).token).toBe("d1")
    expect(r2Connection(config)).toMatchObject({accessKeyId: "shared-id", secretAccessKey: createHash("sha256").update("shared").digest("hex")})
    config.r2.api.token = {value: "r2", id: "r2-id"}
    expect(r2Connection(config)).toMatchObject({
        accessKeyId: "r2-id",
        secretAccessKey: createHash("sha256").update("r2").digest("hex")
    })
    config.r2.api.token.id = ""
    expect(r2Connection(config)).toBeNull()
})
