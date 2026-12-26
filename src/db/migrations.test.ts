import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDatabase, type DatabaseHandle } from "@/src/db/client";
import { applyMigrations } from "@/src/db/migrations";

let directory: string;
let handle: DatabaseHandle;

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-migrations-"));
  handle = createDatabase(path.join(directory, "test.sqlite"));
});

afterEach(async () => {
  await handle.sqlite.close();
  fs.rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const insertHousehold = (id: string) =>
  sql`INSERT INTO households (household_id, name, created_at, updated_at) VALUES (${id}, 'Kitchen', 'now', 'now')`;

describe("applyMigrations", () => {
  it("builds an empty database and is a no-op the second time", async () => {
    await applyMigrations(handle);
    const first = await handle.db.all(sql`SELECT hash FROM __drizzle_migrations`);
    await applyMigrations(handle);
    expect(await handle.db.all(sql`SELECT hash FROM __drizzle_migrations`)).toEqual(first);
    expect(first.length).toBeGreaterThan(20);
    expect(await handle.db.query.households.findMany()).toEqual([]);
  });

  it("never applies the baseline to a database that already has tables", async () => {
    await handle.db.run(sql`CREATE TABLE unrelated (id text)`);
    await expect(applyMigrations(handle)).rejects.toThrow();
    expect(await handle.db.all(sql`SELECT name FROM sqlite_master WHERE name = 'households'`)).toEqual([]);
  });
});

describe("local transactions", () => {
  it("commits async work and rolls back all of it on failure", async () => {
    await applyMigrations(handle);
    await handle.sqlite.transaction(async (tx) => {
      await tx.run(insertHousehold("kept"));
      await Promise.resolve();
      await tx.run(insertHousehold("also-kept"));
    });
    await expect(handle.sqlite.transaction(async (tx) => {
      await tx.run(insertHousehold("lost"));
      await Promise.resolve();
      await tx.run(insertHousehold("also-lost"));
      throw new Error("stop");
    })).rejects.toThrow("stop");
    const rows = await handle.db.query.households.findMany();
    expect(rows.map((row) => row.householdId).sort()).toEqual(["also-kept", "kept"]);
  });

  it("queues overlapping transactions from separate connections", async () => {
    await applyMigrations(handle);
    const other = createDatabase(path.join(directory, "test.sqlite"));
    try {
      await Promise.all([handle, other].map(({ sqlite }, index) => sqlite.transaction(async (tx) => {
        await tx.run(insertHousehold(`first-${index}`));
        await new Promise((resolve) => setTimeout(resolve, 20));
        await tx.run(insertHousehold(`second-${index}`));
      })));
      expect(await handle.db.query.households.findMany()).toHaveLength(4);
    } finally {
      await other.sqlite.close();
    }
  });
});
