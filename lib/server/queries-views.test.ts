import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  householdCanonicalIngredients,
  householdIngredientAliases,
  householdRecipeParseJobItems,
  householdRecipeParseJobs,
  householdRecipeVersions,
  pinterestSyncJobs,
  pinterestSyncRuns,
  recipeTagMemberships,
  recipeTags,
} from "@/lib/server/db";
import {
  getActivePinterestSyncRunProgress,
  getDashboardSummary,
  getIngredientCatalog,
  getLatestPublicRecipeVersion,
  getPinterestSyncHistory,
  getPinterestSyncRunDetail,
  getPinterestSyncRunProgress,
  getPublicRecipeDetail,
  getRecipeDetail,
  getRecipeOpsList,
  getRecipeParseJobDetail,
  getRecipeParseJobSummaries,
  getRecipeTagCollections,
  searchCanonicalIngredients,
} from "@/lib/server/queries";
import {
  addRecipe,
  addRecipeContent,
  createTestKitchen,
  openTestDatabase,
  TEST_CONTEXT,
  TEST_TIME,
  type TestKitchen,
} from "@/lib/server/queries-test-kitchen";

vi.mock("@/lib/server/auth", () => ({
  listHouseholdMembers: vi.fn().mockResolvedValue([]),
  requireHouseholdContext: vi.fn(async () => TEST_CONTEXT),
}));
vi.mock("@/lib/server/database", () => ({ openDatabase: () => openTestDatabase() }));
vi.mock("@/lib/server/clerk-users", () => ({
  getClerkUsersByIds: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { displayName: `Cook ${id}` }]))),
}));

let kitchen: TestKitchen;

beforeEach(async () => {
  kitchen = await createTestKitchen();
});

afterEach(async () => await kitchen.remove());

async function addVersion(recipeId: string, versionNumber: number, content: { title: string; ingredients: string[]; steps?: string[] }) {
  await kitchen.db.insert(householdRecipeVersions).values({
    householdId: "household_1",
    recipeId,
    versionNumber,
    ingredientsJson: JSON.stringify(content.ingredients),
    stepsJson: "[]",
    snapshotJson: JSON.stringify({
      title: content.title,
      ingredients: content.ingredients.map((originalText, index) => ({ id: `${recipeId}_ingredient_${index}`, originalText, normalizationStatus: "needs_review" })),
      steps: (content.steps ?? []).map((text, index) => ({ id: `step_${index}`, text })),
    }),
    createdAt: TEST_TIME,
  });
}

describe("recipe versions", () => {
  it("shows an unsaved version 1 without writing it", async () => {
    await addRecipe(kitchen.db, "soup", { ingredients: ["1 onion"], steps: ["Simmer"] });

    const detail = await getRecipeDetail("soup");

    expect(detail).toMatchObject({ primaryVersionNumber: 1, ingredients: [{ originalText: "1 onion" }], pin: { pinterestPinId: "pinterest_soup" } });
    expect(detail?.versions).toHaveLength(1);
    expect(await kitchen.db.$count(householdRecipeVersions)).toBe(0);
  });

  it("uses the parsed recipe in place of an empty version 1 saved before parsing", async () => {
    await addRecipe(kitchen.db, "soup");
    await addVersion("soup", 1, { title: "soup", ingredients: [] });
    await addRecipeContent(kitchen.db, "soup", { ingredients: ["1 onion"], steps: ["Simmer"] });

    expect(await getRecipeDetail("soup")).toMatchObject({ ingredients: [{ originalText: "1 onion" }], steps: [{ text: "Simmer" }] });
    expect(await getPublicRecipeDetail("soup")).toMatchObject({ ingredients: [{ originalText: "1 onion" }], steps: [{ text: "Simmer" }] });
  });

  it("leaves an empty version 1 empty once a later version exists", async () => {
    await addRecipe(kitchen.db, "soup", { ingredients: ["2 onions"], steps: ["Simmer"] });
    await addVersion("soup", 1, { title: "soup", ingredients: [] });
    await addVersion("soup", 2, { title: "soup", ingredients: ["2 onions"] });

    const detail = await getRecipeDetail("soup");
    expect(detail?.versions.find((version) => version.versionNumber === 1)).toMatchObject({ ingredients: [] });
    expect(await getPublicRecipeDetail("soup", 1)).toMatchObject({ ingredients: [], steps: [] });
    expect(await getPublicRecipeDetail("soup", 2)).toMatchObject({ ingredients: [{ originalText: "2 onions" }] });
  });

  it("serves the requested public version without review state", async () => {
    await addRecipe(kitchen.db, "soup", { ingredients: ["2 onions"] });
    await addVersion("soup", 1, { title: "First", ingredients: ["1 onion"] });
    await addVersion("soup", 2, { title: "Second", ingredients: ["2 onions"] });

    expect(await getPublicRecipeDetail("soup", 1)).toMatchObject({
      title: "First", versionNumber: 1, latestVersionNumber: 2, ingredients: [{ originalText: "1 onion", normalizationStatus: "auto_matched" }],
    });
    expect(await getPublicRecipeDetail("soup", 3)).toBeNull();
    expect(await getLatestPublicRecipeVersion("soup")).toBe(2);
  });

  it("never makes a removed recipe public", async () => {
    await addRecipe(kitchen.db, "gone", { ingredients: ["1 onion"], removedAt: TEST_TIME });
    await addVersion("gone", 1, { title: "Gone", ingredients: ["1 onion"] });

    expect(await getPublicRecipeDetail("gone")).toBeNull();
    expect(await getLatestPublicRecipeVersion("gone")).toBeNull();
  });
});

describe("ingredient search", () => {
  beforeEach(async () => {
    await kitchen.db.insert(householdCanonicalIngredients).values([
      { canonicalIngredientId: "onion", displayName: "Onion", normalizedKey: "onion", ingredientKind: "family" },
      { canonicalIngredientId: "green", displayName: "Green Onion", normalizedKey: "green onion", ingredientKind: "leaf", parentCanonicalIngredientId: "onion" },
      { canonicalIngredientId: "salt", displayName: "Salt", normalizedKey: "salt", ingredientKind: "leaf" },
    ].map((row) => ({ ...row, householdId: "household_1", createdAt: TEST_TIME, updatedAt: TEST_TIME })));
    await kitchen.db.insert(householdIngredientAliases).values({
      householdId: "household_1", aliasText: "scallion", normalizedAlias: "scallion", canonicalIngredientId: "green", aliasType: "synonym", createdAt: TEST_TIME, updatedAt: TEST_TIME,
    });
  });

  it("finds ingredients by name or alias and can return families only", async () => {
    const names = async (...args: Parameters<typeof searchCanonicalIngredients>) =>
      (await searchCanonicalIngredients(...args)).map((item) => item.displayName);

    expect(await names("onion")).toEqual(["Green Onion", "Onion"]);
    expect(await names("SCALL")).toEqual(["Green Onion"]);
    expect(await names("onion", { kind: "family" })).toEqual(["Onion"]);
    expect(await searchCanonicalIngredients("scallion")).toMatchObject([{ parentDisplayName: "Onion" }]);
  });

  it("searches the catalog by alias", async () => {
    const catalog = await getIngredientCatalog(1, 50, "scallion");
    expect(catalog.items).toMatchObject([{ displayName: "Green Onion" }]);
  });
});

describe("Pinterest sync status", () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  async function addSync({ startedAt, heartbeatAt, jobStatus = "running" }: { startedAt: string; heartbeatAt: string; jobStatus?: string }) {
    await kitchen.db.insert(pinterestSyncRuns).values({
      syncRunId: "run_1", householdId: "household_1", trigger: "manual", status: "running", startedAt,
    });
    await kitchen.db.insert(pinterestSyncJobs).values({
      householdId: "household_1", syncRunId: "run_1", trigger: "manual", status: jobStatus, selectedBoardIdsJson: "[]", lastHeartbeatAt: heartbeatAt, createdAt: startedAt, updatedAt: heartbeatAt,
    });
  }

  it("keeps a long sync active while it sends heartbeats", async () => {
    await addSync({ startedAt: minutesAgo(45), heartbeatAt: minutesAgo(1) });

    expect(await getActivePinterestSyncRunProgress()).toMatchObject({ syncRunId: "run_1", status: "running" });
    expect((await getPinterestSyncRunDetail("run_1"))?.job).toMatchObject({ status: "running" });
  });

  it("reports a silent sync as failed everywhere without writing", async () => {
    await addSync({ startedAt: minutesAgo(45), heartbeatAt: minutesAgo(11) });

    expect(await getActivePinterestSyncRunProgress()).toBeUndefined();
    expect(await getPinterestSyncRunProgress("run_1")).toMatchObject({ status: "error" });
    expect(await getPinterestSyncHistory()).toMatchObject([{ status: "error" }]);
    expect(await getPinterestSyncRunDetail("run_1")).toMatchObject({ run: { status: "error" }, job: { status: "error" } });
    expect(await kitchen.db.query.pinterestSyncRuns.findFirst()).toMatchObject({ status: "running" });
  });
});

describe("overview lists", () => {
  it("counts each collection's visible recipes and previews the newest five", async () => {
    await kitchen.db.insert(recipeTags).values({
      tagId: "tag_1", householdId: "household_1", name: "Quick", normalizedName: "quick", createdAt: TEST_TIME, updatedAt: TEST_TIME,
    });
    for (let index = 1; index <= 7; index += 1) {
      await addRecipe(kitchen.db, `r${index}`, { updatedAt: `2026-06-0${index}T00:00:00.000Z`, removedAt: index === 7 ? TEST_TIME : null });
      await kitchen.db.insert(recipeTagMemberships).values({
        householdId: "household_1", recipeId: `r${index}`, tagId: "tag_1", createdAt: TEST_TIME, updatedAt: TEST_TIME,
      });
    }

    const collection = (await getRecipeTagCollections()).find((tag) => tag.tagId === "tag_1");

    expect(collection?.recipeCount).toBe(6);
    expect(collection?.previewRecipes.map((recipe) => recipe.recipeId)).toEqual(["r6", "r5", "r4", "r3", "r2"]);
  });

  it("summarizes recipes and parse jobs", async () => {
    await addRecipe(kitchen.db, "ready", { ingredients: ["1 onion"] });
    await addRecipe(kitchen.db, "pending");
    await kitchen.db.insert(householdRecipeParseJobs).values({
      jobId: "job_1", householdId: "household_1", status: "cancelled", requestedByClerkUserId: "user_2", mode: "selected", recipeIdsJson: "[]", totalRecipes: 2, workerToken: "secret", createdAt: TEST_TIME, updatedAt: TEST_TIME,
    });
    await kitchen.db.insert(householdRecipeParseJobItems).values([["pending", "cancelled"], ["ready", "extracted"]].map(([recipeId, status], position) => ({
      jobId: "job_1", householdId: "household_1", recipeId, position, status, createdAt: TEST_TIME, updatedAt: TEST_TIME,
    })));

    expect(await getDashboardSummary()).toEqual({ pendingRecipes: 1, failedRecipes: 0, reviewNeeded: 0, pendingIngredients: 0 });
    expect((await getRecipeOpsList()).map((recipe) => [recipe.recipeId, recipe.status]).sort()).toEqual([["pending", "not_extracted"], ["ready", "recipe_ready"]]);
    expect(await getRecipeParseJobSummaries()).toMatchObject([{ cancelledRecipes: 1, requestedByLabel: "Cook user_2" }]);
    expect(await getRecipeParseJobDetail("job_1")).toMatchObject({
      cancelledRecipes: 1,
      items: [{ recipeId: "pending", title: "pending", status: "cancelled" }, { recipeId: "ready", status: "extracted" }],
    });
  });
});
