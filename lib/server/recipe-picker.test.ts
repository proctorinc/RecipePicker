import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGenerate, mockGetConfig, mockOpenDatabase } = vi.hoisted(() => ({
  mockGenerate: vi.fn(),
  mockGetConfig: vi.fn(),
  mockOpenDatabase: vi.fn(),
}));

vi.mock("@/lib/server/database", () => ({ openDatabase: mockOpenDatabase }));
vi.mock("@/lib/server/ai-provider", () => ({
  generateRecipePickerWithHouseholdAi: mockGenerate,
  getHouseholdAiConnectionStatus: async () => "active",
  getStoredHouseholdAiConfig: mockGetConfig,
}));

import {
  getRecipePickerConversationState,
  getRecipePickerInitialState,
  parseInlineRecipeReferences,
  runRecipePicker,
} from "@/lib/server/recipe-picker";
import { createDatabase, type DatabaseHandle } from "@/src/db/client";
import { applyMigrations } from "@/src/db/migrations";

let directory: string;
let handle: DatabaseHandle;

beforeEach(async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.clearAllMocks();
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-ai-"));
  const file = path.join(directory, "test.sqlite");
  handle = createDatabase(file);
  await applyMigrations(handle);
  mockOpenDatabase.mockImplementation(async () => createDatabase(file));
  mockGetConfig.mockResolvedValue({ provider: "openai", model: "m", apiKey: "k" });

  for (const id of ["h1", "h2"]) {
    await handle.db.run(sql`INSERT INTO households (household_id, name, created_at, updated_at) VALUES (${id}, 'Kitchen', 'now', 'now')`);
  }
  await handle.db.run(sql`INSERT INTO household_boards (board_id, household_id, pinterest_board_id, raw_json, last_synced_at) VALUES ('b', 'h1', 'pb', '{}', 'now')`);
  await addRecipe("tacos", "Shrimp Tacos", ["shrimp", "tortillas"]);
  await addRecipe("soup", "Chicken Soup", ["chicken", "carrots"]);
  await addRecipe("risotto", "Mushroom Risotto", ["mushrooms", "rice"]);
  await addRecipe("etsy", "Shrimp Pasta Printable - Etsy", []);
  await addRecipe("gone", "Shrimp Scampi", ["shrimp"], { removedAt: "now" });
  await addRecipe("bad", "Shrimp Stew", ["shrimp"]);
  await handle.db.run(sql`INSERT INTO household_recipe_reviews (review_id, household_id, recipe_id, rating_value, created_at, updated_at) VALUES ('r', 'h1', 'bad', 1, 'now', 'now')`);
});

afterEach(async () => {
  await handle.sqlite.close();
  fs.rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function addRecipe(id: string, title: string, ingredients: string[], extra: { removedAt?: string } = {}) {
  const { db } = handle;
  await db.run(sql`INSERT INTO household_pins (pin_id, household_id, pinterest_pin_id, board_id, pinterest_board_id, raw_json, updated_at) VALUES (${id}, 'h1', ${id}, 'b', 'pb', '{}', 'now')`);
  await db.run(sql`INSERT INTO household_recipes (recipe_id, household_id, pin_id, title, removed_at, created_at, updated_at) VALUES (${id}, 'h1', ${id}, ${title}, ${extra.removedAt ?? null}, 'now', 'now')`);
  if (ingredients.length === 0) return;
  await db.run(sql`INSERT INTO household_recipe_instructions (recipe_id, household_id, raw_recipe_json, created_at, updated_at) VALUES (${id}, 'h1', '{}', 'now', 'now')`);
  for (const [position, text] of ingredients.entries()) {
    await db.run(sql`INSERT INTO household_recipe_ingredients (ingredient_id, household_id, recipe_id, position, original_text, normalization_status) VALUES (${`${id}-${position}`}, 'h1', ${id}, ${position}, ${text}, 'unresolved')`);
  }
}

function ask(prompt: string, extra: Partial<Parameters<typeof runRecipePicker>[0]["request"]> = {}) {
  return runRecipePicker({
    householdId: "h1",
    clerkUserId: "u1",
    request: { prompt, currentSetRecipeIds: [], pinnedRecipeIds: [], ...extra },
  });
}

/** Answers with recipe titles, translated to the short ids used in the prompt. */
function answerWith(titles: string[], message: (ids: string[]) => string, extra: object = {}) {
  mockGenerate.mockImplementation(async ({ messages }) => {
    const lines = String(messages.at(-1).content).split("\n");
    const ids = titles.map((title) => lines.find((line) => line.includes(`| ${title} |`))?.split(" ")[0] ?? "r99");
    return {
      ok: true,
      object: {
        intent: "replace_set", recipeIds: ids, excludedIngredients: [], message: message(ids),
        suggestedReplies: ["Would you like soup?", "Show me something quicker"], ...extra,
      },
    };
  });
}

const textOf = (state: Awaited<ReturnType<typeof ask>>) =>
  state.messages.at(-1)!.segments.map((segment) => (segment.type === "text" ? segment.text : `[${segment.label}]`)).join("");

describe("runRecipePicker", () => {
  it("builds cards and links from the recipes the AI chose, in one call", async () => {
    answerWith(["Chicken Soup"], ([id]) => `Try <recipe:${id}> tonight.`);
    const state = await ask("something warm");

    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(state.recipes.map((card) => card.recipeId)).toEqual(["soup"]);
    expect(textOf(state)).toBe("Try [Chicken Soup] tonight.");
    expect(state.messages.at(-1)!.suggestedPrompts).toEqual(["Show me something quicker"]);
    expect(state.threadSummaries).toEqual([{ conversationId: state.conversationId, title: "something warm" }]);
  });

  it("never offers removed, unparsed or badly rated recipes to the AI", async () => {
    answerWith([], () => "Nothing fits.");
    await ask("shrimp dinner");
    const content = String(mockGenerate.mock.calls[0][0].messages.at(-1).content);
    expect(content).toContain("Shrimp Tacos");
    expect(content).not.toMatch(/Etsy|Scampi|Stew/);

    await ask("shrimp stew");
    expect(String(mockGenerate.mock.calls[1][0].messages.at(-1).content)).toContain("Shrimp Stew");
  });

  it("replaces the message when the AI's picks do not survive validation", async () => {
    answerWith(["Mushroom Risotto", "Chicken Soup"], ([risotto]) => `Go for <recipe:${risotto}>.`, {
      excludedIngredients: ["mushroom"],
    });
    const state = await ask("I can't stand fungi");
    expect(state.recipes.map((card) => card.recipeId)).toEqual(["soup"]);
    expect(textOf(state)).toBe("The best match is [Chicken Soup].");
  });

  it("returns one recipe when one is asked for", async () => {
    answerWith(["Chicken Soup", "Shrimp Tacos"], () => "Here are two.");
    const state = await ask("give me one recipe");
    expect(state.recipes).toHaveLength(1);
    expect(textOf(state)).toBe("The best match is [Chicken Soup].");
  });

  it("falls back to keyword matches and says so when AI fails", async () => {
    mockGenerate.mockResolvedValue({ ok: false, reason: "provider_error" });
    const state = await ask("shrimp");
    expect(state.recipes.map((card) => card.recipeId)).toEqual(["tacos"]);
    expect(textOf(state)).toBe(
      "AI didn’t respond, so I searched your recipes by keyword. The best match is [Shrimp Tacos].",
    );
  });

  it("sends earlier turns as plain text", async () => {
    answerWith(["Chicken Soup"], ([id]) => `Try <recipe:${id}>.`);
    const { conversationId } = await ask("something warm");
    await ask("something else", { conversationId });
    expect(mockGenerate.mock.calls[1][0].messages.slice(0, 2)).toEqual([
      { role: "user", content: "something warm" },
      { role: "assistant", content: "Try Chicken Soup." },
    ]);
  });

  it("rejects a chat from another kitchen before calling the AI", async () => {
    await handle.db.run(sql`INSERT INTO household_recipe_picker_conversations (conversation_id, household_id, created_by_clerk_user_id, title, last_message_at, created_at, updated_at) VALUES ('other', 'h2', 'u2', 'Theirs', 'now', 'now', 'now')`);
    await expect(ask("soup", { conversationId: "other" })).rejects.toMatchObject({ status: 404 });
    await expect(getRecipePickerConversationState({ householdId: "h1", conversationId: "other" })).rejects.toMatchObject({ status: 404 });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("limits messages per hour before calling the AI", async () => {
    answerWith([], () => "Nothing fits.");
    const { conversationId } = await ask("soup");
    const now = new Date().toISOString();
    for (let index = 0; index < 59; index += 1) {
      await handle.db.run(sql`INSERT INTO household_recipe_picker_messages (message_id, conversation_id, household_id, role, position, body_text, pinned_recipe_ids_json, created_at) VALUES (${`m${index}`}, ${conversationId}, 'h1', 'user', ${index + 10}, 'x', '[]', ${now})`);
    }
    mockGenerate.mockClear();
    await expect(ask("soup", { conversationId })).rejects.toMatchObject({ status: 429 });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("keeps both replies when another message lands during the AI call", async () => {
    answerWith(["Chicken Soup"], () => "Soup.");
    const { conversationId } = await ask("first");
    mockGenerate.mockImplementationOnce(async (args) => {
      await ask("second", { conversationId });
      return mockGenerate(args);
    });
    const state = await ask("third", { conversationId });
    const userTexts = state.messages
      .filter((message) => message.role === "user")
      .map((message) => message.segments.map((segment) => (segment.type === "text" ? segment.text : "")).join(""));
    expect(userTexts).toEqual(["first", "second", "third"]);
  });

  it("does not create a chat just by opening the page", async () => {
    const state = await getRecipePickerInitialState("h1");
    expect(state).toMatchObject({ conversationId: null, messages: [], threadSummaries: [] });
    expect(await handle.db.query.householdRecipePickerConversations.findMany()).toEqual([]);
  });

  it("drops recipes from old replies once they are removed", async () => {
    answerWith(["Chicken Soup"], ([id]) => `Try <recipe:${id}>.`);
    const { conversationId } = await ask("something warm");
    await handle.db.run(sql`UPDATE household_recipes SET removed_at = 'now' WHERE recipe_id = 'soup'`);
    const state = await getRecipePickerConversationState({ householdId: "h1", conversationId: conversationId! });
    expect(state.recipes).toEqual([]);
    expect(textOf(state)).toBe("Try Chicken Soup.");
  });
});

describe("parseInlineRecipeReferences", () => {
  it("links known recipes and shows others by name only", () => {
    const { segments, inlineRecipeRefs } = parseInlineRecipeReferences(
      "Try <recipe:a|Orzo>, not <recipe:b|Mystery Dish>.",
      new Set(["a"]),
    );
    expect(inlineRecipeRefs).toEqual([{ recipeId: "a", label: "Orzo" }]);
    expect(segments).toEqual([
      { type: "text", text: "Try " },
      { type: "recipe", recipeId: "a", label: "Orzo" },
      { type: "text", text: ", not Mystery Dish." },
    ]);
  });
});
