import { describe, expect, it } from "vitest";

import { composeIngredient, formatScaledIngredient, toEditableIngredient, toSubmittedIngredient, type ScalableIngredient } from "@/lib/ingredient-scaling";

const ingredient = (overrides: Partial<ScalableIngredient> = {}): ScalableIngredient => ({
  originalText: "1 teaspoon vanilla extract",
  amount: "1",
  amountValue: 1,
  amountMaxValue: null,
  unit: "teaspoon",
  parsedText: "vanilla extract",
  notes: null,
  ...overrides,
});

describe("formatScaledIngredient", () => {
  it("uses abbreviated units at the base scale", () => {
    expect(formatScaledIngredient(ingredient({ originalText: "1 teaspoon vanilla" }), 1)).toBe("1 tsp vanilla extract");
  });

  it("scales amounts and promotes teaspoons to tablespoons", () => {
    expect(formatScaledIngredient(ingredient(), 3)).toBe("1 tbsp vanilla extract");
    expect(formatScaledIngredient(ingredient({ amountValue: 2, originalText: "2 tsp vanilla extract" }), 2)).toBe("1⅓ tbsp vanilla extract");
  });

  it("promotes tablespoons to cups and formats common fractions", () => {
    expect(formatScaledIngredient(ingredient({ amountValue: 8, unit: "tablespoon", originalText: "8 tablespoons oil", parsedText: "oil" }), 2)).toBe("1 cup oil");
    expect(formatScaledIngredient(ingredient({ amountValue: 0.5, originalText: "1/2 teaspoon salt", parsedText: "salt" }), 3)).toBe("1½ tsp salt");
    expect(formatScaledIngredient(ingredient({ amountValue: 0.25, unit: "cup", originalText: "1/4 cup milk", parsedText: "milk" }), 2)).toBe("½ cup milk");
  });

  it("scales both values in a range without changing to an inconsistent unit", () => {
    expect(formatScaledIngredient(ingredient({ originalText: "1-2 teaspoons pepper", amount: "1-2", amountMaxValue: 2, parsedText: "pepper" }), 2)).toBe("2–4 tsp pepper");
    expect(formatScaledIngredient(ingredient({ originalText: "1-2 teaspoons pepper", amount: "1-2", amountMaxValue: 2, parsedText: "pepper" }), 3)).toBe("1–2 tbsp pepper");
  });

  it("keeps precise decimals, non-volume units, notes, and unparseable lines safe", () => {
    expect(formatScaledIngredient(ingredient({ originalText: "0.2 pound mushrooms", amountValue: 0.2, unit: "pound", parsedText: "mushrooms" }), 3)).toBe("0.6 lb mushrooms");
    expect(formatScaledIngredient(ingredient({ originalText: "1 clove garlic, minced", unit: "clove", parsedText: "garlic", notes: "minced" }), 2)).toBe("2 cloves garlic, minced");
    expect(formatScaledIngredient(ingredient({ originalText: "Salt, to taste", amountValue: null, amount: null, unit: null, parsedText: "Salt", notes: "to taste" }), 3)).toBe("Salt, to taste");
  });

  it("scales every explicit equivalent measurement without converting between volume and mass", () => {
    expect(formatScaledIngredient(ingredient({
      measurements: [
        { amountText: "1", amountValue: 1, amountMaxValue: null, unit: "cup" },
        { amountText: "120", amountValue: 120, amountMaxValue: null, unit: "gram" },
      ],
    }), 2)).toBe("2 cups · 240 g vanilla extract");
  });
});

const textOnly = (originalText: string, parsedText: string | null = originalText, notes: string | null = null) =>
  ingredient({ originalText, parsedText, notes, measurements: [], amount: null, amountValue: null, unit: null });

describe("scaling ingredients without a stored unit", () => {
  it.each([
    ["2 eggs", 2, "4 eggs"],
    ["2 eggs", 1, "2 eggs"],
    ["2 large eggs, beaten", 3, "6 large eggs, beaten"],
    ["1/2 onion", 3, "1½ onion"],
    ["1½ onions", 2, "3 onions"],
    ["2-3 carrots", 2, "4–6 carrots"],
    ["2 to 3 carrots", 2, "4–6 carrots"],
    ["2–3 carrots", 3, "6–9 carrots"],
    ["1 (14 oz) tin tomatoes", 2, "2 (14 oz) tin tomatoes"],
    ["400g flour", 2, "800 g flour"],
    ["1½ cups flour", 2, "3 cups flour"],
  ] as const)("scales %s at %d× to %s", (line, multiplier, expected) => {
    expect(formatScaledIngredient(textOnly(line), multiplier)).toBe(expected);
  });

  it.each([
    "Salt, to taste",
    "2% milk",
    "7-Up",
    "5 spice powder",
    "00 flour",
    "Juice of 1 lemon",
    "1 lemon or 2 limes",
    "3 eggs plus 1 yolk",
    "1 cup plus 2 tbsp flour",
    "400g/14oz tomatoes",
  ])("leaves %s unchanged", (line) => {
    expect(formatScaledIngredient(textOnly(line), 3)).toBe(line);
  });

  it("uses a stored amount that has no unit", () => {
    expect(formatScaledIngredient(ingredient({ originalText: "2 eggs", measurements: [], amount: "2", amountValue: 2, unit: null, parsedText: "eggs" }), 3)).toBe("6 eggs");
  });
});

describe("kitchen-friendly rounding", () => {
  const scaled = (amountValue: number, unit: string, multiplier: 1 | 2 | 3) =>
    formatScaledIngredient(ingredient({ measurements: [{ amountText: String(amountValue), amountValue, amountMaxValue: null, unit }], parsedText: "x" }), multiplier);

  it("rounds to amounts people can measure", () => {
    expect(scaled(8.5, "tablespoon", 2)).toBe("17 tbsp x");
    expect(scaled(0.3, "cup", 3)).toBe("⅞ cup x");
    expect(scaled(0.33, "cup", 2)).toBe("⅔ cup x");
    expect(scaled(0.333, "cup", 3)).toBe("1 cup x");
    expect(scaled(28.35, "gram", 3)).toBe("85.1 g x");
    expect(scaled(113.4, "gram", 3)).toBe("340 g x");
  });
});

describe("editing ingredients", () => {
  const roundTrip = (value: ScalableIngredient) => composeIngredient(toEditableIngredient(value));

  it("offers a unit-less quantity as an amount and keeps it when saved", () => {
    const eggs = textOnly("2 eggs, beaten", "2 eggs", "beaten");
    expect(toEditableIngredient(eggs)).toMatchObject({ measurements: [{ amountText: "2", unit: "" }], ingredientText: "eggs", notes: "beaten" });
    expect(roundTrip(eggs)).toMatchObject({ measurements: [{ amountText: "2", unit: "" }], ingredientText: "eggs", notes: "beaten", originalText: "2 eggs, beaten" });
  });

  it("submits an unedited ingredient without moving its quantity", () => {
    expect(toSubmittedIngredient(textOnly("2 eggs, beaten", "2 eggs", "beaten"))).toEqual({ measurements: [], ingredientText: "2 eggs", notes: "beaten", originalText: "2 eggs, beaten" });
    expect(toSubmittedIngredient(textOnly("a handful of basil", null))).toMatchObject({ measurements: [], ingredientText: "a handful of basil" });
  });

  it("recovers a quantity that only survives elsewhere", () => {
    expect(roundTrip(textOnly("2 eggs", "eggs")).originalText).toBe("2 eggs");
    expect(roundTrip(ingredient({ originalText: "eggs", measurements: [], amount: "2", amountValue: 2, unit: null, parsedText: "eggs" })).originalText).toBe("2 eggs");
    expect(roundTrip(textOnly("2 cups flour, sifted", null, "sifted"))).toMatchObject({ measurements: [{ amountText: "2", unit: "cup" }], ingredientText: "flour", notes: "sifted" });
  });

  it("keeps complete measurements and never drops incomplete ones", () => {
    const amount = { amountText: "1", amountValue: 1, amountMaxValue: null };
    expect(composeIngredient({ measurements: [{ ...amount, unit: "cup" }, { ...amount, unit: "" }], ingredientText: "flour", notes: null }))
      .toMatchObject({ measurements: [{ unit: "cup" }], originalText: "1 cup 1 flour" });
    expect(composeIngredient({ measurements: [{ ...amount, amountText: "", unit: "pinch" }], ingredientText: "salt", notes: null }).originalText).toBe("pinch salt");
  });

  it("leaves text without an amount alone", () => {
    expect(roundTrip(textOnly("Salt, to taste", "Salt", "to taste")).originalText).toBe("Salt, to taste");
  });
});
