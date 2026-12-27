import { sql } from "drizzle-orm";

import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

import type { DatabaseHandle } from "./client";

const PIN_HISTORY_TABLES = [
  "household_recipe_sources",
  "household_recipe_extractions",
  "household_recipe_extraction_attempts",
] as const;

/**
 * Recipes added in the app used to be stored behind a placeholder Pinterest pin
 * and board. This moves their origin onto the recipe, links extraction history
 * to recipes, and deletes the placeholders. Safe to run repeatedly.
 */
export async function detachRecipesFromPlaceholderPins({ sqlite }: Pick<DatabaseHandle, "sqlite">) {
  await sqlite.transaction(async (tx) => {
    for (const table of PIN_HISTORY_TABLES) {
      await tx.run(sql`
        UPDATE ${sql.identifier(table)} SET recipe_id = (
          SELECT recipe_id FROM household_recipes WHERE household_recipes.pin_id = ${sql.identifier(table)}.pin_id
        ) WHERE recipe_id IS NULL AND pin_id IS NOT NULL
      `);
    }

    const recipes = await tx.all<{ recipeId: string; householdId: string; sourceUrl: string | null }>(sql`
      SELECT recipe.recipe_id AS "recipeId", recipe.household_id AS "householdId",
        coalesce(instructions.canonical_url, CASE WHEN pin.pinterest_pin_id LIKE 'personal:%' THEN pin.link END) AS "sourceUrl"
      FROM household_recipes AS recipe
      INNER JOIN household_pins AS pin ON pin.pin_id = recipe.pin_id
      LEFT JOIN household_recipe_instructions AS instructions ON instructions.recipe_id = recipe.recipe_id
      WHERE recipe.added_via IS NULL
        AND (pin.pinterest_pin_id LIKE 'personal:%' OR instructions.raw_recipe_json LIKE '%"createdInApp":true%')
      ORDER BY recipe.created_at, recipe.recipe_id
    `);
    for (const { recipeId, householdId, sourceUrl } of recipes) {
      const key = normalizeRecipeSourceUrl(sourceUrl);
      // The first recipe with a URL owns it. Older duplicates stay, without a key.
      await tx.run(sql`
        UPDATE household_recipes SET
          added_via = ${sourceUrl ? "url" : "manual"},
          source_url = ${sourceUrl},
          source_url_key = CASE WHEN EXISTS (
            SELECT 1 FROM household_recipes AS other
            WHERE other.household_id = ${householdId} AND other.source_url_key = ${key}
          ) THEN NULL ELSE ${key} END
        WHERE recipe_id = ${recipeId}
      `);
    }

    const placeholderPins = sql`SELECT pin_id FROM household_pins WHERE pinterest_pin_id LIKE 'personal:%'`;
    for (const table of ["household_recipes", ...PIN_HISTORY_TABLES]) {
      await tx.run(sql`UPDATE ${sql.identifier(table)} SET pin_id = NULL WHERE pin_id IN (${placeholderPins})`);
    }
    await tx.run(sql`DELETE FROM household_pins WHERE pinterest_pin_id LIKE 'personal:%'`);
    await tx.run(sql`
      DELETE FROM household_boards WHERE pinterest_board_id LIKE 'personal:%'
        AND NOT EXISTS (SELECT 1 FROM household_pins WHERE household_pins.board_id = household_boards.board_id)
    `);
  });
}
