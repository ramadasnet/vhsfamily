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
                        session_password: "unprefixed-password",
                        VHS_oauth_google_client_id: "test-google-client",
                        VHS_oauth_google_client_secret: "test-google-secret",
                        oauth_google_client_secret: "unprefixed-google-secret",
                        oauth_microsoft_client_id: "unprefixed-microsoft-client",
                        admin_service_token: "unprefixed-admin-token",
                        NUXT_PUBLIC_SITE_URL: "https://legacy.example",
                        CLOUDFLARE_API_TOKEN: "test-cloudflare-token",
                        VHS_infisical_clientSecret: "not-a-bootstrap-setting",
                        infisical_environment: "not-a-bootstrap-setting",
                        UNRELATED_SECRET: "do-not-upload"
                    }).map(([secretKey, secretValue]) => ({secretKey, secretValue}))
                })
            }
            return new Response(null, {status: 401})
        }
    })
    const source = `
        import {strict as assert} from "node:assert"
        import {getSettings, loadSettings} from "./server/utils/settings"
        const settings = getSettings()
        assert.equal(settings.session.password, ${JSON.stringify(password)})
        assert.equal(JSON.parse(process.env.__VHS_RUNTIME_SESSION).password, ${JSON.stringify(password)})
        assert.equal(settings.oauth.google.client.id, "environment-wins")
        assert.equal(settings.oauth.google.client.secret, "test-google-secret")
        assert.equal(settings.oauth.microsoft.client.id, "unprefixed-microsoft-client")
        assert.equal(loadSettings(true, false, true).admin.service.token, "unprefixed-admin-token")
        assert.equal(settings.sharedCloudflareToken, "test-cloudflare-token")
        assert.equal(settings.public.site.url, "https://vhsfamily.com")
        assert.equal(settings.infisical.clientSecret, "")
        assert.equal(settings.infisicalLoaded, true)
        assert.equal(settings.infisical.environment, "test")
        assert.equal(JSON.parse(process.env.__VHS_INFISICAL_SETTINGS).VHS.infisical, undefined)
        assert.equal(JSON.parse(process.env.__VHS_INFISICAL_SETTINGS).VHS.UNRELATED, undefined)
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
            oauth_microsoft_client_id: "ignored-environment-override",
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

test("Worker startup retries a failed Infisical load and caches the successful snapshot", async () => {
    let logins = 0
    let reads = 0
    using mock = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            const {pathname} = new URL(request.url)
            if (pathname === "/api/v1/auth/universal-auth/login") {
                if (++logins === 1) return new Response(null, {status: 401})
                return Response.json({accessToken: "test-access-token"})
            }
            if (pathname === "/api/v4/secrets") {
                reads++
                return Response.json({
                    secrets: [
                        {secretKey: "session_password", secretValue: "local-test-session-key".repeat(2)},
                        {secretKey: "oauth_google_client_id", secretValue: "test-google-client"},
                        {secretKey: "oauth_google_client_secret", secretValue: "test-google-secret"}
                    ]
                })
            }
            return new Response(null, {status: 404})
        }
    })
    const source = `
        import {mock} from "bun:test"
        import {strict as assert} from "node:assert"
        mock.module("nitropack/runtime", () => ({useRuntimeConfig() { throw new Error("Unexpected Nitro fallback") }}))
        const {initWorkerConfig, publicRuntimeConfig} = await import("./server/utils/public-config")
        const failed = initWorkerConfig()
        assert.equal(initWorkerConfig(), failed)
        await assert.rejects(failed, /Could not load settings from Infisical/)
        const retry = initWorkerConfig()
        assert.notEqual(retry, failed)
        assert.equal(initWorkerConfig(), retry)
        const config = await retry
        assert.equal(config.oauth.google.clientId, "test-google-client")
        assert.equal(publicRuntimeConfig(), config)
        assert.equal(initWorkerConfig(), retry)
    `
    const startup = Bun.spawn([process.execPath, "--no-env-file", "-e", source], {
        env: {
            VHS_infisical_clientId: "test-client",
            VHS_infisical_clientSecret: "test-bootstrap-secret",
            VHS_infisical_projectId: "test-project",
            VHS_infisical_siteUrl: mock.url.origin,
            VHS_session_password: "",
            PATH: parse(process.execPath).dir
        },
        stderr: "pipe"
    })
    // The failed attempt logs its reason once, without any bootstrap values.
    const stderr = await new Response(startup.stderr).text()
    expect(stderr).toBe("[vhs] Worker startup failed: Could not load settings from Infisical (Infisical login failed: 401 ); check the VHS_infisical_* configuration and machine identity access\n")
    expect(stderr).not.toContain("test-bootstrap-secret")
    expect(await startup.exited).toBe(0)
    expect(logins).toBe(2)
    expect(reads).toBe(1)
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
