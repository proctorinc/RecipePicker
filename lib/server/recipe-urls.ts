import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { openDatabase } from "@/lib/server/database";
import { householdPins, householdRecipes } from "@/lib/server/db";
import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

type Db = Pick<Awaited<ReturnType<typeof openDatabase>>["db"], "select" | "update">;
export type RecipeUrlOwner = { recipeId: string; removedAt: string | null };

/** Finds recipes that already came from these pages, whether they were added by link or by Pinterest. */
export async function findRecipesByUrlKey(db: Db, householdId: string, urlKeys: string[]) {
  const owners = new Map<string, RecipeUrlOwner>();
  if (urlKeys.length === 0) return owners;

  const owner = { recipeId: householdRecipes.recipeId, removedAt: householdRecipes.removedAt };
  const [added, pinned, unkeyed] = await Promise.all([
    db.select({ ...owner, key: householdRecipes.sourceUrlKey }).from(householdRecipes)
      .where(and(eq(householdRecipes.householdId, householdId), inArray(householdRecipes.sourceUrlKey, urlKeys))),
    db.select({ ...owner, key: householdPins.sourceUrlKey }).from(householdRecipes)
      .innerJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
      .where(and(eq(householdRecipes.householdId, householdId), inArray(householdPins.sourceUrlKey, urlKeys))),
    // Pins synced before keys existed.
    db.select({ ...owner, link: householdPins.link }).from(householdRecipes)
      .innerJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
      .where(and(
        eq(householdRecipes.householdId, householdId),
        isNull(householdPins.sourceUrlKey),
        isNotNull(householdPins.link),
      )),
  ]);

  const wanted = new Set(urlKeys);
  const matches = [...added, ...pinned, ...unkeyed.map((row) => ({ ...row, key: normalizeRecipeSourceUrl(row.link) }))];
  for (const { key, recipeId, removedAt } of matches) {
    if (!key || !wanted.has(key)) continue;
    const current = owners.get(key);
    // A recipe still in the library wins over a removed one.
    if (!current || (current.removedAt !== null && removedAt === null)) owners.set(key, { recipeId, removedAt });
  }
  return owners;
}

/** Lets a new recipe take over the link of one that was removed. */
export async function releaseRemovedRecipeUrls(db: Db, householdId: string, urlKeys: string[]) {
  await db.update(householdRecipes).set({ sourceUrlKey: null }).where(and(
    eq(householdRecipes.householdId, householdId),
    inArray(householdRecipes.sourceUrlKey, urlKeys),
    isNotNull(householdRecipes.removedAt),
  )).run();
}
