import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { context, mockDeleteUploadedImage } = vi.hoisted(() => ({
  context: { householdId: "home", householdName: "Home", householdTimeZone: "Pacific/Kiritimati", role: "owner" as "owner" | "member", clerkUserId: "cook" },
  mockDeleteUploadedImage: vi.fn(),
}));

vi.mock("@/src/env", () => ({
  resolveAppEnvironment: () => "development",
  loadAppEnvironment: () => "development",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({
  joinHouseholdWithInvite: vi.fn(),
  requireHouseholdContext: async () => context,
  requireHouseholdRole: async () => context,
}));
vi.mock("@/lib/server/access", () => ({
  requireOwnerOrAdminSettingsAccess: async () => ({ household: context }),
}));
vi.mock("@/lib/server/media", async () => ({
  ...await vi.importActual<typeof import("@/lib/server/media")>("@/lib/server/media"),
  deleteUploadedImage: mockDeleteUploadedImage,
}));
vi.mock("@/lib/server/queries", () => ({ getRecipeHouseholdPinId: vi.fn() }));
vi.mock("@/lib/server/extract", () => ({ extractRecipes: vi.fn() }));
vi.mock("@/lib/server/custom-recipe", () => ({ createCustomRecipe: vi.fn(), publishPersonalRecipe: vi.fn() }));
vi.mock("@/lib/server/recipe-parse-jobs", () => ({}));
vi.mock("@/lib/server/pinterest", () => ({}));
vi.mock("@/src/inngest/events", () => ({}));

import {
  createRecipeEventsAction,
  createRecipeReviewAction,
  deleteRecipeEventAction,
  detectKitchenTimeZoneAction,
  mergeCanonicalIngredientsAction,
  removeUnusedProvisionalIngredientsAction,
  reorderShoppingCartItemsAction,
  reviewIngredientAction,
  saveRecipeContentAction,
  saveRecipeMetadataAction,
  saveRecipeTagsAction,
  setShoppingCartItemCheckedAction,
  toggleSaveForLaterAction,
  updateRecipeReviewAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { openDatabase } from "@/lib/server/database";
import {
  householdBoards,
  householdCanonicalIngredients,
  householdPins,
  householdRecipeEvents,
  householdRecipeIngredientAlternatives,
  householdRecipeIngredientMeasurements,
  householdRecipeIngredients,
  householdRecipeInstructions,
  householdRecipeReviews,
  householdRecipeSteps,
  householdRecipes,
  householdRecipeVersions,
  households,
  householdShoppingCarts,
} from "@/lib/server/db";
import { getTodayDayString } from "@/lib/utils";

const now = "2026-06-01T00:00:00.000Z";
const idle: ActionState = { status: "idle", message: "" };
type Db = Awaited<ReturnType<typeof openDatabase>>["db"];
let directory: string;

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function withDb<T>(run: (db: Db) => Promise<T>) {
  const { db, sqlite } = await openDatabase();
  try {
    return await run(db);
  } finally {
    await sqlite.close();
  }
}

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-actions-"));
  vi.stubEnv("SQLITE_PATH", path.join(directory, "test.sqlite"));
  vi.stubEnv("LOG_LEVEL", "error");
  vi.stubEnv("DB_AUTO_MIGRATE", "true");
  context.role = "owner";
  context.clerkUserId = "cook";
  await withDb(async (db) => {
    await db.insert(households).values({ householdId: "home", name: "Home", createdAt: now, updatedAt: now }).run();
    await db.insert(householdBoards).values({ boardId: "board", householdId: "home", pinterestBoardId: "board-remote", name: "Board", rawJson: "{}", lastSyncedAt: now }).run();
    await db.insert(householdPins).values({ pinId: "pin", householdId: "home", pinterestPinId: "pin-remote", boardId: "board", pinterestBoardId: "board-remote", title: "Omelette", rawJson: "{}", createdAt: now, updatedAt: now }).run();
    await db.insert(householdRecipes).values({ recipeId: "recipe", householdId: "home", pinId: "pin", title: "Omelette", createdAt: now, updatedAt: now }).run();
    await db.insert(householdRecipeInstructions).values({ recipeId: "recipe", householdId: "home", rawRecipeJson: "{}", createdAt: now, updatedAt: now }).run();
    await db.insert(householdCanonicalIngredients).values(["egg", "eggs", "butter", "unused"].map((id) => ({ canonicalIngredientId: id, householdId: "home", displayName: id, normalizedKey: id, catalogStatus: id === "unused" ? "provisional" : "confirmed", createdAt: now, updatedAt: now }))).run();
    await db.insert(householdRecipeIngredients).values([
      { ingredientId: "i-egg", householdId: "home", recipeId: "recipe", position: 0, originalText: "2 eggs", amountText: "2", ingredientText: "eggs", canonicalIngredientId: "eggs", normalizationStatus: "confirmed" },
      { ingredientId: "i-butter", householdId: "home", recipeId: "recipe", position: 1, originalText: "1 tablespoon butter", ingredientText: "butter", canonicalIngredientId: "butter", normalizationStatus: "needs_review" },
    ]).run();
    await db.insert(householdRecipeIngredientMeasurements).values({ householdId: "home", recipeId: "recipe", ingredientId: "i-butter", position: 1, amountText: "1", amountValue: 1, unit: "tablespoon" }).run();
    await db.insert(householdRecipeIngredientAlternatives).values({ householdId: "home", recipeId: "recipe", ingredientId: "i-butter", position: 0, ingredientText: "eggs", canonicalIngredientId: "eggs", normalizationStatus: "confirmed" }).run();
    await db.insert(householdRecipeSteps).values({ stepId: "s-1", householdId: "home", recipeId: "recipe", position: 0, rawText: "Whisk.", text: "Whisk." }).run();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

const ingredientsJson = JSON.stringify([
  { id: "i-egg", originalText: "2 eggs", ingredientText: "eggs", notes: null, measurements: [] },
  { id: "i-butter", originalText: "1 tablespoon butter", ingredientText: "butter", notes: null, measurements: [{ amountText: "1", unit: "tablespoon" }] },
]);
const stepsJson = JSON.stringify([{ id: "s-1", section: null, text: "Whisk." }]);

function getContent() {
  return withDb(async (db) => ({
    ingredients: await db.query.householdRecipeIngredients.findMany({ orderBy: (table, { asc }) => [asc(table.position)], with: { measurements: true } }),
    steps: await db.query.householdRecipeSteps.findMany({ orderBy: (table, { asc }) => [asc(table.position)] }),
    versions: await db.query.householdRecipeVersions.findMany({ orderBy: (table, { asc }) => [asc(table.versionNumber)] }),
    recipe: (await db.query.householdRecipes.findFirst())!,
  }));
}

describe("saveRecipeMetadataAction", () => {
  const base = { recipeId: "recipe", title: "New title", description: "New words", versionMode: "update" };

  it.each([
    ["broken JSON", { ingredientsJson: "[{", stepsJson }],
    ["an invalid item", { ingredientsJson: JSON.stringify([{ id: 4 }]), stepsJson }],
    ["a missing list", { ingredientsJson }],
  ])("saves nothing when it receives %s", async (_name, content) => {
    const result = await saveRecipeMetadataAction(idle, form({ ...base, ...content } as Record<string, string>));
    const saved = await getContent();

    expect(result.status).toBe("error");
    expect(saved.ingredients).toHaveLength(2);
    expect(saved.steps).toHaveLength(1);
    expect(saved.recipe.title).toBe("Omelette");
  });

  it("deletes only what an explicit list leaves out", async () => {
    const result = await saveRecipeMetadataAction(idle, form({ ...base, ingredientsJson: JSON.stringify([JSON.parse(ingredientsJson)[0]]), stepsJson: "[]" }));
    const saved = await getContent();

    expect(result.status).toBe("success");
    expect(saved.ingredients.map((item) => item.ingredientId)).toEqual(["i-egg"]);
    expect(saved.steps).toEqual([]);
  });

  it("refreshes the current version for a title-only edit", async () => {
    await withDb(async (db) => { await db.insert(householdRecipeVersions).values({ householdId: "home", recipeId: "recipe", versionNumber: 1, ingredientsJson: "[]", stepsJson: "[]", snapshotJson: "{\"title\":\"Omelette\"}", createdAt: now }).run(); });
    await saveRecipeMetadataAction(idle, form({ ...base, ingredientsJson, stepsJson }));
    const { versions } = await getContent();

    expect(versions).toHaveLength(1);
    expect(JSON.parse(versions[0]!.snapshotJson)).toMatchObject({ title: "New title", description: "New words", ingredients: [{ canonicalName: "eggs" }, {}], steps: [{ text: "Whisk." }] });
  });

  it("keeps the original as version 1 when creating a new version", async () => {
    await saveRecipeMetadataAction(idle, form({ ...base, versionMode: "new", ingredientsJson, stepsJson }));
    const { versions } = await getContent();

    expect(versions.map((version) => [version.versionNumber, JSON.parse(version.snapshotJson).title])).toEqual([[1, "Omelette"], [2, "New title"]]);
  });

  it.each([
    ["metadata", () => saveRecipeMetadataAction(idle, form({ ...base, versionMode: "new", ingredientsJson: "[]", stepsJson: JSON.stringify([{ id: "s-1", section: null, text: "Beat." }]) }))],
    ["content", () => saveRecipeContentAction(idle, form({ recipeId: "recipe", versionMode: "new", stepsJson: JSON.stringify([{ id: "s-1", section: null, text: "Beat." }]) }))],
  ])("fills an empty version 1 with the pre-edit recipe before adding version 2 (%s)", async (_name, save) => {
    await withDb(async (db) => { await db.insert(householdRecipeVersions).values({ householdId: "home", recipeId: "recipe", versionNumber: 1, note: "Original recipe", ingredientsJson: "[]", stepsJson: "[]", snapshotJson: JSON.stringify({ title: "Omelette", ingredients: [], steps: [] }), createdAt: now }).run(); });
    expect((await save()).status).toBe("success");
    const { versions } = await getContent();

    expect(versions.map((version) => [version.versionNumber, JSON.parse(version.snapshotJson).steps[0].text])).toEqual([[1, "Whisk."], [2, "Beat."]]);
    expect(JSON.parse(versions[0]!.ingredientsJson)).toEqual(["2 eggs", "1 tablespoon butter"]);
  });

  it("does not rewrite a version 1 that has content", async () => {
    const snapshotJson = JSON.stringify({ title: "First", ingredients: [], steps: [{ id: "s-1", section: null, text: "Stir." }] });
    await withDb(async (db) => { await db.insert(householdRecipeVersions).values({ householdId: "home", recipeId: "recipe", versionNumber: 1, ingredientsJson: "[]", stepsJson: "[]", snapshotJson, createdAt: now }).run(); });
    await saveRecipeMetadataAction(idle, form({ ...base, versionMode: "new", ingredientsJson, stepsJson }));

    expect((await getContent()).versions[0]!.snapshotJson).toBe(snapshotJson);
  });

  it("keeps a unit-less amount when the ingredient is renamed", async () => {
    const [egg, butter] = JSON.parse(ingredientsJson);
    await saveRecipeMetadataAction(idle, form({ ...base, ingredientsJson: JSON.stringify([{ ...egg, ingredientText: "large eggs" }, butter, { id: "new-1", originalText: "", ingredientText: "limes", notes: null, measurements: [{ amountText: "3", unit: "" }] }]), stepsJson }));
    const { ingredients } = await getContent();

    expect(ingredients.map((item) => [item.originalText, item.amountValue])).toEqual([["2 large eggs", 2], ["1 tablespoon butter", null], ["3 limes", 3]]);
    expect(ingredients[1]!.measurements).toHaveLength(1);
  });

  it("lets a cook remove an amount the editor shows", async () => {
    await withDb(async (db) => { await db.update(householdRecipeIngredients).set({ amountValue: 2 }).where(eq(householdRecipeIngredients.ingredientId, "i-egg")).run(); });
    await saveRecipeMetadataAction(idle, form({ ...base, ingredientsJson, stepsJson }));

    expect((await getContent()).ingredients[0]).toMatchObject({ originalText: "eggs", amountText: null });
  });

  it("rolls everything back when a write fails", async () => {
    await withDb(async (db) => { await db.insert(householdRecipeVersions).values({ recipeVersionId: "v1", householdId: "home", recipeId: "recipe", versionNumber: 1, ingredientsJson: "[]", stepsJson: "[]", snapshotJson: "{}", createdAt: now }).run(); });
    await withDb(async (db) => { await (db as unknown as { run: (query: string) => unknown }).run("CREATE TRIGGER block BEFORE UPDATE ON household_recipe_versions BEGIN SELECT RAISE(ABORT, 'blocked'); END"); });
    const result = await saveRecipeMetadataAction(idle, form({ ...base, ingredientsJson: "[]", stepsJson: "[]" }));
    const saved = await getContent();

    expect(result.status).toBe("error");
    expect(saved.ingredients).toHaveLength(2);
    expect(saved.steps).toHaveLength(1);
    expect(saved.recipe.title).toBe("Omelette");
  });
});

describe("saveRecipeContentAction", () => {
  it("edits steps and leaves ingredients alone", async () => {
    const result = await saveRecipeContentAction(idle, form({ recipeId: "recipe", versionMode: "new", stepsJson: JSON.stringify([{ id: "s-1", section: null, text: "Beat." }]) }));
    const saved = await getContent();

    expect(result.status).toBe("success");
    expect(saved.steps[0]!.text).toBe("Beat.");
    expect(saved.ingredients).toHaveLength(2);
    expect(saved.versions.map((version) => JSON.parse(version.stepsJson)[0].text)).toEqual(["Whisk.", "Beat."]);
  });
});

describe("ingredient catalog", () => {
  it("merges alternatives too", async () => {
    const result = await mergeCanonicalIngredientsAction(idle, form({ sourceCanonicalIngredientId: "eggs", targetCanonicalIngredientId: "egg" }));

    expect(result).toEqual({ status: "success", message: "Ingredients merged." });
    await withDb(async (db) => {
      expect((await db.query.householdRecipeIngredientAlternatives.findFirst())!.canonicalIngredientId).toBe("egg");
      expect((await db.query.householdCanonicalIngredients.findMany()).map((row) => row.canonicalIngredientId)).not.toContain("eggs");
    });
  });

  it("removes only provisional ingredients nothing uses", async () => {
    await withDb(async (db) => { await db.update(householdCanonicalIngredients).set({ catalogStatus: "provisional" }).run(); });
    const result = await removeUnusedProvisionalIngredientsAction();

    expect(result.message).toBe("Removed 2 unused provisional ingredients.");
    const left = await withDb((db) => db.query.householdCanonicalIngredients.findMany());
    expect(left.map((row) => row.canonicalIngredientId).sort()).toEqual(["butter", "eggs"]);
  });

  it("accepts a reviewed ingredient without losing its amount", async () => {
    const result = await reviewIngredientAction(idle, form({ ingredientId: "i-egg", recipeId: "recipe", action: "accept", ingredientText: "eggs", measurementsJson: "[]" }));
    const { ingredients } = await getContent();

    expect(result.status).toBe("success");
    expect(ingredients[0]).toMatchObject({ amountText: "2", amountValue: 2, canonicalIngredientId: "egg", reviewDisposition: "accepted" });
  });
});

describe("meals and reviews", () => {
  const review = { recipeId: "recipe", ratingValue: "4" };
  const getMeals = () => withDb(async (db) => ({
    events: await db.query.householdRecipeEvents.findMany({ orderBy: (table, { asc }) => [asc(table.date)] }),
    reviews: await db.query.householdRecipeReviews.findMany(),
  }));

  it("adds each day once and offers the earliest past day for review", async () => {
    const first = await createRecipeEventsAction(idle, form({ recipeId: "recipe", dates: JSON.stringify(["2099-01-03", "2026-05-01", "2099-01-03"]) }));
    const second = await createRecipeEventsAction(idle, form({ recipeId: "recipe", dates: JSON.stringify(["2026-05-01"]) }));
    const { events } = await getMeals();

    expect(events.map((event) => event.date)).toEqual(["2026-05-01", "2099-01-03"]);
    expect(first).toMatchObject({ status: "success", data: { firstEventId: events[0]!.eventId, firstEventDate: "2026-05-01", dayCount: 2 } });
    expect(second).toEqual({ status: "error", message: "This recipe is already on that day." });
  });

  it("uses the kitchen's date for today", async () => {
    const today = getTodayDayString(new Date(), context.householdTimeZone);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

    expect((await createRecipeReviewAction(idle, form({ ...review, eatenOn: tomorrow }))).message).toBe("Planned recipes cannot be reviewed yet.");
    expect((await createRecipeReviewAction(idle, form({ ...review, eatenOn: today }))).status).toBe("success");
  });

  it("reuses a planned meal, then moves and unlinks it as the review date changes", async () => {
    await createRecipeEventsAction(idle, form({ recipeId: "recipe", dates: JSON.stringify(["2026-05-01"]) }));
    await createRecipeReviewAction(idle, form({ ...review, eatenOn: "2026-05-01" }));
    let meals = await getMeals();
    expect(meals.events).toHaveLength(1);
    expect(meals.reviews[0]!.eventId).toBe(meals.events[0]!.eventId);

    const reviewId = meals.reviews[0]!.reviewId;
    await updateRecipeReviewAction(idle, form({ ...review, reviewId, eatenOn: "2026-05-02" }));
    meals = await getMeals();
    expect(meals.events.map((event) => event.date)).toEqual(["2026-05-02"]);

    await updateRecipeReviewAction(idle, form({ ...review, reviewId }));
    meals = await getMeals();
    expect(meals.events).toHaveLength(1);
    expect(meals.reviews[0]!.eventId).toBeNull();
  });

  it("does not move a meal another cook planned", async () => {
    await createRecipeEventsAction(idle, form({ recipeId: "recipe", dates: JSON.stringify(["2026-05-01"]) }));
    context.role = "member";
    context.clerkUserId = "guest";
    await createRecipeReviewAction(idle, form({ ...review, eatenOn: "2026-05-01" }));
    const { reviews } = await getMeals();
    await updateRecipeReviewAction(idle, form({ ...review, reviewId: reviews[0]!.reviewId, eatenOn: "2026-05-02" }));

    expect((await getMeals()).events.map((event) => event.date)).toEqual(["2026-05-01", "2026-05-02"]);
  });

  it("refuses to link a review to another recipe's meal", async () => {
    await withDb(async (db) => {
      await db.insert(householdPins).values({ pinId: "pin-2", householdId: "home", pinterestPinId: "pin-remote-2", boardId: "board", pinterestBoardId: "board-remote", rawJson: "{}", createdAt: now, updatedAt: now }).run();
      await db.insert(householdRecipes).values({ recipeId: "other", householdId: "home", pinId: "pin-2", createdAt: now, updatedAt: now }).run();
      await db.insert(householdRecipeEvents).values({ eventId: "other-event", householdId: "home", recipeId: "other", date: "2026-05-01", createdAt: now, updatedAt: now }).run();
      await db.insert(householdRecipeReviews).values({ reviewId: "review", householdId: "home", recipeId: "recipe", reviewedByClerkUserId: "cook", ratingValue: 3, createdAt: now, updatedAt: now }).run();
    });
    const result = await updateRecipeReviewAction(idle, form({ ...review, reviewId: "review", eventId: "other-event" }));

    expect(result.message).toBe("Recipe event does not match this recipe.");
  });

  it("deletes the photo with its meal", async () => {
    await withDb(async (db) => {
      await db.insert(householdRecipeEvents).values({ eventId: "event", householdId: "home", recipeId: "recipe", date: "2026-05-01", createdAt: now, updatedAt: now }).run();
      await db.insert(householdRecipeReviews).values({ householdId: "home", recipeId: "recipe", eventId: "event", ratingValue: 3, imageUrl: "https://blob/photo.jpg", createdAt: now, updatedAt: now }).run();
    });
    const result = await deleteRecipeEventAction(idle, form({ eventId: "event" }));

    expect(result.status).toBe("success");
    expect(await getMeals()).toEqual({ events: [], reviews: [] });
    expect(mockDeleteUploadedImage).toHaveBeenCalledWith("https://blob/photo.jpg");
  });
});

describe("shopping cart and tags", () => {
  it("keeps positions when checking and keeps checks when reordering", async () => {
    await withDb(async (db) => { await db.insert(householdShoppingCarts).values({ cartId: "cart", householdId: "home", startDate: "2026-05-01", endDate: "2026-05-02", status: "active", createdAt: now, updatedAt: now }).run(); });
    const getStates = () => withDb((db) => db.query.householdShoppingCartItemStates.findMany({ orderBy: (table, { asc }) => [asc(table.sortPosition)], columns: { itemId: true, checked: true, sortPosition: true } }));

    await setShoppingCartItemCheckedAction(idle, form({ cartId: "cart", itemId: "salt", checked: "true", sortPosition: "7" }));
    expect(await getStates()).toEqual([{ itemId: "salt", checked: true, sortPosition: 7 }]);

    await reorderShoppingCartItemsAction(idle, form({ cartId: "cart", itemIds: JSON.stringify(["flour", "salt"]) }));
    expect(await getStates()).toEqual([{ itemId: "flour", checked: false, sortPosition: 0 }, { itemId: "salt", checked: true, sortPosition: 1 }]);
  });

  it("creates the saved collection on demand and replaces tags", async () => {
    expect((await toggleSaveForLaterAction(idle, form({ recipeId: "recipe" }))).message).toBe("Saved for later.");
    await saveRecipeTagsAction(idle, form({ recipeId: "recipe", tagsJson: JSON.stringify(["Quick", "Brunch"]) }));
    const names = await withDb(async (db) => (await db.query.recipeTagMemberships.findMany({ with: { tag: true } })).map((row) => row.tag.name).sort());
    expect(names).toEqual(["Brunch", "Quick"]);
  });
});

describe("kitchen time zone detection", () => {
  const readTimeZone = async () => {
    const { db, sqlite } = await openDatabase();
    try {
      return (await db.query.households.findFirst({ where: eq(households.householdId, "home") }))?.timeZone;
    } finally {
      await sqlite.close();
    }
  };

  it("replaces only the untouched default, and only with a valid zone", async () => {
    const original = context.householdTimeZone;
    try {
      const before = await readTimeZone();
      expect(await detectKitchenTimeZoneAction("America/Denver")).toEqual({ updated: false });
      expect(await readTimeZone()).toBe(before);

      context.householdTimeZone = "UTC";
      expect(await detectKitchenTimeZoneAction("Not/AZone")).toEqual({ updated: false });
      const { db, sqlite } = await openDatabase();
      await db.update(households).set({ timeZone: "UTC" }).where(eq(households.householdId, "home"));
      await sqlite.close();
      expect(await detectKitchenTimeZoneAction("America/Denver")).toEqual({ updated: true });
      expect(await readTimeZone()).toBe("America/Denver");
    } finally {
      context.householdTimeZone = original;
    }
  });
});
