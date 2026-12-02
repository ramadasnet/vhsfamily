// Runs the Nuxt dev server and the Cloudflare Tunnel together, stopping both when either exits.
// The tunnel is only started when VHS_public_site_url is a public hostname and
// .cloudflared/credentials.json exists; otherwise just the dev server runs.
import {getSettings} from "../server/utils/settings"

const port = 3003
const credentialsFile = ".cloudflared/credentials.json"
const configFile = ".cloudflared/config.yml"

const host = new URL(getSettings().public.site.url).hostname
const local = host === "localhost" || host === "127.0.0.1"

const commands = [
    {
        name: "nuxt",
        command: [process.execPath, "--preload", "./server/preload.ts", "./node_modules/.bin/nuxt", "dev", "--no-fork", "--host", "0.0.0.0", "--port", String(port)]
    }
]

if (!local && (await Bun.file(credentialsFile).exists())) {
    const {TunnelID: tunnelId} = await Bun.file(credentialsFile).json()
    await Bun.write(
        configFile,
        `tunnel: ${tunnelId}
credentials-file: ${credentialsFile}
noTLSVerify: true
ingress:
    - hostname: ${host}
      service: http://localhost:${port}
    - service: http_status:404
`
    )
    console.log(`[dev] Tunnel routes https://${host} -> :${port}`)
    commands.push({name: "cloudflared", command: ["cloudflared", "tunnel", "--config", configFile, "run"]})
} else {
    console.log("[dev] Tunnel disabled (VHS_public_site_url is local or .cloudflared/credentials.json is missing)")
}

const children = []
let stopping = false
let receivedSignal

function stopChildren(signal = "SIGTERM") {
    if (stopping) return
    stopping = true
    for (const child of children) child.process.kill(signal)
}

for (const entry of commands) {
    try {
        console.log(`[dev] Starting ${entry.name}`)
        children.push({name: entry.name, process: Bun.spawn(entry.command, {env: process.env, stdin: "inherit", stdout: "inherit", stderr: "inherit"})})
    } catch (error) {
        console.error(`[dev] Could not start ${entry.name}:`, error)
        stopChildren()
        process.exitCode = 1
        break
    }
}

process.once("SIGINT", () => {
    receivedSignal = "SIGINT"
    stopChildren()
})
process.once("SIGTERM", () => {
    receivedSignal = "SIGTERM"
    stopChildren()
})

if (children.length) {
    const firstExit = await Promise.race(children.map(async (child) => ({child, code: await child.process.exited})))
    if (!stopping) {
        console.error(`[dev] ${firstExit.child.name} exited with code ${firstExit.code}; stopping remaining services`)
        stopChildren()
    }
    await Promise.all(children.map((child) => child.process.exited))
    process.exitCode = receivedSignal ? (receivedSignal === "SIGINT" ? 130 : 143) : firstExit.code || 1
}
