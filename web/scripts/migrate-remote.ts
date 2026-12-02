import {cp, mkdtemp, rm, writeFile} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join, resolve} from "node:path"
import {d1Connection} from "../server/utils/cloudflare"

const {accountId, databaseId, token} = d1Connection()
if (!accountId || !databaseId || !token) throw new Error("Configure VHS_cloudflare_account_id, VHS_d1_database_id and a D1 API token")
const directory = await mkdtemp(join(tmpdir(), "vhs-d1-"))
try {
    await cp(resolve("server/db/migrations/sqlite"), join(directory, "migrations"), {recursive: true})
    const path = join(directory, "wrangler.json")
    await writeFile(
        path,
        JSON.stringify({
            name: "vhsfamily",
            d1_databases: [
                {
                    binding: "DB",
                    database_name: "vhsfamily-db",
                    database_id: databaseId,
                    migrations_dir: "migrations",
                    migrations_table: "_hub_migrations"
                }
            ]
        })
    )
    const wrangler = Bun.spawn(["wrangler", "d1", "migrations", "apply", "DB", "--config", path, "--remote"], {
        env: {...process.env, CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token},
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit"
    })
    process.exitCode = await wrangler.exited
} finally {
    await rm(directory, {recursive: true, force: true})
}
