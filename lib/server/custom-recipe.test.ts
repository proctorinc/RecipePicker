import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPut, mockDel, mockCreatePin, mockSafeFetch } = vi.hoisted(() => ({
  mockPut: vi.fn(), mockDel: vi.fn(), mockCreatePin: vi.fn(), mockSafeFetch: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), currentUser: vi.fn() }));
vi.mock("@vercel/blob", () => ({ put: mockPut, del: mockDel }));
vi.mock("@/lib/server/safe-fetch", () => ({ safeFetch: mockSafeFetch }));
vi.mock("@/lib/server/pinterest", () => ({
  createPinterestPin: mockCreatePin,
  getValidPinterestAccessToken: vi.fn().mockResolvedValue("access"),
  parsePinterestScopes: (scope?: string | null) => new Set((scope ?? "").split(/[\s,]+/)),
}));

import { createCustomRecipe, publishPersonalRecipe } from "@/lib/server/custom-recipe";
import { openDatabase } from "@/lib/server/database";
import { boardSyncSubscriptions, householdBoards, households, pinterestAccounts } from "@/lib/server/db";

const NOW = "2026-01-01T00:00:00.000Z";
let tempDir: string;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-custom-"));
  vi.stubEnv("SQLITE_PATH", path.join(tempDir, "test.sqlite"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("LOG_LEVEL", "error");
  vi.stubEnv("BLOB_STORE_ID", "store_Abc");
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  mockPut.mockReset().mockResolvedValue({ url: "https://abc.public.blob.vercel-storage.com/recipes/1.png" });
  mockDel.mockReset();
  mockCreatePin.mockReset().mockResolvedValue({ id: "pin_1", link: "https://example.com" });
  mockSafeFetch.mockReset().mockResolvedValue({ ok: true, contentType: "image/png", body: Buffer.from("image") });

  await withDb(async (db) => {
    await db.insert(households).values({ householdId: "home", name: "Home", createdAt: NOW, updatedAt: NOW }).run();
    await db.insert(householdBoards).values({
      boardId: "home:b1", householdId: "home", pinterestBoardId: "b1", name: "Dinner", rawJson: "{}", syncEnabled: true, lastSyncedAt: NOW,
    }).run();
    await db.insert(boardSyncSubscriptions).values({
      householdId: "home", pinterestBoardId: "b1", syncEnabled: true, createdAt: NOW, updatedAt: NOW,
    } as typeof boardSyncSubscriptions.$inferInsert).run();
    await db.insert(pinterestAccounts).values({
      pinterestAccountId: "account", householdId: "home", connectedByClerkUserId: "host", accessTokenEncrypted: "x",
      scope: "boards:read pins:write", connectionStatus: "active", createdAt: NOW, updatedAt: NOW,
    } as typeof pinterestAccounts.$inferInsert).run();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function withDb<T>(work: (db: Awaited<ReturnType<typeof openDatabase>>["db"]) => Promise<T>) {
  const { db, sqlite } = await openDatabase();
  try {
    return await work(db);
  } finally {
    await sqlite.close();
  }
}

const input = (boardId: string | null) => ({
  householdId: "home", boardId, title: "Soup", description: null, sourceUrl: null, yieldText: null, prepTime: null, cookTime: null, totalTime: null,
  ingredients: ["2 cups stock", "salt"], steps: ["Heat.", "Serve."], imageUrl: "https://example.com/soup.png",
});
const recipes = () => withDb((db) => db.query.householdRecipes.findMany({
  with: { pin: true, recipeInstructions: { with: { ingredients: true, steps: true } } },
}));

describe("createCustomRecipe", () => {
  it("saves and publishes with a space-separated scope", async () => {
    const result = await createCustomRecipe(input("b1"));
    const [recipe] = await recipes();

    expect(result).toEqual({ recipeId: recipe.recipeId, published: true, publishError: null });
    expect(recipe.pin).toMatchObject({ pinterestPinId: "pin_1", pinterestBoardId: "b1", boardId: "home:b1" });
    expect(recipe.recipeInstructions?.ingredients).toHaveLength(2);
    expect(recipe.recipeInstructions?.steps).toHaveLength(2);
    expect(mockPut).toHaveBeenCalledTimes(1);
  });

  it("keeps the recipe when Pinterest fails, and lets it be published later without uploading again", async () => {
    mockCreatePin.mockRejectedValueOnce(new Error("Pinterest 503 secret body"));
    const result = await createCustomRecipe(input("b1"));

    expect(result.published).toBe(false);
    expect(result.publishError).toContain("Check your board");
    expect((await recipes())[0].pin).toBeNull();

    await publishPersonalRecipe({ householdId: "home", recipeId: result.recipeId, boardId: "b1" });
    expect((await recipes())[0].pin?.pinterestPinId).toBe("pin_1");
    expect(mockPut).toHaveBeenCalledTimes(1);
  });

  it("saves without a photo, and refuses a link that is already in the library", async () => {
    const manual = { ...input(null), imageUrl: null, sourceUrl: "https://example.com/soup?utm_source=x" };
    await createCustomRecipe(manual);
    expect((await recipes())[0]).toMatchObject({ pinId: null, imageUrl: null, addedVia: "url", sourceUrlKey: "https://example.com/soup" });
    expect(mockPut).not.toHaveBeenCalled();
    await expect(createCustomRecipe({ ...manual, sourceUrl: "https://example.com/soup/" })).rejects.toThrow("already in your library");
  });

  it("uploads nothing when the board cannot be published to", async () => {
    await expect(createCustomRecipe(input("missing"))).rejects.toThrow("enabled for sync");
    expect(mockPut).not.toHaveBeenCalled();
  });

  it("removes the uploaded image when saving fails", async () => {
    await expect(createCustomRecipe({ ...input(null), householdId: "missing" })).rejects.toThrow();
    expect(mockDel).toHaveBeenCalledTimes(1);
  });
});

describe("publishPersonalRecipe", () => {
  it("creates one Pin when two people publish at once", async () => {
    const { recipeId } = await createCustomRecipe(input(null));
    mockCreatePin.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { id: "pin_1" };
    });
    const publish = () => publishPersonalRecipe({ householdId: "home", recipeId, boardId: "b1" });
    const results = await Promise.allSettled([publish(), publish()]);

    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(mockCreatePin).toHaveBeenCalledTimes(1);
    await expect(publish()).rejects.toThrow("already published");
  });
});
