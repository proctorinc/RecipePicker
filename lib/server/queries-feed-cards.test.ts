import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { householdBoards, householdPins, householdRecipeReviews, householdRecipes, households } from "@/lib/server/db";
import { getFeedCards } from "@/lib/server/queries";
import { addRecipe, createTestKitchen, openTestDatabase, TEST_CONTEXT, TEST_TIME, type TestKitchen } from "@/lib/server/queries-test-kitchen";

vi.mock("@/lib/server/auth", () => ({
  listHouseholdMembers: vi.fn(),
  requireHouseholdContext: vi.fn(async () => TEST_CONTEXT),
}));
vi.mock("@/lib/server/database", () => ({ openDatabase: vi.fn(() => openTestDatabase()) }));

import { GET } from "@/app/api/feed/route";

let kitchen: TestKitchen;

beforeEach(async () => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  kitchen = await createTestKitchen();
  await addRecipe(kitchen.db, "one", { title: "Edited title", ingredients: ["salt"] });
  await addRecipe(kitchen.db, "gone", { removedAt: TEST_TIME });
  await kitchen.db.insert(householdRecipeReviews).values({
    householdId: "household_1", recipeId: "one", ratingValue: 4, createdAt: TEST_TIME, updatedAt: TEST_TIME,
  });

  await kitchen.db.insert(households).values({ householdId: "other", name: "Other", createdAt: TEST_TIME, updatedAt: TEST_TIME });
  await kitchen.db.insert(householdBoards).values({
    boardId: "other_board", householdId: "other", pinterestBoardId: "b", rawJson: "{}", lastSyncedAt: TEST_TIME,
  });
  await kitchen.db.insert(householdPins).values({
    pinId: "other_pin", householdId: "other", pinterestPinId: "p", boardId: "other_board", pinterestBoardId: "b", rawJson: "{}", updatedAt: TEST_TIME,
  });
  await kitchen.db.insert(householdRecipes).values({
    recipeId: "private", householdId: "other", pinId: "other_pin", title: "Private", createdAt: TEST_TIME, updatedAt: TEST_TIME,
  });
});

afterEach(async () => {
  await kitchen.remove();
  vi.restoreAllMocks();
});

it("returns current cards for this kitchen's visible recipes only", async () => {
  const cards = await getFeedCards(["private", "gone", "missing", "one", "one"]);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ recipeId: "one", title: "Edited title", averageRating: 4, status: "recipe_ready", searchMatches: [] });
});

it("serves cards by id and rejects empty or oversized requests", async () => {
  const get = (recipeIds: string) => GET(new Request(`http://localhost/api/feed?recipeIds=${recipeIds}`));

  const response = await get("one,private");
  expect(response.status).toBe(200);
  expect(((await response.json()) as { items: unknown[] }).items).toHaveLength(1);
  expect((await get("")).status).toBeGreaterThanOrEqual(400);
  expect((await get(Array.from({ length: 49 }, (_, index) => `r${index}`).join(","))).status).toBeGreaterThanOrEqual(400);
});
