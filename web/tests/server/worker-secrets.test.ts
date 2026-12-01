import {expect, test} from "bun:test"
import {mkdtemp, readFile, rm, stat} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"

test("the Worker release exports only allowed Infisical settings and fails closed on an invalid session key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vhsfamily-worker-"))
    const output = join(dir, "worker-secrets.json")
    let password = "local-test-session-key".repeat(2)
    const mock = Bun.serve({
        port: 0,
        async fetch(request) {
            const url = new URL(request.url)
            if (url.pathname === "/api/v1/auth/universal-auth/login") {
                const credentials = await request.json()
                if (credentials.clientSecret === "test-bootstrap-secret") return Response.json({accessToken: "test-access-token"})
            }
            if (url.pathname === "/api/v4/secrets" && url.searchParams.get("environment") === "prod" &&
                request.headers.get("authorization") === "Bearer test-access-token") {
                return Response.json({secrets: Object.entries({
                    NUXT_SESSION_PASSWORD: password,
                    NUXT_OAUTH_GOOGLE_CLIENT_ID: "test-google-client",
                    NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "test-google-secret",
                    VHS_INFISICAL_CLIENT_SECRET: "test-bootstrap-secret",
                    UNRELATED_SECRET: "do-not-upload"
                }).map(([secretKey, secretValue]) => ({secretKey, secretValue}))})
            }
            return new Response(null, {status: 401})
        }
    })
    const exportSecrets = (path: string) => Bun.spawn([process.execPath, "scripts/worker-secrets.ts", path], {
        env: {
            VHS_INFISICAL_CLIENT_ID: "test-client",
            VHS_INFISICAL_CLIENT_SECRET: "test-bootstrap-secret",
            VHS_INFISICAL_PROJECT_ID: "test-project",
            VHS_INFISICAL_SITE_URL: mock.url.origin
        },
        stdout: "pipe", stderr: "pipe"
    })
    try {
        expect(await exportSecrets(output).exited).toBe(0)
        expect((await stat(output)).mode & 0o777).toBe(0o600)
        expect(JSON.parse(await readFile(output, "utf8"))).toEqual({
            NUXT_ADMIN_SERVICE_TOKEN: "disabled",
            NUXT_SESSION_PASSWORD: password,
            NUXT_OAUTH_GOOGLE_CLIENT_ID: "test-google-client",
            NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "test-google-secret"
        })
        password = "too-short"
        const rejected = join(dir, "rejected.json")
        expect(await exportSecrets(rejected).exited).not.toBe(0)
        expect(await Bun.file(rejected).exists()).toBe(false)
    } finally {
        mock.stop(true)
        await rm(dir, {recursive: true, force: true})
    }
})
