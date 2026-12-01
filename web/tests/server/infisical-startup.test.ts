import {expect, test} from "bun:test"
import {parse} from "node:path"

test("Infisical is loaded once at startup and fills only missing VHS settings", async () => {
    const password = "local-test-session-key".repeat(2)
    let reads = 0
    const mock = Bun.serve({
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
                request.headers.get("authorization") === "Bearer test-access-token"
            ) {
                reads++
                return Response.json({
                    secrets: Object.entries({
                        VHS_session_password: password,
                        VHS_oauth_google_client_id: "test-google-client",
                        VHS_oauth_google_client_secret: "test-google-secret",
                        NUXT_PUBLIC_SITE_URL: "https://legacy.example",
                        VHS_INFISICAL_CLIENT_SECRET: "test-bootstrap-secret",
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
        assert.equal(process.env.VHS_session_password, ${JSON.stringify(password)})
        assert.equal(getSettings().session.password, ${JSON.stringify(password)})
        assert.equal(process.env.VHS_oauth_google_client_id, "environment-wins")
        assert.equal(process.env.VHS_oauth_google_client_secret, "test-google-secret")
        for (const key of ["NUXT_PUBLIC_SITE_URL", "NITRO_PUBLIC_SITE_URL", "VHS_INFISICAL_CLIENT_SECRET", "UNRELATED_SECRET"]) {
            assert.equal(process.env[key], undefined)
        }
        assert.equal(await Bun.spawn([process.execPath, "--preload", "./server/preload.ts", "-e", ""]).exited, 0)
    `
    const startup = Bun.spawn([process.execPath, "--no-env-file", "--preload", "./server/preload.ts", "-e", source], {
        env: {
            VHS_INFISICAL_CLIENT_ID: "test-client",
            VHS_INFISICAL_CLIENT_SECRET: "test-bootstrap-secret",
            VHS_INFISICAL_PROJECT_ID: "test-project",
            VHS_INFISICAL_SITE_URL: mock.url.origin,
            VHS_oauth_google_client_id: "environment-wins",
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
