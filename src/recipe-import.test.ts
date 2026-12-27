import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  direct: vi.fn(),
  browser: vi.fn(),
  preview: vi.fn(),
  ai: vi.fn(),
}));

vi.mock("@/src/page-fetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/src/page-fetch")>(),
  fetchRecipePageWithStrategy: mocks.direct,
  fetchRecipePageWithBrowser: mocks.browser,
  capturePagePreviewWithBrowser: mocks.preview,
}));
vi.mock("@/lib/server/ai-provider", () => ({
  generateRecipeExtractionWithHouseholdAi: mocks.ai,
  generateVideoRecipeExtractionWithHouseholdAi: vi.fn(),
}));

import { extractRecipeFromPastedText, extractRecipeWithFallbacks } from "@/lib/server/recipe-parser";

const URL_UNDER_TEST = "https://example.com/recipe";
const RECIPE_HTML = `<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Lemon Chicken and Orzo",
  recipeIngredient: ["2 chicken breasts", "1 cup orzo pasta", "2 tablespoons olive oil"],
  recipeInstructions: ["Heat olive oil in a skillet over medium heat.", "Add the chicken and cook until golden brown.", "Stir in the orzo and simmer until tender."],
})}</script><h1>Lemon Chicken and Orzo</h1><h2>Ingredients</h2><ul><li>2 chicken breasts</li><li>1 cup orzo pasta</li><li>2 tablespoons olive oil</li></ul>
<h2>Instructions</h2><ol><li>Heat olive oil in a skillet over medium heat.</li><li>Add the chicken and cook until golden brown.</li><li>Stir in the orzo and simmer until tender.</li></ol>`;

const page = (html: string) => ({ originalUrl: URL_UNDER_TEST, finalUrl: URL_UNDER_TEST, fetchStatus: "fetched", contentType: "text/html", fetchedAt: "now", html, readerText: null });
const failure = (failureKind: string) => ({ ...page(""), html: null, fetchStatus: failureKind === "not_html" ? "not_html" : "fetch_failed", failureKind });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.ai.mockResolvedValue(null);
});

describe("page preview", () => {
  it("opens a browser for a screenshot only when a preview is wanted", async () => {
    mocks.direct.mockResolvedValue(page(RECIPE_HTML));
    mocks.preview.mockResolvedValue("data:image/jpeg;base64,x");

    const without = await extractRecipeWithFallbacks(URL_UNDER_TEST, { includePreview: false });
    expect(without).toMatchObject({ status: "recipe_extracted", confidence: "high" });
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.browser).not.toHaveBeenCalled();

    const withPreview = await extractRecipeWithFallbacks(URL_UNDER_TEST);
    expect(withPreview.attempts[0]?.pagePreviewDataUrl).toContain("base64");
    expect(withPreview.fetchFailureKind).toBeUndefined();
  });
});

describe("fetch failure kind", () => {
  it.each([
    ["blocked", "browser_unavailable", "blocked"],
    ["unreachable", "blocked", "blocked"],
    ["not_found", "not_found", "not_found"],
    ["not_found", "browser_unavailable", "not_found"],
    ["not_html", "unreachable", "not_html"],
  ])("direct %s and browser %s give %s", async (direct, browser, expected) => {
    mocks.direct.mockResolvedValue(failure(direct));
    mocks.browser.mockResolvedValue(failure(browser));
    const result = await extractRecipeWithFallbacks(URL_UNDER_TEST);
    expect(result).toMatchObject({ recipe: null, fetchFailureKind: expected });
    expect(result.failureReason).toMatch(/paste the recipe text instead\.$/i);
  });

  it("does not call a readable page without a recipe a fetch failure", async () => {
    mocks.direct.mockResolvedValue(page("<h1>About us</h1>"));
    mocks.browser.mockResolvedValue(failure("unreachable"));
    const result = await extractRecipeWithFallbacks(URL_UNDER_TEST);
    expect(result.fetchFailureKind).toBeUndefined();
    expect(result.failureReason).toBe("Page did not look like a recipe.");
  });

  it("leaves the kind unset when the browser finds the recipe", async () => {
    mocks.direct.mockResolvedValue(failure("blocked"));
    mocks.browser.mockResolvedValue(page(RECIPE_HTML));
    const result = await extractRecipeWithFallbacks(URL_UNDER_TEST);
    expect(result.recipe?.title).toBe("Lemon Chicken and Orzo");
    expect(result.fetchFailureKind).toBeUndefined();
  });
});

const paste = (text: string, sourceUrl: string | null = null) => extractRecipeFromPastedText({ text, sourceUrl, householdId: "household-1" });

describe("pasted recipe text", () => {
  it("reads headings, bullets and numbers without AI", async () => {
    const result = await paste(`
Jump to Recipe
https://example.com/soup
**Tomato Soup**
Prep time: 10 mins
Preparation: 10 mins

## Ingredients (serves 4):
For the soup:
• 2 cups tomatoes
- 1.5 cups stock
▢ 1 onion, diced

Directions:
Step 1: Soften the onion in oil.
2. Add the tomatoes and stock.
3
Simmer for 20 minutes.
To finish:
2-3 minutes before serving, add cream.

Notes
Freezes well.`, URL_UNDER_TEST);

    expect(result).toMatchObject({
      status: "recipe_extracted", method: "dom", fetchStrategy: "pasted_text", contentVariant: "pasted_text",
      extractionStrategy: "pasted_text_headings", sourceUrl: URL_UNDER_TEST, selected: true, failureReason: null,
    });
    expect(result.recipe).toMatchObject({ title: "Tomato Soup", canonicalUrl: URL_UNDER_TEST });
    expect(result.recipe?.ingredients.map((item) => item.originalText)).toEqual(["2 cups tomatoes", "1.5 cups stock", "1 onion, diced"]);
    expect(result.recipe?.steps.map((step) => [step.position, step.text, step.section])).toEqual([
      [1, "Soften the onion in oil.", null],
      [2, "Add the tomatoes and stock.", null],
      [3, "Simmer for 20 minutes.", null],
      [4, "2-3 minutes before serving, add cream.", "To finish"],
    ]);
    expect(result.attempts).toHaveLength(1);
    expect(mocks.ai).not.toHaveBeenCalled();
  });

  it("uses AI when there are no headings, and caps the text", async () => {
    mocks.ai.mockResolvedValue({
      title: "Pasta", description: null, author: null, yieldText: null, prepTime: null, cookTime: null, totalTime: null,
      ingredients: ["1 pound pasta", "2 tablespoons oil"], steps: ["Boil the pasta.", "Toss with oil."],
    });
    const result = await paste(`Boil a pound of pasta and toss with oil. ${"x".repeat(60_000)}`);
    expect(result).toMatchObject({ extractionStrategy: "pasted_text_ai", method: "ai", sourceUrl: null });
    expect(result.recipe).toMatchObject({ title: "Pasta", canonicalUrl: null });
    expect(mocks.ai.mock.calls[0][0].prompt.length).toBeLessThan(51_000);
  });

  it.each([null, new Error("AI is down")])("asks for headings when nothing usable is found", async (outcome) => {
    if (outcome) mocks.ai.mockRejectedValue(outcome);
    const result = await paste("Ingredients\n2 eggs\n1 cup flour");
    expect(result).toMatchObject({ status: "not_recipe", recipe: null, fetchStrategy: "pasted_text" });
    expect(result.failureReason).toMatch(/"Ingredients".*"Instructions"/);
    expect(result.attempts[0]?.fetchStrategy).toBe("pasted_text");
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(extractRecipeFromPastedText({ text: "x", sourceUrl: null, householdId: "h", signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
