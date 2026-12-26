import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openDatabase } from "@/lib/server/database";
import {
  householdRecipeIngredientMeasurements,
  householdRecipeIngredients,
  householdRecipeInstructions,
} from "@/lib/server/db";
import {
  applyPinterestSourceRemediation,
  planPinterestSourceRemediation,
} from "@/lib/server/pinterest-source-remediation";

vi.mock("@/src/env", async () => ({
  ...(await vi.importActual<typeof import("@/src/env")>("@/src/env")),
  resolveAppEnvironment: () => "development",
  loadAppEnvironment: () => "development",
}));

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

async function withTestDatabase(run: (sqlitePath: string) => Promise<void>) {
  vi.stubEnv("NODE_ENV", "development");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-pin-remediation-"));
  temporaryDirectories.push(directory);
  const sqlitePath = path.join(directory, "remediation.sqlite");
  const { db, sqlite } = await openDatabase(sqlitePath);
  try {
    const now = "2026-08-26T00:00:00.000Z";
    await db.run(sql`INSERT INTO households (household_id, name, created_at, updated_at) VALUES ('household-a', 'Kitchen', ${now}, ${now})`);
    for (const boardId of ["board-one", "board-two"]) {
      await db.run(sql`INSERT INTO household_boards (board_id, household_id, pinterest_board_id, raw_json, sync_enabled, last_synced_at) VALUES (${`household-a:${boardId}`}, 'household-a', ${boardId}, '{}', 1, ${now})`);
    }
  } finally {
    await sqlite.close();
  }
  await run(sqlitePath);
}

async function seedDuplicate(args: {
  sqlitePath: string;
  duplicateCreatedAt?: string;
  originalTitleOverridden?: boolean;
  duplicateTitleOverridden?: boolean;
  duplicateTag?: boolean;
}) {
  const {
    sqlitePath,
    duplicateCreatedAt = "2026-08-26T01:00:00.000Z",
    originalTitleOverridden = false,
    duplicateTitleOverridden = false,
    duplicateTag = false,
  } = args;
  const { db, sqlite } = await openDatabase(sqlitePath);
  try {
    const firstCreatedAt = "2026-08-26T00:00:00.000Z";
    await db.run(sql`
      INSERT INTO household_pins (pin_id, household_id, pinterest_pin_id, board_id, pinterest_board_id, link, raw_json, updated_at)
      VALUES ('household-a:pin-original', 'household-a', 'pin-original', 'household-a:board-one', 'board-one', 'https://Example.com/recipe/?utm_source=pinterest', '{}', ${firstCreatedAt}),
             ('household-a:pin-duplicate', 'household-a', 'pin-duplicate', 'household-a:board-two', 'board-two', 'https://example.com/recipe#pinterest', '{}', ${duplicateCreatedAt})
    `);
    await db.run(sql`
      INSERT INTO household_recipes (recipe_id, household_id, pin_id, title_overridden, created_at, updated_at)
      VALUES ('recipe-original', 'household-a', 'household-a:pin-original', ${originalTitleOverridden ? 1 : 0}, ${firstCreatedAt}, ${firstCreatedAt}),
             ('recipe-duplicate', 'household-a', 'household-a:pin-duplicate', ${duplicateTitleOverridden ? 1 : 0}, ${duplicateCreatedAt}, ${duplicateCreatedAt})
    `);
    if (duplicateTag) {
      await db.run(sql`INSERT INTO recipe_tags (tag_id, household_id, name, normalized_name, created_at, updated_at) VALUES ('tag-a', 'household-a', 'Dinner', 'dinner', ${firstCreatedAt}, ${firstCreatedAt})`);
      await db.run(sql`INSERT INTO recipe_tag_memberships (membership_id, household_id, recipe_id, tag_id, created_at, updated_at) VALUES ('duplicate-tag', 'household-a', 'recipe-duplicate', 'tag-a', ${duplicateCreatedAt}, ${duplicateCreatedAt})`);
    }
  } finally {
    await sqlite.close();
  }
}

async function seedSyncAndMeasurementRows(sqlitePath: string) {
  const { db, sqlite } = await openDatabase(sqlitePath);
  const now = "2026-08-26T02:00:00.000Z";
  try {
    await db.run(sql`INSERT INTO pinterest_sync_runs (sync_run_id, household_id, trigger, status, started_at) VALUES ('run-a', 'household-a', 'manual', 'error', ${now})`);
    await db.run(sql`INSERT INTO pinterest_sync_jobs (job_id, sync_run_id, household_id, trigger, status, selected_board_ids_json, created_at, updated_at) VALUES ('job-a', 'run-a', 'household-a', 'manual', 'error', '[]', ${now}, ${now})`);
    await db.run(sql`INSERT INTO pinterest_sync_job_seen_recipes (job_id, recipe_id, board_id, created_at) VALUES ('job-a', 'recipe-duplicate', 'board-two', ${now})`);
    await db.insert(householdRecipeInstructions).values({
      recipeId: "recipe-duplicate", householdId: "household-a", categoriesJson: "[]", keywordsJson: "[]",
      rawRecipeJson: "{}", createdAt: now, updatedAt: now,
    }).run();
    await db.insert(householdRecipeIngredients).values({
      ingredientId: "ingredient-a", householdId: "household-a", recipeId: "recipe-duplicate", position: 0,
      originalText: "1 cup rice", ingredientText: "rice", normalizationStatus: "needs_review",
    }).run();
    await db.insert(householdRecipeIngredientMeasurements).values({
      householdId: "household-a", recipeId: "recipe-duplicate", ingredientId: "ingredient-a", position: 1,
      amountText: "1", amountValue: 1, unit: "cup",
    }).run();
  } finally {
    await sqlite.close();
  }
}

describe("Pinterest source URL remediation", () => {
  it("reports then removes later source duplicates while retaining the original", async () => {
    await withTestDatabase(async (sqlitePath) => {
      await seedDuplicate({ sqlitePath, duplicateTag: true });
      const report = await planPinterestSourceRemediation(sqlitePath);
      expect(report.groups).toHaveLength(1);
      expect(report.groups[0]).toMatchObject({
        survivorRecipeId: "recipe-original",
        duplicateRecipeIds: ["recipe-duplicate"],
        normalizedSourceUrl: "https://example.com/recipe",
      });

      await applyPinterestSourceRemediation({ reviewedReport: report, sqlitePath });
      const { db, sqlite } = await openDatabase(sqlitePath);
      try {
        expect(await db.all(sql`SELECT recipe_id, pin_id FROM household_recipes WHERE household_id = 'household-a' ORDER BY recipe_id`)).toEqual([
          { recipe_id: "recipe-original", pin_id: "household-a:pin-original" },
        ]);
        expect(await db.all(sql`SELECT pin_id, pinterest_pin_id, source_url_key FROM household_pins WHERE household_id = 'household-a'`)).toEqual([
          { pin_id: "household-a:pin-original", pinterest_pin_id: "pin-original", source_url_key: "https://example.com/recipe" },
        ]);
        expect(await db.all(sql`SELECT * FROM recipe_tag_memberships`)).toEqual([]);
        expect(await db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
      } finally {
        await sqlite.close();
      }
      expect((await planPinterestSourceRemediation(sqlitePath)).groups).toEqual([]);
    });
  });

  it("removes duplicates that have sync bookkeeping and measurements", async () => {
    await withTestDatabase(async (sqlitePath) => {
      await seedDuplicate({ sqlitePath });
      await seedSyncAndMeasurementRows(sqlitePath);
      const report = await planPinterestSourceRemediation(sqlitePath);
      expect(report.groups[0]?.dependentRowCounts).toMatchObject({
        pinterest_sync_job_seen_recipes: 1,
        household_recipe_ingredient_measurements: 1,
      });
      await applyPinterestSourceRemediation({ reviewedReport: report, sqlitePath });
      const { db, sqlite } = await openDatabase(sqlitePath);
      try {
        expect(await db.all(sql`SELECT recipe_id FROM household_recipes`)).toEqual([{ recipe_id: "recipe-original" }]);
        expect(await db.all(sql`PRAGMA foreign_key_check`)).toEqual([]);
      } finally {
        await sqlite.close();
      }
    });
  });

  it("chooses a deterministic survivor when tied recipes have no user-managed data", async () => {
    await withTestDatabase(async (sqlitePath) => {
      await seedDuplicate({ sqlitePath, duplicateCreatedAt: "2026-08-26T00:00:00.000Z" });
      const report = await planPinterestSourceRemediation(sqlitePath);
      expect(report.blockingGroups).toHaveLength(0);
      expect(report.groups[0]).toMatchObject({
        survivorRecipeId: "recipe-duplicate",
        selectionReason: "no_user_managed_data",
      });
      const result = await applyPinterestSourceRemediation({ reviewedReport: report, sqlitePath });
      expect(result).toMatchObject({ appliedGroups: 1, skippedBlockedGroups: 0 });
      const { db, sqlite } = await openDatabase(sqlitePath);
      try {
        expect(await db.get(sql`SELECT count(*) AS count FROM household_recipes WHERE household_id = 'household-a'`)).toEqual({ count: 1 });
        expect(await db.all(sql`SELECT source_url_key FROM household_pins WHERE household_id = 'household-a' ORDER BY pin_id`)).toEqual([
          { source_url_key: "https://example.com/recipe" },
        ]);
      } finally {
        await sqlite.close();
      }
    });
  });

  it("preserves the sole recipe with user-managed data in a timestamp tie", async () => {
    await withTestDatabase(async (sqlitePath) => {
      await seedDuplicate({
        sqlitePath,
        duplicateCreatedAt: "2026-08-26T00:00:00.000Z",
        originalTitleOverridden: true,
      });
      const report = await planPinterestSourceRemediation(sqlitePath);
      expect(report.groups[0]).toMatchObject({
        survivorRecipeId: "recipe-original",
        selectionReason: "unique_user_managed_data",
        blockedReason: null,
      });
    });
  });

  it("leaves a timestamp tie blocked when multiple recipes have user-managed data", async () => {
    await withTestDatabase(async (sqlitePath) => {
      await seedDuplicate({
        sqlitePath,
        duplicateCreatedAt: "2026-08-26T00:00:00.000Z",
        originalTitleOverridden: true,
        duplicateTitleOverridden: true,
      });
      const report = await planPinterestSourceRemediation(sqlitePath);
      expect(report.groups[0]).toMatchObject({
        selectionReason: "multiple_recipes_have_user_managed_data",
        blockedReason: expect.stringContaining("user-managed data"),
      });
    });
  });
});
