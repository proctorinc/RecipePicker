import { describe, expect, it } from "vitest";

import {
  addImportResults,
  applyImportUpdates,
  restoreImportItems,
  serializeImportItems,
  summarizeImports,
  toBatches,
  type RecipeImportItem,
} from "@/lib/recipe-import-list";

const item = (recipeId: string, status: RecipeImportItem["status"] = "importing"): RecipeImportItem => ({
  recipeId, url: `https://a.com/${recipeId}`, title: null, status, canPaste: false, message: null,
});
const result = (recipeId: string | null, status: "queued" | "duplicate" | "invalid") => ({
  url: `https://a.com/${recipeId}`, recipeId, status, message: null,
});

describe("recipe import list", () => {
  it("sends at most 25 links at a time", () => {
    expect(toBatches(Array.from({ length: 51 }, (_, index) => index)).map((batch) => batch.length)).toEqual([25, 25, 1]);
    expect(toBatches([])).toEqual([]);
  });

  it("adds new imports first and leaves invalid links out", () => {
    const items = addImportResults([item("old", "ready")], [result("new", "queued"), result("known", "duplicate"), result(null, "invalid")]);
    expect(items.map(({ recipeId, status }) => [recipeId, status])).toEqual([["new", "importing"], ["known", "duplicate"], ["old", "ready"]]);
  });

  it("keeps the status of a listed recipe when its link is pasted again", () => {
    expect(addImportResults([item("a"), item("b", "failed")], [result("b", "duplicate")]).map(({ recipeId, status }) => [recipeId, status]))
      .toEqual([["b", "failed"], ["a", "importing"]]);
  });

  it("updates polled recipes and stops waiting for missing ones", () => {
    const update = { recipeId: "a", title: "Soup", sourceUrl: null, status: "ready" as const, canPaste: false, message: null };
    const items = applyImportUpdates([item("a"), item("gone"), item("later")], ["a", "gone"], [update]);
    expect(items.map(({ status, title }) => [status, title])).toEqual([["ready", "Soup"], ["failed", null], ["importing", null]]);
  });

  it("restores saved imports so their status is checked again", () => {
    const saved = serializeImportItems([item("a", "failed"), item("b", "duplicate")]);
    expect(restoreImportItems(saved)).toEqual([item("a")]);
    expect(restoreImportItems(null)).toEqual([]);
    expect(restoreImportItems("{broken")).toEqual([]);
    expect(restoreImportItems('[null, {"recipeId": 1}]')).toEqual([]);
  });

  it("summarizes progress", () => {
    expect(summarizeImports([])).toBe("");
    expect(summarizeImports([item("a"), item("b", "ready")])).toBe("1 importing, 1 ready. You can leave this page while we finish.");
    expect(summarizeImports([item("a", "failed")])).toBe("1 couldn't be imported.");
  });
});
