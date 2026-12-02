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
                if (credentials.clientSecret === "test-bootstrap-secret") return Response.json({accessToken: "test-access-token"})
            }
            if (
                url.pathname === "/api/v4/secrets" &&
                url.searchParams.get("environment") === "prod" &&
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
        assert.equal(process.env.VHS_oauth_google_client_id, "environment-wins")
        assert.equal(process.env.VHS_oauth_google_client_secret, "")
        for (const key of ["NUXT_PUBLIC_SITE_URL", "NITRO_PUBLIC_SITE_URL", "SMU_INFISICAL_CLIENT_SECRET", "UNRELATED_SECRET"]) {
            assert.equal(process.env[key], undefined)
        }
        const child = 'import {getSettings} from "./server/utils/settings"; if (getSettings().oauth.google.client.secret !== "test-google-secret") process.exit(1)'
        assert.equal(await Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", child], {env: process.env}).exited, 0)
    `
    const startup = Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", source], {
        env: {
            SMU_INFISICAL_CLIENT_ID: "test-client",
            SMU_INFISICAL_CLIENT_SECRET: "test-bootstrap-secret",
            SMU_INFISICAL_PROJECT_ID: "test-project",
            SMU_INFISICAL_SECRET_PATH: "/vhs",
            SMU_INFISICAL_SITE_URL: mock.url.origin,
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
