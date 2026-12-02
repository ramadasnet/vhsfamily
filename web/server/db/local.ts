import { Database, type SQLQueryBindings } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type {
  AsyncBatchRemoteCallback,
  AsyncRemoteCallback,
} from "drizzle-orm/sqlite-proxy";
import { mkdirSync } from "node:fs";
import journal from "./migrations/sqlite/meta/_journal.json";

const migrationConfig = {
  migrationsFolder: "server/db/migrations/sqlite",
  migrationsTable: "__drizzle_migrations",
};

export function migrateLocalDb(sqlite: Database) {
  sqlite
    .transaction(() => {
      if (
        !sqlite
          .query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_hub_migrations'",
          )
          .get()
      )
        return;
      sqlite.exec(
        "CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)",
      );
      if (sqlite.query("SELECT 1 FROM __drizzle_migrations LIMIT 1").get())
        return;

      const applied = new Set(
        sqlite
          .query<{ name: string }, []>("SELECT name FROM _hub_migrations")
          .all()
          .map(({ name }) => name.replace(/\.sql$/, "")),
      );
      const migrations = readMigrationFiles(migrationConfig);
      const insert = sqlite.prepare(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
      );
      let missing = false;
      for (const [index, entry] of journal.entries.entries()) {
        if (!applied.has(entry.tag)) {
          missing = true;
          continue;
        }
        if (missing) throw new Error("NuxtHub migration history has a gap");
        const migration = migrations[index]!;
        insert.run(migration.hash, migration.folderMillis);
      }
    })
    .immediate();
  migrate(drizzle(sqlite), migrationConfig);
}

export function createLocalDb() {
  mkdirSync(".data/db", { recursive: true });
  const sqlite = new Database(".data/db/sqlite.db");
  sqlite.exec("PRAGMA foreign_keys = ON");
  migrateLocalDb(sqlite);

  function execute(sql: string, params: unknown[], method: string) {
    const statement = sqlite.query(sql);
    const bindings = params as SQLQueryBindings[];
    if (method === "run") {
      statement.run(...bindings);
      return { rows: [] };
    }
    const rows = statement.values(...bindings);
    return { rows: method === "get" ? (rows[0] as unknown[]) : rows };
  }
  const query: AsyncRemoteCallback = async (...args) => execute(...args);
  const batch: AsyncBatchRemoteCallback = async (queries) =>
    sqlite.transaction(() =>
      queries.map(({ sql, params, method }) => execute(sql, params, method)),
    )();
  return { query, batch, close: () => sqlite.close() };
}
