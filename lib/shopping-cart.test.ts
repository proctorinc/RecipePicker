import { describe, expect, it } from "vitest";
import { buildShoppingCartItems, findSavedCartItemState } from "@/lib/shopping-cart";

const meal = { eventId: "event-1", date: "2026-08-14", recipeId: "recipe-1", recipeTitle: "Dinner", recipeImageUrl: null };
const ingredient = (overrides: Partial<Parameters<typeof buildShoppingCartItems>[0][number]> = {}) => ({
  ingredientId: "ingredient-1", canonicalIngredientId: "salt", canonicalName: "Salt", originalText: "salt", ingredientText: "salt",
  amountText: "1", amountValue: 1, amountMaxValue: null, unit: "teaspoon", normalizationStatus: "confirmed", alternatives: [], sourceMeal: meal, ...overrides,
});

describe("buildShoppingCartItems", () => {
  it("combines duplicate canonical ingredients and compatible volume units", () => {
    const items = buildShoppingCartItems([ingredient(), ingredient({ ingredientId: "ingredient-2", amountValue: 1, unit: "tablespoon", sourceMeal: { ...meal, eventId: "event-2" } })]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ displayName: "Salt", amountText: "1⅓", unit: "tablespoon" });
    expect(items[0]!.sourceMeals).toHaveLength(2);
  });

  it("keeps the largest original volume unit and formats neat fractions", () => {
    const items = buildShoppingCartItems([
      ingredient({ amountText: "1/2", amountValue: 0.5, unit: "cup" }),
      ingredient({ ingredientId: "ingredient-2", amountText: "1/4", amountValue: 0.25, unit: "cup", sourceMeal: { ...meal, eventId: "event-2" } }),
    ]);

    expect(items[0]).toMatchObject({ displayName: "Salt", amountText: "¾", unit: "cup" });
  });

  it("does not demote a half cup to tablespoons", () => {
    const items = buildShoppingCartItems([ingredient({ amountText: "1/2", amountValue: 0.5, unit: "cup" })]);

    expect(items[0]).toMatchObject({ amountText: "½", unit: "cup" });
  });

  it("keeps incompatible units and unreviewed ingredients as separate lines", () => {
    const items = buildShoppingCartItems([ingredient({ unit: "pound" }), ingredient({ ingredientId: "ingredient-2", unit: "ounce" }), ingredient({ ingredientId: "ingredient-3", canonicalIngredientId: null, canonicalName: null, originalText: "a pinch of mystery spice", ingredientText: null, amountText: null, amountValue: null, unit: null })]);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.displayName)).toContain("a pinch of mystery spice");
  });

  it("omits ingredients explicitly marked as not ingredients", () => {
    expect(buildShoppingCartItems([ingredient({ normalizationStatus: "not_ingredient" })])).toEqual([]);
  });

  it("keeps alternatives as one choose-one cart item", () => {
    const items = buildShoppingCartItems([ingredient({
      ingredientId: "choice-1",
      originalText: "1 cup milk or water",
      ingredientText: "milk or water",
      canonicalIngredientId: null,
      canonicalName: null,
      normalizationStatus: "not_ingredient",
      unit: "cup",
      alternatives: [
        { alternativeId: "alternative-1", ingredientText: "milk", canonicalIngredientId: "milk", canonicalName: "Milk", normalizationStatus: "confirmed" },
        { alternativeId: "alternative-2", ingredientText: "water", canonicalIngredientId: "water", canonicalName: "Water", normalizationStatus: "confirmed" },
      ],
    })]);

    expect(items).toEqual([expect.objectContaining({
      displayName: "Milk or Water",
      amountText: "1",
      unit: "cup",
      alternativeOptions: [
        { canonicalIngredientId: "milk", displayName: "Milk" },
        { canonicalIngredientId: "water", displayName: "Water" },
      ],
    })]);
  });

  it("shows equivalent measurements together without converting volume to weight", () => {
    const items = buildShoppingCartItems([ingredient({
      measurements: [
        { amountText: "1", amountValue: 1, amountMaxValue: null, unit: "cup" },
        { amountText: "120", amountValue: 120, amountMaxValue: null, unit: "gram" },
      ],
    })]);
    expect(items).toHaveLength(1);
    expect(items[0]?.amountText).toBe("1 c · 120 g");
  });

  const unmatched = { canonicalIngredientId: null, canonicalName: null, amountText: null, amountValue: null, unit: null };
  const secondMeal = { ...meal, eventId: "event-2", date: "2026-08-15" };

  it("does not repeat the quantity in an unmatched ingredient's name", () => {
    const items = buildShoppingCartItems([
      ingredient({ ...unmatched, originalText: "2 cups flour", ingredientText: "flour", amountText: "2", amountValue: 2, unit: "cup" }),
      ingredient({ ...unmatched, ingredientId: "ingredient-2", originalText: "1 cup Flour", ingredientText: null, sourceMeal: secondMeal }),
    ]);
    expect(items).toEqual([expect.objectContaining({ displayName: "flour", amountText: "3", unit: "cup" })]);
  });

  it("adds up counted ingredients that have no unit", () => {
    const items = buildShoppingCartItems([
      ingredient({ ...unmatched, originalText: "2 eggs", ingredientText: "2 eggs" }),
      ingredient({ ...unmatched, originalText: "2 eggs", ingredientText: "2 eggs", sourceMeal: secondMeal }),
    ]);
    expect(items).toEqual([expect.objectContaining({ displayName: "eggs", amountText: "4", unit: null })]);
    expect(items[0]!.sourceMeals).toHaveLength(2);
  });

  it("lists an ingredient without an amount once", () => {
    const items = buildShoppingCartItems([
      ingredient({ amountText: null, amountValue: null, unit: null }),
      ingredient({ ingredientId: "ingredient-2", amountText: null, amountValue: null, unit: null, sourceMeal: secondMeal }),
    ]);
    expect(items).toEqual([expect.objectContaining({ displayName: "Salt", amountText: null })]);
  });

  it("gives the same recipe on two days unique ids for ranges it cannot add", () => {
    const range = { amountText: "1-2", amountValue: 1, amountMaxValue: 2, unit: "clove" };
    const items = buildShoppingCartItems([ingredient(range), ingredient({ ...range, sourceMeal: secondMeal })]);
    expect(new Set(items.map((item) => item.itemId)).size).toBe(2);
  });

  it("keeps an ingredient when only one alternative is valid", () => {
    const items = buildShoppingCartItems([ingredient({
      ...unmatched, originalText: "1 cup milk or love", ingredientText: "milk or love", amountText: "1", amountValue: 1, unit: "cup", normalizationStatus: "not_ingredient",
      alternatives: [
        { alternativeId: "a", ingredientText: "milk", canonicalIngredientId: "milk", canonicalName: "Milk", normalizationStatus: "confirmed" },
        { alternativeId: "b", ingredientText: "love", canonicalIngredientId: null, canonicalName: null, normalizationStatus: "not_ingredient" },
      ],
    })]);
    expect(items).toEqual([expect.objectContaining({ displayName: "Milk", canonicalIngredientId: "milk", amountText: "1", unit: "cup", alternativeOptions: null })]);
  });

  it("does not change unrelated rows when one ingredient has two measurements", () => {
    const items = buildShoppingCartItems([
      ingredient({ canonicalIngredientId: "flour", canonicalName: "Flour", measurements: [
        { amountText: "1", amountValue: 1, amountMaxValue: null, unit: "cup" },
        { amountText: "120", amountValue: 120, amountMaxValue: null, unit: "gram" },
      ] }),
      ingredient({ ingredientId: "beef-1", canonicalIngredientId: "beef", canonicalName: "Beef", unit: "pound" }),
      ingredient({ ingredientId: "beef-2", canonicalIngredientId: "beef", canonicalName: "Beef", amountText: "8", amountValue: 8, unit: "ounce" }),
    ]);
    expect(items.filter((item) => item.displayName === "Beef").map((item) => [item.amountText, item.unit])).toEqual([["1", "pound"], ["8", "ounce"]]);
  });

  it("carries saved state over from the ids used before merging", () => {
    const item = { itemId: "canonical:salt:unmeasured", legacyItemIds: ["ingredient-1", "ingredient-2"] };
    const checked = { checked: true, sortPosition: 4 };
    expect(findSavedCartItemState(item, new Map([["ingredient-1", checked]]))).toEqual({ checked: false, sortPosition: 4 });
    expect(findSavedCartItemState(item, new Map([["ingredient-1", checked], ["ingredient-2", { checked: true, sortPosition: 2 }]]))).toEqual({ checked: true, sortPosition: 2 });
    expect(findSavedCartItemState(item, new Map([["canonical:salt:unmeasured", checked]]))).toBe(checked);
    expect(findSavedCartItemState(item, new Map())).toBeNull();
  });
});
