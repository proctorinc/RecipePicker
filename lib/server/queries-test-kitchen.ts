import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { vi } from "vitest";

import {
  householdBoards,
  householdMembers,
  householdPins,
  householdRecipeIngredients,
  householdRecipeInstructions,
  householdRecipes,
  householdRecipeSteps,
  households,
} from "@/lib/server/db";
import { createDatabase, type DatabaseHandle } from "@/src/db/client";
import { applyMigrations } from "@/src/db/migrations";

export const TEST_TIME = "2026-06-12T10:00:00.000Z";
export const TEST_CONTEXT = {
  householdId: "household_1",
  householdName: "Kitchen",
  householdTimeZone: "America/Los_Angeles",
  role: "owner",
  clerkUserId: "user_1",
};

let currentHandle: DatabaseHandle | null = null;

/** Use as the mocked `openDatabase`, so queries can only ever reach the test database. */
export async function openTestDatabase(): Promise<DatabaseHandle> {
  if (!currentHandle) throw new Error("Call createTestKitchen first.");
  return { ...currentHandle, sqlite: { ...currentHandle.sqlite, close: async () => undefined } };
}

/** Creates an empty SQLite file with the full schema and one kitchen. */
export async function createTestKitchen() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-queries-"));
  vi.stubEnv("NODE_ENV", "development");
  const handle = createDatabase(path.join(directory, "test.sqlite"));
  vi.unstubAllEnvs();
  await applyMigrations(handle);
  currentHandle = handle;
  const { db, sqlite } = handle;

  await db.insert(households).values({
    householdId: "household_1", name: "Kitchen", createdAt: TEST_TIME, updatedAt: TEST_TIME,
  });
  await db.insert(householdMembers).values({
    householdId: "household_1", clerkUserId: "user_1", role: "owner", joinedAt: TEST_TIME,
  });
  await db.insert(householdBoards).values({
    boardId: "board_1", householdId: "household_1", pinterestBoardId: "pinterest_board_1", name: "Dinner", rawJson: "{}", lastSyncedAt: TEST_TIME,
  });

  return {
    db,
    async remove() {
      currentHandle = null;
      await sqlite.close();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type TestKitchen = Awaited<ReturnType<typeof createTestKitchen>>;

export async function addRecipe(db: TestKitchen["db"], recipeId: string, {
  title = recipeId,
  description = null,
  siteName = null,
  updatedAt = TEST_TIME,
  removedAt = null,
  ingredients,
  steps = [],
}: {
  title?: string;
  description?: string | null;
  siteName?: string | null;
  updatedAt?: string;
  removedAt?: string | null;
  /** Leave out for a recipe that has not been parsed. */
  ingredients?: string[];
  steps?: string[];
} = {}) {
  await db.insert(householdPins).values({
    pinId: `pin_${recipeId}`,
    householdId: "household_1",
    pinterestPinId: `pinterest_${recipeId}`,
    boardId: "board_1",
    pinterestBoardId: "pinterest_board_1",
    title,
    description,
    rawJson: JSON.stringify({ images: { "564x": { url: `https://images.example.com/${recipeId}.jpg` } } }),
    updatedAt,
  });
  await db.insert(householdRecipes).values({
    recipeId, householdId: "household_1", pinId: `pin_${recipeId}`, title, removedAt, createdAt: updatedAt, updatedAt,
  });
  if (!ingredients) return;

  await addRecipeContent(db, recipeId, { siteName, ingredients, steps });
}

export async function addRecipeContent(db: TestKitchen["db"], recipeId: string, { siteName = null, ingredients, steps = [] }: {
  siteName?: string | null;
  ingredients: string[];
  steps?: string[];
}) {
  await db.insert(householdRecipeInstructions).values({
    recipeId, householdId: "household_1", siteName, rawRecipeJson: "{}", createdAt: TEST_TIME, updatedAt: TEST_TIME,
  });
  if (ingredients.length > 0) {
    await db.insert(householdRecipeIngredients).values(ingredients.map((text, position) => ({
      ingredientId: `${recipeId}_ingredient_${position}`,
      householdId: "household_1",
      recipeId,
      position,
      originalText: text,
      ingredientText: text,
      normalizationStatus: "auto_matched",
    })));
  }
  if (steps.length > 0) {
    await db.insert(householdRecipeSteps).values(steps.map((text, position) => ({
      stepId: `${recipeId}_step_${position}`, householdId: "household_1", recipeId, position, text, rawText: text,
    })));
  }
}
