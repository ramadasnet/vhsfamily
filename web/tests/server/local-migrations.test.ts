import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { migrateLocalDb } from "../../server/db/local";
import journal from "../../server/db/migrations/sqlite/meta/_journal.json";

test("local migration preserves a NuxtHub database and applies only pending migrations", () => {
  using sqlite = new Database(":memory:");
  sqlite.exec(
    "CREATE TABLE _hub_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)",
  );
  for (const { tag } of journal.entries.slice(0, 3)) {
    sqlite.exec(readFileSync(`server/db/migrations/sqlite/${tag}.sql`, "utf8"));
    sqlite.run("INSERT INTO _hub_migrations (name) VALUES (?)", [tag]);
  }
  const originalTable = sqlite
    .query("SELECT rootpage FROM sqlite_master WHERE name = 'users'")
    .get();
  expect(originalTable).not.toBeNull();
  migrateLocalDb(sqlite);
  migrateLocalDb(sqlite);
  expect(
    sqlite
      .query("SELECT rootpage FROM sqlite_master WHERE name = 'users'")
      .get(),
  ).toEqual(originalTable);
  expect(
    sqlite
      .query("SELECT 1 FROM sqlite_master WHERE name = 'billing_storage_runs'")
      .get(),
  ).not.toBeNull();
  expect(
    sqlite.query("SELECT COUNT(*) AS n FROM __drizzle_migrations").get(),
  ).toEqual({ n: journal.entries.length });
});
