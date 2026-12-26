import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { householdRecipeEvents, householdRecipeReviews } from "@/lib/server/db";
import { getRecipeDetail, getRecipeHistoryPage, getRecipeOptions } from "@/lib/server/queries";
import { addRecipe, createTestKitchen, openTestDatabase, TEST_CONTEXT, TEST_TIME, type TestKitchen } from "@/lib/server/queries-test-kitchen";

vi.mock("@/lib/server/auth", () => ({
  listHouseholdMembers: vi.fn().mockResolvedValue([]),
  requireHouseholdContext: vi.fn(async () => TEST_CONTEXT),
}));
vi.mock("@/lib/server/clerk-users", () => ({
  getClerkUsersByIds: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { displayName: `Name of ${id}` }]))),
}));
vi.mock("@/lib/server/database", () => ({ openDatabase: () => openTestDatabase() }));

let kitchen: TestKitchen;

beforeEach(async () => {
  kitchen = await createTestKitchen();
  await addRecipe(kitchen.db, "recipe_b", { title: "Basil Soup" });
  await addRecipe(kitchen.db, "recipe_a", { title: "Aardvark Pasta" });
  await addRecipe(kitchen.db, "recipe_gone", { title: "Removed", removedAt: TEST_TIME });
});

afterEach(async () => {
  vi.useRealTimers();
  await kitchen.remove();
});

describe("getRecipeHistoryPage", () => {
  it("lists light options with ratings and selects the requested recipe", async () => {
    await kitchen.db.insert(householdRecipeReviews).values([4, 5].map((ratingValue) => ({
      householdId: "household_1", recipeId: "recipe_b", ratingValue, createdAt: TEST_TIME, updatedAt: TEST_TIME,
    })));

    const page = await getRecipeHistoryPage("2026-06", "recipe_b");

    expect((await getRecipeOptions()).map((recipe) => recipe.recipeId)).toEqual(["recipe_a", "recipe_b"]);
    expect(page.selectedRecipe).toEqual({
      recipeId: "recipe_b",
      recipeTitle: "Basil Soup",
      recipeImageUrl: "https://images.example.com/recipe_b.jpg",
      recipePreviewImageUrl: null,
      dominantColor: null,
      averageRating: 4.5,
      reviewCount: 2,
    });
    expect((await getRecipeHistoryPage("2026-06", "recipe_missing")).selectedRecipe).toBeNull();
  });

  it("uses the kitchen's time zone for today and the default month", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-01T03:00:00.000Z") });

    const page = await getRecipeHistoryPage();

    expect(page).toMatchObject({ month: "2026-06", today: "2026-06-30" });
    expect(page.days.filter((day) => day.isToday).map((day) => day.date)).toEqual(["2026-06-30"]);
  });

  it("shows meals on the neighboring days that fill the calendar grid", async () => {
    await kitchen.db.insert(householdRecipeEvents).values(["2026-05-31", "2026-06-15", "2026-07-20"].map((date) => ({
      householdId: "household_1", recipeId: "recipe_a", date, createdAt: TEST_TIME, updatedAt: TEST_TIME,
    })));

    const page = await getRecipeHistoryPage("2026-06");

    expect(page.days.filter((day) => day.events.length > 0).map((day) => day.date)).toEqual(["2026-05-31", "2026-06-15"]);
  });

  it("still names a reviewer who is no longer in the kitchen", async () => {
    const [event] = await kitchen.db.insert(householdRecipeEvents).values({
      householdId: "household_1", recipeId: "recipe_a", date: "2026-06-10", createdByClerkUserId: "former", createdAt: TEST_TIME, updatedAt: TEST_TIME,
    }).returning();
    await kitchen.db.insert(householdRecipeReviews).values({
      householdId: "household_1", recipeId: "recipe_a", eventId: event.eventId, reviewedByClerkUserId: "former", ratingValue: 5, createdAt: TEST_TIME, updatedAt: TEST_TIME,
    });

    const page = await getRecipeHistoryPage("2026-06");
    const recipe = await getRecipeDetail("recipe_a");

    expect(page.days.flatMap((day) => day.events).map((item) => item.review?.reviewerName)).toEqual(["Name of former"]);
    expect(recipe?.reviews.map((review) => review.reviewerName)).toEqual(["Name of former"]);
  });
});
