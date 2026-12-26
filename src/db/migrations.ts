import fs from "node:fs";
import path from "node:path";

import { sql, type SQL } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";

import type { DatabaseHandle } from "./client";
import { detachRecipesFromPlaceholderPins } from "./recipe-origins";

type StatementRunner = { run: (query: SQL) => unknown };

const BASELINE_PATH = path.join("src", "db", "baseline.sql");
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

/**
 * Drizzle's SQLite migrators select only the greatest `created_at` value from
 * __drizzle_migrations. That makes a bad future journal timestamp skip every
 * later migration whose timestamp is lower, even if it has never been run.
 *
 * The migration content hash is the stable identity of a migration, so use it
 * to determine which files still need to run. Keep recording `created_at` for
 * compatibility with Drizzle tooling, but never use it to decide whether a
 * migration has been applied.
 */
export async function applyMigrations({ db, sqlite }: Pick<DatabaseHandle, "db" | "sqlite">) {
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });

  // Must be checked before the bookkeeping table is created. Any existing table
  // means this is a live database, which must never receive the baseline.
  const existingTables = await db.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1`,
  );

  if (existingTables.length === 0) {
    const statements = fs
      .readFileSync(BASELINE_PATH, "utf8")
      .split(STATEMENT_BREAKPOINT)
      .filter((statement) => statement.trim());

    await sqlite.transaction(async (tx) => {
      const runner = tx as unknown as StatementRunner;
      for (const statement of statements) await runner.run(sql.raw(statement));
      await createMigrationsTable(runner);
    });
  } else {
    await createMigrationsTable(db as unknown as StatementRunner);
  }

  const applied = await db.all<{ hash: string }>(sql`SELECT hash FROM __drizzle_migrations`);
  const appliedHashes = new Set(applied.map(({ hash }) => hash));

  for (const migration of migrations) {
    if (appliedHashes.has(migration.hash)) continue;

    await sqlite.migrate([
      // Foreign keys are already off for the whole migration, and pragmas can't change that inside it.
      ...migration.sql
        .filter((statement) => !/^\s*PRAGMA foreign_keys/i.test(statement))
        .map((statement) => ({ sql: statement, args: [] })),
      {
        sql: "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
        args: [migration.hash, migration.folderMillis],
      },
    ]);
  }

  await detachRecipesFromPlaceholderPins({ sqlite });
}

async function createMigrationsTable(runner: StatementRunner) {
  await runner.run(sql`
    CREATE TABLE IF NOT EXISTS __drizzle_migrations (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric
    )
  `);
}
