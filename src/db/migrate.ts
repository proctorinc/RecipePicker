import process from "node:process";

import { sql } from "drizzle-orm";

import { logInfo, maybeWithSqliteTarget, runScriptWithLogging } from "@/lib/server/logger";
import type { DatabaseClient } from "./client.js";
import { createDatabase } from "./client.js";
import { applyMigrations } from "./migrations.js";
import { householdRecipeIngredientMeasurements, householdRecipeIngredients } from "./schema.js";

async function backfillIngredientMeasurements(db: DatabaseClient) {
  const legacyIngredients = await db
    .select({
      ingredientId: householdRecipeIngredients.ingredientId,
      householdId: householdRecipeIngredients.householdId,
      recipeId: householdRecipeIngredients.recipeId,
      amountText: householdRecipeIngredients.amountText,
      amountValue: householdRecipeIngredients.amountValue,
      amountMaxValue: householdRecipeIngredients.amountMaxValue,
      unit: householdRecipeIngredients.unit,
    })
    .from(householdRecipeIngredients)
    .where(sql`
      coalesce(${householdRecipeIngredients.amountText}, '') <> ''
      AND coalesce(${householdRecipeIngredients.unit}, '') <> ''
      AND ${householdRecipeIngredients.ingredientId} NOT IN (
        SELECT ingredient_id FROM household_recipe_ingredient_measurements
      )
    `);

  for (const { amountText, unit, ...ingredient } of legacyIngredients) {
    if (!amountText || !unit) continue;
    await db
      .insert(householdRecipeIngredientMeasurements)
      .values({ ...ingredient, amountText, unit, position: 1 })
      .onConflictDoNothing()
      .run();
  }
}

async function main() {
  const { db, driver, sqlite, targetLabel } = createDatabase();

  try {
    logInfo("db.manual_migration.started", {
      result: {
        driver,
      },
      ...maybeWithSqliteTarget(targetLabel),
    });
    await applyMigrations({ db, sqlite });
    await backfillIngredientMeasurements(db);

    logInfo("db.manual_migration.completed", {
      result: {
        driver,
        status: "success",
      },
      ...maybeWithSqliteTarget(targetLabel),
    });
    process.stdout.write(`Applied Drizzle migrations to ${targetLabel}\n`);
  } finally {
    await sqlite.close();
  }
}

runScriptWithLogging({
  scriptName: "script.db_migrate",
  fn: main,
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
