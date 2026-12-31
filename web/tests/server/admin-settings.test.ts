import {describe, expect, test} from "bun:test"
import defaults from "../../settings.json"
import {ADMIN_SETTING_GROUPS, buildAdminSettings} from "../../server/utils/admin-settings"
import {loadSettings} from "../../server/utils/settings"

function leafKeys(node: Record<string, unknown>, prefix = ""): string[] {
    const keys: string[] = []
    for (const [key, value] of Object.entries(node)) {
        const path = prefix ? `${prefix}.${key}` : key
        if (path === "admin.defaults") continue
        if (value && typeof value === "object" && !Array.isArray(value)) {
            keys.push(...leafKeys(value as Record<string, unknown>, path))
        } else {
            keys.push(path)
        }
    }
    return keys
}

describe("admin settings allowlist and redaction", () => {
    test("accounts for every leaf setting in settings.json without duplicates", () => {
        const registered = ADMIN_SETTING_GROUPS.flatMap((group) => group.fields.map((field) => field.key))
        expect(new Set(registered).size).toBe(registered.length)
        const expected = leafKeys(defaults as Record<string, unknown>)
        for (const key of expected) {
            expect(registered).toContain(key)
        }
    })

    test("never leaks any secret setting or URL-embedded credential in serialized output", () => {
        const settings = loadSettings(false, false, false)
        const canaries = [
            "CANARY_GOOGLE_SECRET_01",
            "CANARY_APPLE_PRIVATE_KEY_02",
            "CANARY_MS_SECRET_03",
            "CANARY_GPHOTOS_SECRET_04",
            "CANARY_AI_API_KEY_05",
            "CANARY_AI_HEADER_TOKEN_06",
            "CANARY_AI_IMG_KEY_07",
            "CANARY_AI_IMG_HEADER_08",
            "CANARY_OPENROUTER_KEY_09",
            "CANARY_CREEM_API_KEY_10",
            "CANARY_CREEM_WEBHOOK_11",
            "CANARY_SMTP_PASSWORD_12",
            "CANARY_LOCATIONIQ_KEY_13",
            "CANARY_GEOAPIFY_KEY_14",
            "CANARY_CF_TOKEN_ID_15",
            "CANARY_D1_TOKEN_16",
            "CANARY_R2_TOKEN_ID_17",
            "CANARY_R2_TOKEN_VAL_18",
            "CANARY_SHARED_CF_TOKEN_19",
            "CANARY_ADMIN_SVC_TOKEN_20",
            "CANARY_SESSION_PASSWORD_21",
            "CANARY_INFISICAL_CLIENT_ID_22",
            "CANARY_INFISICAL_CLIENT_SECRET_23",
            "CANARY_URL_USER_24",
            "CANARY_URL_PASS_25"
        ]

        settings.oauth.google.client.secret = canaries[0]!
        settings.oauth.apple.private.key = canaries[1]!
        settings.oauth.microsoft.client.secret = canaries[2]!
        settings.google.photos.client.secret = canaries[3]!
        settings.ai.api.key = canaries[4]!
        settings.ai.headers = JSON.stringify({"cf-aig-authorization": `Bearer ${canaries[5]!}`})
        settings.ai.image.api.key = canaries[6]!
        settings.ai.image.headers = JSON.stringify({"x-api-key": canaries[7]!})
        settings.openrouter.api.key = canaries[8]!
        settings.creem.api.key = canaries[9]!
        settings.creem.webhook.secret = canaries[10]!
        settings.smtp.password = canaries[11]!
        settings.geocoding.locationiq.key = canaries[12]!
        settings.geocoding.geoapify.key = canaries[13]!
        settings.cloudflare.api.token.id = canaries[14]!
        settings.d1.api.token = canaries[15]!
        settings.r2.api.token.id = canaries[16]!
        settings.r2.api.token.value = canaries[17]!
        settings.sharedCloudflareToken = canaries[18]!
        settings.admin.service.token = canaries[19]!
        settings.session.password = canaries[20]!
        settings.infisical.clientId = canaries[21]!
        settings.infisical.clientSecret = canaries[22]!
        settings.infisical.projectId = "proj-123"
        settings.public.site.url = `https://${canaries[23]!}:${canaries[24]!}@vhsfamily.com`
        settings.ai.base.url = `https://${canaries[23]!}:${canaries[24]!}@gateway.example.com/v1`
        settings.infisical.siteUrl = `https://${canaries[23]!}:${canaries[24]!}@bad host:99999/api`
        settings.oauth.google.redirect.url = `https://${canaries[23]!}:${canaries[24]!}@example.com:invalid/callback`
        settings.mail.from = "noreply@vhsfamily.com"
        settings.admin.emails = "admin@vhsfamily.com"

        const result = buildAdminSettings(settings)
        const serialized = JSON.stringify(result)

        for (const canary of canaries) {
            expect(serialized).not.toContain(canary)
        }
        expect(result.infisical.siteUrl).toBe("https://bad host:99999/api")
        const byKey = new Map(result.groups.flatMap((group) => group.items).map((item) => [item.key, item]))
        expect(byKey.get("oauth.google.redirect.url")?.value).toBe("https://example.com:invalid/callback")
        expect(byKey.get("mail.from")?.value).toBe("noreply@vhsfamily.com")
        expect(byKey.get("admin.emails")?.value).toBe("admin@vhsfamily.com")

        const secretItems = result.groups.flatMap((group) => group.items).filter((item) => item.secret)
        expect(secretItems.length).toBe(23)
        expect(result.summary.secretsTotal).toBe(23)
        expect(result.summary.secretsConfigured).toBe(23)
        for (const item of secretItems) {
            expect(item.configured).toBe(true)
            expect(item.value).toBeNull()
            expect(item.defaultValue).toBeNull()
            expect(item.effectiveValue).toBeUndefined()
        }
        expect(result.source).toBe("infisical")
    })

    test("reports live overrides, bundled defaults, and effective fallbacks accurately", () => {
        const settings = loadSettings(true, false, false, {
            VHS: {
                public: {site: {url: "https://dev.vhsfamily.com"}},
                oauth: {google: {client: {id: "google-web-id", secret: "google-secret"}}},
                openrouter: {api: {key: "or-secret"}},
                creem: {ai: {credit: {price: 25}}}
            }
        })

        const result = buildAdminSettings(settings, {emailBinding: true})
        const byKey = new Map(result.groups.flatMap((group) => group.items).map((item) => [item.key, item]))

        expect(result.readOnly).toBe(true)
        expect(result.source).toBe("environment")
        expect(byKey.get("public.app.name")?.isDefault).toBe(true)
        expect(byKey.get("public.site.url")?.value).toBe("https://dev.vhsfamily.com")
        expect(byKey.get("public.site.url")?.isDefault).toBe(false)
        expect(byKey.get("oauth.apple.redirect.url")?.effectiveValue).toBe("https://dev.vhsfamily.com/auth/apple")
        expect(byKey.get("google.audience")?.effectiveValue).toBe("google-web-id")
        expect(byKey.get("ai.provider")?.effectiveValue).toBe("openrouter")
        expect(byKey.get("ai.text.model")?.effectiveValue).toBe("google/gemini-2.5-flash")
        expect(byKey.get("creem.ai.credit.price")?.value).toBe(25)
        expect(byKey.get("creem.ai.credit.price")?.isDefault).toBe(false)

        expect(result.groups.find((g) => g.id === "auth")?.status).toBe("Google")
        expect(result.groups.find((g) => g.id === "ai")?.status).toBe("openrouter")
        expect(result.groups.find((g) => g.id === "billing")?.status).toBe("Disabled")
        expect(result.groups.find((g) => g.id === "mail")?.status).toBe("Worker binding")
        expect(result.groups.find((g) => g.id === "geocoding")?.status).toBe("Disabled")
    })

    test("matches mailSender() Worker and dev restrictions for email readiness", () => {
        const settings = loadSettings(false, false, false)
        settings.sharedCloudflareToken = "cf-shared-token"

        // Workers without EMAIL binding never fall back to SMTP even if credentials exist.
        expect(buildAdminSettings(settings, {isWorker: true, emailBinding: false}).groups.find((g) => g.id === "mail")?.status).toBe("Not configured")
        settings.smtp.password = "explicit-pass"
        expect(buildAdminSettings(settings, {isWorker: true, emailBinding: false}).groups.find((g) => g.id === "mail")?.status).toBe("Not configured")
        expect(buildAdminSettings(settings, {isWorker: true, emailBinding: true}).groups.find((g) => g.id === "mail")?.status).toBe("Worker binding")

        // Development blocks the shared Cloudflare token fallback without an explicit SMTP password.
        settings.smtp.password = ""
        expect(buildAdminSettings(settings, {isWorker: false, isDev: true}).groups.find((g) => g.id === "mail")?.status).toBe("Not configured")
        expect(buildAdminSettings(settings, {isWorker: false, isDev: false}).groups.find((g) => g.id === "mail")?.status).toBe("SMTP ready")
        settings.smtp.password = "explicit-pass"
        expect(buildAdminSettings(settings, {isWorker: false, isDev: true}).groups.find((g) => g.id === "mail")?.status).toBe("SMTP ready")
    })

    test("shows cloud highlights as on only when films can be made", () => {
        const settings = loadSettings(false, false, false)
        const highlights = settings.highlights as unknown as {enabled: unknown; caption: {model: string}; budget: {monthly: unknown}}
        const group = (highlightsBinding: boolean) => buildAdminSettings(settings, {highlightsBinding}).groups.find((g) => g.id === "highlights")!
        const item = (key: string) => group(true).items.find((i) => i.key === `highlights.${key}`)!

        expect(group(true).status).toBe("Disabled")
        expect(item("budget.monthly").value).toBe(15)
        expect(item("caption.model").effectiveValue).toBe("off")
        expect(item("title.model").effectiveValue).toBeUndefined()

        // Overrides can arrive as text.
        highlights.enabled = "false"
        expect(group(true).status).toBe("Disabled")
        expect(item("enabled").value).toBe(false)
        highlights.enabled = "true"
        expect(item("enabled").value).toBe(true)
        expect(group(true).status).toBe("Enabled")
        expect(group(false).status).toBe("Off: film service not deployed")

        highlights.budget.monthly = ""
        expect(group(true).status).toBe("Off: invalid settings")
        expect(item("budget.monthly").value).toBe(15)
        expect(item("budget.monthly").isDefault).toBe(true)
    })

    test("reports Infisical as active on Bun even after preload clears VHS_infisical_clientSecret", () => {
        const settings = loadSettings(true, false, false, {loaded: true, VHS: {public: {site: {url: "https://vhsfamily.com"}}}})
        settings.infisical.clientId = "client-id"
        settings.infisical.clientSecret = ""
        settings.infisical.projectId = "proj-123"

        const result = buildAdminSettings(settings)
        expect(result.source).toBe("infisical")
        expect(result.infisical.configured).toBe(true)
        expect(result.groups.find((g) => g.id === "infisical")?.status).toBe("Connected")
        const clientSecret = result.groups.find((g) => g.id === "infisical")?.items.find((i) => i.key === "infisical.clientSecret")
        expect(clientSecret?.configured).toBe(true)
        expect(clientSecret?.isDefault).toBe(false)
        expect(clientSecret?.value).toBeNull()
    })
})

describe("internal admin settings handler", () => {
    test("enforces requireAdmin before reading settings", async () => {
        const g = globalThis as Record<string, unknown>
        const prior = {
            defineEventHandler: g.defineEventHandler,
            requireAdmin: g.requireAdmin,
            optionalWorkerBinding: g.optionalWorkerBinding,
            activeSettings: g.activeSettings,
            buildAdminSettings: g.buildAdminSettings
        }
        try {
            let authorized = false
            let activeCalled = false
            g.defineEventHandler = (fn: (event: unknown) => unknown) => fn
            g.requireAdmin = async () => {
                if (!authorized) throw new Error("401 unauthorized")
                return {user: {id: "u1"}, family: {id: "f1"}}
            }
            g.optionalWorkerBinding = () => undefined
            g.activeSettings = () => {
                activeCalled = true
                return loadSettings(false, false, false)
            }
            g.buildAdminSettings = buildAdminSettings

            const {default: handler} = await import("../../server/api/internal/admin/settings.get")
            await expect(handler({} as never)).rejects.toThrow("401 unauthorized")
            expect(activeCalled).toBe(false)

            authorized = true
            const payload = await handler({} as never)
            expect(activeCalled).toBe(true)
            expect(payload.readOnly).toBe(true)
            expect(payload.groups.length).toBe(ADMIN_SETTING_GROUPS.length)
        } finally {
            for (const [key, value] of Object.entries(prior)) {
                if (value === undefined) delete g[key]
                else g[key] = value
            }
        }
    })
})
