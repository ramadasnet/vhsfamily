import {Database, type SQLQueryBindings} from "bun:sqlite"
import {drizzle} from "drizzle-orm/bun-sqlite"
import {migrate} from "drizzle-orm/bun-sqlite/migrator"
import type {AsyncBatchRemoteCallback, AsyncRemoteCallback} from "drizzle-orm/sqlite-proxy"
import {mkdirSync} from "node:fs"

export function createLocalDb() {
    mkdirSync(".data/db", {recursive: true})
    const sqlite = new Database(".data/db/sqlite.db")
    sqlite.exec("PRAGMA foreign_keys = ON")
    migrate(drizzle(sqlite), {migrationsFolder: "server/db/migrations/sqlite"})

    function execute(sql: string, params: unknown[], method: string) {
        const statement = sqlite.query(sql)
        const bindings = params as SQLQueryBindings[]
        if (method === "run") {
            statement.run(...bindings)
            return {rows: []}
        }
        const rows = statement.values(...bindings)
        return {rows: method === "get" ? (rows[0] as unknown[]) : rows}
    }
    const query: AsyncRemoteCallback = async (...args) => execute(...args)
    const batch: AsyncBatchRemoteCallback = async (queries) => sqlite.transaction(() => queries.map(({sql, params, method}) => execute(sql, params, method)))()
    return {query, batch, close: () => sqlite.close()}
}
