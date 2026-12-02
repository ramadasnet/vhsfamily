import {expect, test} from "bun:test"
import {parse} from "node:path"

test("SetMeUp loads Infisical once at startup and fills only missing or empty VHS settings", async () => {
    const password = "local-test-session-key".repeat(2)
    let reads = 0
    const mock = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
            const url = new URL(request.url)
            if (url.pathname === "/api/v1/auth/universal-auth/login") {
                const credentials = await request.json()
                if (credentials.clientId === "test-client" && credentials.clientSecret === "test-bootstrap-secret")
                    return Response.json({accessToken: "test-access-token"})
            }
            if (
                url.pathname === "/api/v4/secrets" &&
                url.searchParams.get("environment") === "test" &&
                url.searchParams.get("projectId") === "test-project" &&
                url.searchParams.get("secretPath") === "/vhs" &&
                url.searchParams.get("includeImports") === "true" &&
                request.headers.get("authorization") === "Bearer test-access-token"
            ) {
                reads++
                return Response.json({
                    imports: [{secrets: [{secretKey: "VHS_session_password", secretValue: "imported-value"}]}],
                    secrets: Object.entries({
                        VHS_session_password: password,
                        VHS_oauth_google_client_id: "test-google-client",
                        VHS_oauth_google_client_secret: "test-google-secret",
                        NUXT_PUBLIC_SITE_URL: "https://legacy.example",
                        CLOUDFLARE_API_TOKEN: "test-cloudflare-token",
                        VHS_infisical_clientSecret: "not-a-bootstrap-setting",
                        UNRELATED_SECRET: "do-not-upload"
                    }).map(([secretKey, secretValue]) => ({secretKey, secretValue}))
                })
            }
            return new Response(null, {status: 401})
        }
    })
    const source = `
        import {strict as assert} from "node:assert"
        import {getSettings} from "./server/utils/settings"
        const settings = getSettings()
        assert.equal(settings.session.password, ${JSON.stringify(password)})
        assert.equal(JSON.parse(process.env.__VHS_RUNTIME_SESSION).password, ${JSON.stringify(password)})
        assert.equal(settings.oauth.google.client.id, "environment-wins")
        assert.equal(settings.oauth.google.client.secret, "test-google-secret")
        assert.equal(settings.sharedCloudflareToken, "test-cloudflare-token")
        assert.equal(settings.public.site.url, "https://vhsfamily.com")
        assert.equal(settings.infisical.clientSecret, "")
        assert.equal(process.env.VHS_oauth_google_client_id, "environment-wins")
        assert.equal(process.env.VHS_oauth_google_client_secret, "")
        for (const key of ["NUXT_PUBLIC_SITE_URL", "NITRO_PUBLIC_SITE_URL", "VHS_infisical_clientSecret", "UNRELATED_SECRET"]) {
            assert.equal(process.env[key], undefined)
        }
        const child = 'import {getSettings} from "./server/utils/settings"; if (getSettings().oauth.google.client.secret !== "test-google-secret") process.exit(1)'
        assert.equal(await Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", child], {env: process.env}).exited, 0)
    `
    const startup = Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", source], {
        env: {
            VHS_infisical_clientId: "test-client",
            VHS_infisical_clientSecret: "test-bootstrap-secret",
            VHS_infisical_projectId: "test-project",
            VHS_infisical_environment: "test",
            VHS_infisical_secretPath: "/vhs",
            VHS_infisical_siteUrl: mock.url.origin,
            VHS_oauth_google_client_id: "environment-wins",
            VHS_oauth_google_client_secret: "",
            NITRO_PUBLIC_SITE_URL: "https://legacy.example",
            NUXT_PUBLIC_SITE_URL: "https://legacy.example",
            PATH: parse(process.execPath).dir
        },
        stdout: "pipe",
        stderr: "pipe"
    })
    try {
        const error = await new Response(startup.stderr).text()
        expect(error).toBe("")
        expect(await startup.exited).toBe(0)
        expect(reads).toBe(1)
    } finally {
        mock.stop(true)
    }
})

test("Infisical bootstrap ignores SetMeUp's default connection environment variables", async () => {
    const env = {
        SMU_INFISICAL_CLIENT_ID: "ignored",
        SMU_INFISICAL_CLIENT_SECRET: "ignored",
        SMU_INFISICAL_PROJECT_ID: "ignored",
        SMU_INFISICAL_SITE_URL: "invalid-url",
        PATH: parse(process.execPath).dir
    }
    for (const [overrides, message] of [
        [{}, ""],
        [{VHS_infisical_required: "true"}, "VHS_infisical_clientId is required"],
        [{VHS_infisical_clientId: "test-client"}, "VHS_infisical_clientSecret must be a nonempty string"]
    ] as const) {
        const startup = Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", "void 0"], {
            env: {...env, ...overrides},
            stderr: "pipe"
        })
        const error = await new Response(startup.stderr).text()
        if (message) expect(error).toContain(message)
        else expect(error).toBe("")
        expect(await startup.exited).toBe(message ? 1 : 0)
    }
})
