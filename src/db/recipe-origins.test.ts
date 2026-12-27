import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDatabase, type DatabaseHandle } from "@/src/db/client";
import { applyMigrations } from "@/src/db/migrations";

const LAST_MIGRATION_WITH_PLACEHOLDERS = 26;
let directory: string;
let handle: DatabaseHandle;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-origins-"));
});

afterEach(async () => {
  await handle.sqlite.close();
  fs.rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function openAs(driver: "sqlite" | "turso") {
  const file = path.join(directory, "test.sqlite");
  vi.stubEnv("NODE_ENV", driver === "sqlite" ? "development" : "production");
  vi.stubEnv("TURSO_DATABASE_URL", `file:${file}`);
  vi.stubEnv("TURSO_AUTH_TOKEN", "unused");
  handle = createDatabase(driver === "sqlite" ? file : undefined);
  expect(handle.driver).toBe(driver);
}

/** A database as it was before recipes could exist without a pin. */
async function seedOldDatabase() {
  const baseline = fs.readFileSync("src/db/baseline.sql", "utf8").split("--> statement-breakpoint").filter((text) => text.trim());
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" }).slice(0, LAST_MIGRATION_WITH_PLACEHOLDERS + 1);
  const plain = (text: string) => ({ sql: text, args: [] });
  await handle.sqlite.migrate([
    ...baseline.map(plain),
    plain("CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)"),
  ]);
  for (const migration of migrations) {
    await handle.sqlite.migrate([
      ...migration.sql.filter((text) => !text.includes("PRAGMA")).map(plain),
      { sql: "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", args: [migration.hash, migration.folderMillis] },
    ]);
  }

  const run = (text: string) => handle.db.run(sql.raw(text));
  await run("INSERT INTO households (household_id, name, created_at, updated_at) VALUES ('home', 'Kitchen', 'now', 'now')");
  for (const board of ["personal:home", "b1"]) {
    await run(`INSERT INTO household_boards (board_id, household_id, pinterest_board_id, name, raw_json, sync_enabled, last_synced_at) VALUES ('${board}', 'home', '${board}', 'Board', '{}', 1, 'now')`);
  }
  const recipes = [
    { id: "pinned", pin: "real", board: "b1", link: "https://example.com/pinned" },
    { id: "own-1", pin: "personal:own-1", board: "personal:home", link: "https://example.com/soup?utm_source=x" },
    { id: "own-2", pin: "personal:own-2", board: "personal:home", link: "https://example.com/soup" },
    { id: "own-3", pin: "personal:publishing:1:own-3", board: "personal:home", link: null },
  ];
  for (const { id, pin, board, link } of recipes) {
    await run(`INSERT INTO household_pins (pin_id, household_id, pinterest_pin_id, board_id, pinterest_board_id, title, link, raw_json, updated_at) VALUES ('pin-${id}', 'home', '${pin}', '${board}', '${board}', 'Title', ${link ? `'${link}'` : "NULL"}, '{}', 'now')`);
    await run(`INSERT INTO household_recipes (recipe_id, household_id, pin_id, title, created_at, updated_at) VALUES ('${id}', 'home', 'pin-${id}', 'Title', 'now', 'now')`);
    await run(`INSERT INTO household_recipe_sources (source_id, household_id, pin_id, original_url, fetch_status, fetched_at) VALUES ('source-${id}', 'home', 'pin-${id}', 'x', 'fetched', 'now')`);
    await run(`INSERT INTO household_recipe_instructions (recipe_id, household_id, source_id, raw_recipe_json, created_at, updated_at) VALUES ('${id}', 'home', 'source-${id}', '{}', 'now', 'now')`);
    await run(`INSERT INTO household_recipe_events (event_id, household_id, recipe_id, date, created_at, updated_at) VALUES ('event-${id}', 'home', '${id}', '2026-01-01', 'now', 'now')`);
  }
}

describe.each(["sqlite", "turso"] as const)("detaching recipes from placeholder pins on %s", (driver) => {
  it("keeps every recipe and its history, and drops only the placeholders", async () => {
    openAs(driver);
    await seedOldDatabase();
    await applyMigrations(handle);
    await applyMigrations(handle);

    const recipes = await handle.db.all(sql`
      SELECT recipe_id AS id, pin_id AS pin, added_via AS via, source_url_key AS key FROM household_recipes ORDER BY recipe_id
    `);
    expect(recipes).toEqual([
      { id: "own-1", pin: null, via: "url", key: "https://example.com/soup" },
      { id: "own-2", pin: null, via: "url", key: null },
      { id: "own-3", pin: null, via: "manual", key: null },
      { id: "pinned", pin: "pin-pinned", via: null, key: null },
    ]);
    expect(await handle.db.all(sql`SELECT recipe_id AS recipe, pin_id AS pin FROM household_recipe_sources ORDER BY recipe_id`)).toEqual([
      { recipe: "own-1", pin: null }, { recipe: "own-2", pin: null }, { recipe: "own-3", pin: null }, { recipe: "pinned", pin: "pin-pinned" },
    ]);
    expect(await handle.db.all(sql`SELECT count(*) AS total FROM household_recipe_events`)).toEqual([{ total: 4 }]);
    expect(await handle.db.all(sql`SELECT pin_id AS id FROM household_pins`)).toEqual([{ id: "pin-pinned" }]);
    expect(await handle.db.all(sql`SELECT board_id AS id FROM household_boards`)).toEqual([{ id: "b1" }]);
    expect(await handle.db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
    expect(await handle.db.all(sql`PRAGMA foreign_keys`)).toEqual([{ foreign_keys: 1 }]);
  });
});
