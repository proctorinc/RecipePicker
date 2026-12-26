import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import {
  householdPins,
  householdRecipeEvents,
  householdRecipeExtractions,
  householdRecipeIngredients,
  householdRecipeReviews,
  householdRecipes,
  recipeTagMemberships,
  recipeTags,
} from "@/lib/server/db";
import { getFeedPinsPage } from "@/lib/server/queries";
import { addRecipe, createTestKitchen, openTestDatabase, TEST_CONTEXT, TEST_TIME, type TestKitchen } from "@/lib/server/queries-test-kitchen";

vi.mock("@/lib/server/auth", () => ({
  listHouseholdMembers: vi.fn().mockResolvedValue([]),
  requireHouseholdContext: vi.fn(async () => TEST_CONTEXT),
}));
vi.mock("@/lib/server/database", () => ({ openDatabase: () => openTestDatabase() }));

const TITLES = ["Lemon Pasta", "Chicken Soup", "Green Curry", "Weeknight Pasta", "Onion Tart", "Chicken Pasta"];
const INGREDIENTS = [["1 lemon", "2 chicken breasts"], ["3 green onions"], ["1 lb pasta", "1 yellow onion"], []];

let kitchen: TestKitchen;

beforeEach(async () => {
  kitchen = await createTestKitchen();
  const { db } = kitchen;
  await db.insert(recipeTags).values({
    tagId: "tag_1", householdId: "household_1", name: "Quick", normalizedName: "quick", createdAt: TEST_TIME, updatedAt: TEST_TIME,
  });

  for (let index = 0; index < 24; index += 1) {
    const recipeId = `r${String(index).padStart(2, "0")}`;
    await addRecipe(db, recipeId, {
      title: `${TITLES[index % TITLES.length]} ${index}`,
      description: index % 5 === 0 ? "A lemon favorite" : null,
      siteName: index % 7 === 0 ? "Pasta Blog" : null,
      // Repeated times exercise the tie-breakers.
      updatedAt: `2026-06-${String(10 + (index % 4)).padStart(2, "0")}T10:00:00.000Z`,
      removedAt: index === 9 ? TEST_TIME : null,
      ingredients: index % 5 === 4 ? undefined : INGREDIENTS[index % INGREDIENTS.length],
    });
    if (index % 3 === 0) {
      await db.insert(householdRecipeReviews).values([1, 2, 3].slice(index % 2).map((review) => ({
        householdId: "household_1", recipeId, reviewedByClerkUserId: `user_${review}`, ratingValue: ((index + review * 3) % 10) / 2 + 0.5, createdAt: TEST_TIME, updatedAt: TEST_TIME,
      })));
    }
    if (index % 4 === 1) {
      await db.insert(householdRecipeEvents).values({
        householdId: "household_1", recipeId, date: "2026-06-01", createdAt: TEST_TIME, updatedAt: TEST_TIME,
      });
    }
    if (index % 6 === 0) {
      await db.insert(householdRecipeExtractions).values([false, true].map((lowConfidence, attempt) => ({
        householdId: "household_1", recipeId, pinId: `pin_${recipeId}`, status: "extracted", lowConfidence, candidateCount: 1, payloadJson: "{}", createdAt: `2026-06-1${attempt}T00:00:00.000Z`,
      })));
    }
    if (index % 2 === 0) {
      await db.insert(recipeTagMemberships).values({
        householdId: "household_1", recipeId, tagId: "tag_1", createdAt: TEST_TIME, updatedAt: TEST_TIME,
      });
    }
  }
  await db.update(householdRecipeIngredients)
    .set({ normalizationStatus: "needs_review" })
    .where(eq(householdRecipeIngredients.recipeId, "r01"));
});

afterEach(async () => await kitchen.remove());

type FeedRequest = { searchText?: string; tagId?: string; randomSeed?: string; filters?: Partial<FeedFilters> };

async function readFeed({ filters, ...request }: FeedRequest, pageSize = 7) {
  const recipeIds: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await getFeedPinsPage({ ...request, filters: { ...defaultFeedFilters, ...filters }, cursor, pageSize });
    recipeIds.push(...page.items.map((item) => item.recipeId));
    cursor = page.nextCursor;
  } while (cursor);
  return recipeIds;
}

const FEEDS: Record<string, FeedRequest> = {
  random: { randomSeed: "seed-1" },
  tag: { tagId: "tag_1" },
  rated: { filters: { rating: "rated" } },
  unrated: { filters: { rating: "unrated" } },
  ratingRange: { filters: { minRating: 2, maxRating: 3.5 } },
  eaten: { filters: { calendar: "eaten" } },
  notEaten: { filters: { calendar: "not_eaten" } },
  ready: { filters: { readyOnly: true } },
  searchTitle: { searchText: "pasta" },
  searchFamily: { searchText: "chicken" },
  searchAlias: { searchText: "scallion" },
  searchDescription: { searchText: "lemon" },
  searchTagFilter: { searchText: "pasta", tagId: "tag_1", filters: { readyOnly: true } },
  searchNothing: { searchText: "zucchini" },
};

describe("feed order and paging", () => {
  // Expected values were recorded from the implementation that loaded every recipe in full.
  it("matches the recorded results for every kind of feed", async () => {
    const feeds: Record<string, string> = {};
    for (const [name, request] of Object.entries(FEEDS)) feeds[name] = (await readFeed(request)).join(" ");

    expect(feeds).toMatchInlineSnapshot(`
      {
        "eaten": "r21 r17 r13 r05 r01",
        "notEaten": "r00 r03 r06 r12 r18 r15 r23 r19 r11 r07 r22 r14 r10 r02 r20 r16 r08 r04",
        "random": "r20 r21 r22 r23 r06 r07 r04 r05 r19 r02 r18 r03 r00 r01 r11 r10 r13 r08 r12 r15 r14 r17 r16",
        "rated": "r00 r03 r06 r12 r18 r21 r15",
        "ratingRange": "r00 r03 r06 r12 r18 r21",
        "ready": "r03 r21 r15 r23 r11 r07 r22 r10 r02 r17 r13 r05 r20 r16 r08",
        "searchAlias": "",
        "searchDescription": "r00 r06 r12 r18 r20 r16 r08 r15 r10 r05",
        "searchFamily": "r00 r12 r23 r19 r11 r07 r17 r13 r05 r01 r20 r16 r08",
        "searchNothing": "",
        "searchTagFilter": "r22 r10 r02",
        "searchTitle": "r00 r03 r06 r12 r18 r21 r15 r23 r11 r22 r10 r02 r17 r05 r07",
        "tag": "r00 r06 r12 r18 r22 r14 r10 r02 r20 r16 r08 r04",
        "unrated": "r23 r19 r11 r07 r22 r14 r10 r02 r17 r13 r05 r01 r20 r16 r08 r04",
      }
    `);
  });

  it("returns the same recipes for one large page as for many small ones", async () => {
    for (const request of Object.values(FEEDS)) {
      expect(await readFeed(request, 3)).toEqual(await readFeed(request, 100));
    }
  });

  it.each([
    ["random", { randomSeed: "seed-1" }],
    ["sorted", { searchText: "pasta" }],
  ])("continues a %s feed when the last shown recipe disappears", async (_name, request) => {
    const all = await readFeed(request);
    const first = await getFeedPinsPage({ ...request, pageSize: 3 });
    await kitchen.db.update(householdRecipes).set({ removedAt: TEST_TIME }).where(eq(householdRecipes.recipeId, all[2]));

    const second = await getFeedPinsPage({ ...request, cursor: first.nextCursor, pageSize: 3 });
    expect(second.items.map((item) => item.recipeId)).toEqual(all.slice(3, 6));
  });

  it("continues when the last shown recipe moves to the top", async () => {
    const all = await readFeed({ tagId: "tag_1" });
    const first = await getFeedPinsPage({ tagId: "tag_1", pageSize: 3 });
    await kitchen.db.update(householdPins).set({ updatedAt: "2026-07-01T00:00:00.000Z" }).where(eq(householdPins.pinId, `pin_${all[2]}`));

    const second = await getFeedPinsPage({ tagId: "tag_1", cursor: first.nextCursor, pageSize: 3 });
    expect(second.items.map((item) => item.recipeId)).toEqual(all.slice(3, 6));
  });

  it("sends only the fields a card shows", async () => {
    const page = await getFeedPinsPage({ searchText: "chicken soup 1", pageSize: 1 });
    expect(Object.keys(page.items[0]).sort()).toEqual([
      "averageRating", "destinationHref", "dominantColor", "hasRecipe", "imageUrl", "pinId", "previewImageUrl",
      "recipeId", "reviewCount", "searchMatches", "siteName", "status", "title",
    ]);
  });
});
