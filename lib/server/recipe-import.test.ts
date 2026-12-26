import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { send, assertPublic, paste, extract } = vi.hoisted(() => ({
  send: vi.fn(), assertPublic: vi.fn(), paste: vi.fn(), extract: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), currentUser: vi.fn(), clerkClient: vi.fn() }));
vi.mock("@/src/inngest/events", () => ({ sendRecipeParseJobRequestedEvent: send }));
vi.mock("@/lib/server/safe-fetch", () => ({ assertPublicUrl: assertPublic }));
vi.mock("@/lib/server/recipe-parser", () => ({ extractRecipeWithFallbacks: extract, extractRecipeFromPastedText: paste }));

import { householdPins, householdRecipeInstructions, householdRecipeParseJobItems, householdRecipes } from "@/lib/server/db";
import { UserFacingError } from "@/lib/server/errors";
import { extractSingleRecipe } from "@/lib/server/extract";
import { addRecipe, createTestKitchen, TEST_TIME, type TestKitchen } from "@/lib/server/queries-test-kitchen";
import { getFeedPinsPage, getRecipeDetail } from "@/lib/server/queries";
import { getRecipeImportStatuses, importRecipeUrls, savePastedRecipe } from "@/lib/server/recipe-import";

vi.mock("@/lib/server/database", async () => {
  const { openTestDatabase } = await import("@/lib/server/queries-test-kitchen");
  return { openDatabase: openTestDatabase };
});
vi.mock("@/lib/server/auth", () => ({
  listHouseholdMembers: vi.fn().mockResolvedValue([]),
  getClerkUsersByIds: vi.fn().mockResolvedValue(new Map()),
  requireHouseholdContext: vi.fn().mockResolvedValue({ householdId: "household_1", clerkUserId: "user_1", role: "owner", householdTimeZone: "UTC" }),
}));

let kitchen: TestKitchen;
const HOUSE = "household_1";
const SOUP = "https://example.com/recipes/best-chicken-soup/";

beforeEach(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  send.mockReset().mockResolvedValue(undefined);
  assertPublic.mockReset().mockResolvedValue(new URL("https://example.com"));
  paste.mockReset();
  extract.mockReset();
  kitchen = await createTestKitchen();
});
afterEach(async () => {
  await kitchen.remove();
  vi.restoreAllMocks();
});

async function importUrls(...urls: string[]) {
  const outcome = await importRecipeUrls({ householdId: HOUSE, clerkUserId: "user_1", urls });
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome;
}
const finishJobs = () => kitchen.db.update(householdRecipeParseJobItems).set({ status: "failed" }).run();
const result = (recipe: object | null, failureReason: string | null = null) => {
  const shared = {
    status: recipe ? "recipe_extracted" : "extraction_failed", method: "dom", fetchStrategy: "pasted_text", contentVariant: "pasted_text",
    extractionStrategy: "pasted_text_headings", warnings: [], candidateCount: 1, payload: {}, qualityScore: 80, confidence: "high",
    failureReason, qualitySignals: null, sourceUrl: null, recipe,
  };
  return { ...shared, selected: true, lowConfidence: false, attempts: [{ ...shared, fetchedAt: TEST_TIME }] };
};
const parsed = {
  title: "Chicken soup", description: null, author: null, canonicalUrl: null, siteName: null, imageUrl: null, yieldText: null,
  prepTime: null, cookTime: null, totalTime: null, categories: [], cuisine: null, keywords: [], nutrition: null,
  ingredients: [], steps: [{ position: 1, rawText: "Simmer.", text: "Simmer.", section: null }], sourceMethod: "dom", rawRecipe: {},
};

describe("importRecipeUrls", () => {
  it("adds one recipe per page, queues them together, and explains the rest", async () => {
    assertPublic.mockImplementation(async (url: string) => {
      if (url.includes("private")) throw new UserFacingError("That address can't be reached.");
    });
    const { results, queueError } = await importUrls(SOUP, `${SOUP}?utm_source=x`, "https://private.test/a", "nope");

    expect(queueError).toBeNull();
    expect(results.map((entry) => entry.status)).toEqual(["queued", "duplicate", "invalid", "invalid"]);
    expect(results[1].recipeId).toBe(results[0].recipeId);
    expect(send).toHaveBeenCalledTimes(1);
    const [status] = await getRecipeImportStatuses(HOUSE, [results[0].recipeId!]);
    expect(status).toMatchObject({ title: "Best chicken soup", status: "importing", canPaste: false, sourceUrl: SOUP });
    expect((await getFeedPinsPage({})).items.map((card) => card.title)).toEqual(["Best chicken soup"]);
    expect(await getRecipeDetail(results[0].recipeId!)).toMatchObject({ sourceUrl: SOUP, canPublishToPinterest: true });
  });

  it("queues new links while another import is still running", async () => {
    await importUrls(SOUP);
    expect((await importUrls("https://example.com/stew")).results[0].status).toBe("queued");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps a Pinterest recipe with the same link, and brings back a removed one", async () => {
    await addRecipe(kitchen.db, "pinned", { ingredients: ["1 onion"], removedAt: TEST_TIME });
    await kitchen.db.update(householdPins).set({ link: `${SOUP}?utm_source=pinterest` }).run();

    const { results } = await importUrls(SOUP);
    expect(results[0]).toMatchObject({ status: "duplicate", recipeId: "pinned" });
    expect(send).not.toHaveBeenCalled();
    expect(await kitchen.db.query.householdRecipes.findFirst()).toMatchObject({ addedVia: "url", removedAt: null });
  });

  it("frees the links for another try when the queue is unreachable", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    const first = await importUrls(SOUP);
    expect(first.queueError).toContain("Add the links again");
    expect((await getRecipeImportStatuses(HOUSE, [first.results[0].recipeId!]))[0].status).toBe("failed");

    const second = await importUrls(SOUP);
    expect(second.results[0]).toMatchObject({ status: "queued", recipeId: first.results[0].recipeId });
    expect(second.queueError).toBeNull();
    expect(await kitchen.db.$count(householdRecipes)).toBe(1);
  });

  it("stops at the daily limit without saving anything", async () => {
    const now = new Date().toISOString();
    await kitchen.db.insert(householdRecipes).values(Array.from({ length: 200 }, (_, index) => ({
      recipeId: `r${index}`, householdId: HOUSE, addedVia: "url", createdAt: now, updatedAt: now,
    })));
    await expect(importUrls(SOUP)).rejects.toThrow("200 links a day");
    expect(await kitchen.db.$count(householdRecipes)).toBe(200);
  });
});

describe("reading an imported page", () => {
  it("replaces the stand-in title and passes no Pinterest data", async () => {
    const recipeId = (await importUrls(SOUP)).results[0].recipeId!;
    extract.mockResolvedValue({ ...result(parsed), sourceUrl: SOUP });
    await extractSingleRecipe({ householdId: HOUSE, recipeId, rerun: true });

    expect(extract).toHaveBeenCalledWith(SOUP, expect.objectContaining({ pinterestPin: undefined, includePreview: false }));
    expect(await kitchen.db.query.householdRecipes.findFirst()).toMatchObject({ title: "Chicken soup" });
  });
});

describe("savePastedRecipe", () => {
  const pasteText = (recipeId: string) => savePastedRecipe({ householdId: HOUSE, recipeId, text: "soup" });

  it("fills in a failed import once, and only for this kitchen", async () => {
    const recipeId = (await importUrls(SOUP)).results[0].recipeId!;
    await expect(pasteText(recipeId)).rejects.toThrow("still reading");
    await finishJobs();
    await expect(savePastedRecipe({ householdId: "other", recipeId, text: "soup" })).rejects.toThrow("no longer in your library");

    paste.mockResolvedValueOnce(result(null, "No ingredients there."));
    await expect(pasteText(recipeId)).rejects.toThrow("No ingredients there.");

    paste.mockResolvedValue(result(parsed));
    expect(await pasteText(recipeId)).toEqual({ recipeId, title: "Chicken soup", status: "ready" });
    expect(await kitchen.db.$count(householdRecipeInstructions, eq(householdRecipeInstructions.recipeId, recipeId))).toBe(1);
    await expect(pasteText(recipeId)).rejects.toThrow("already has ingredients");
  });
});
