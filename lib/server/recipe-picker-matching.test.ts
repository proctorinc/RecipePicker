import { describe, expect, it } from "vitest";

import {
  carryExclusions,
  composeSet,
  containsTerm,
  isNamedIn,
  normalizeText,
  parseMinutes,
  pickByKeywords,
  rankCandidates,
  readPrompt,
  resolveRecipeMinutes,
  violatesExclusion,
  type RecipeCandidate,
} from "@/lib/server/recipe-picker-matching";

function recipe(id: string, title: string, ingredients: string[], extra: Partial<RecipeCandidate> = {}): RecipeCandidate {
  return {
    recipeId: id,
    title,
    siteName: null,
    shortDescription: null,
    cuisine: null,
    categories: [],
    keywords: [],
    minutes: null,
    averageRating: null,
    reviewCount: 0,
    reviewNotes: [],
    updatedAt: "2026-06-06T00:00:00.000Z",
    ingredients,
    ingredientText: ingredients.join(" | "),
    ...extra,
  };
}

const library = [
  recipe("chow", "Easy Chow Mein Recipe | Better Than Takeout Noodles", ["egg noodles", "cabbage", "soy sauce"]),
  recipe("orzo", "Creamy Shrimp Orzo — Easy One-Pot Dinner", ["shrimp", "orzo", "parmesan"], { minutes: 25 }),
  recipe("lemon", "Lemon Chicken and Orzo", ["chicken thighs", "orzo"], { minutes: 30 }),
  recipe("salad", "La Scala Chopped Salad", ["lettuce", "salami", "mozzarella"], { categories: ["Salad", "Healthy"] }),
  recipe("roast", "Slow Roast Chicken", ["whole chicken", "butter"], { minutes: 135 }),
];

function pick(prompt: string, current: string[] = [], active: string | null = null) {
  const reading = readPrompt(prompt);
  const eligible = library.filter((entry) => !violatesExclusion(entry, reading.excludedTerms));
  return pickByKeywords({
    ranked: rankCandidates(eligible, reading),
    reading,
    prompt,
    currentSetRecipeIds: current,
    activeRecipeId: active,
  });
}

describe("reading a prompt", () => {
  it("tells apart new, narrowing and additive requests", () => {
    expect(readPrompt("No I don't like those, give me something lighter").intent).toBe("replace_set");
    expect(readPrompt("Keep these but make it chicken only").intent).toBe("refine_set");
    expect(readPrompt("Add a couple more like the shrimp one").intent).toBe("add_to_set");
  });

  it.each([
    ["No, I said provide one recipe for me to try", 1],
    ["give me 3 quick chicken dinners", 3],
    ["add two more", 2],
    ["show me one", 1],
    ["20 different ideas", 7],
    ["more like the shrimp one", null],
    ["one pot dinners", null],
    ["20-minute dinners", null],
    ["dinners under 30 minutes", null],
    ["5 ingredient dinners", null],
  ])("reads the count in %j", (prompt, expected) => {
    expect(readPrompt(prompt).requestedCount).toBe(expected);
  });

  it.each([
    ["something with no mushrooms please", ["mushrooms"]],
    ["pasta without mushrooms or onions", ["mushrooms", "onions"]],
    ["no mushrooms and make it quick", ["mushrooms"]],
    ["No I don't like those", []],
    ["no more than 30 minutes", []],
    ["not too spicy", []],
    ["I don't want anything with nuts", ["nuts"]],
    ["dairy-free dinner", ["dairy"]],
    ["I'm allergic to eggs", ["eggs"]],
  ])("reads the exclusions in %j", (prompt, expected) => {
    const reading = readPrompt(prompt);
    expect(reading.excludedTerms).toEqual(expected);
    for (const term of expected) expect(reading.wantedTerms).not.toContain(term);
  });

  it("keeps an earlier exclusion until that food is asked for", () => {
    const readings = ["no mushrooms", "something lighter"].map(readPrompt);
    expect(carryExclusions(readings)).toEqual(["mushrooms"]);
    expect(carryExclusions([...readings, readPrompt("mushroom pasta")])).toEqual([]);
  });
});

describe("matching", () => {
  it("matches whole words across case and plurals", () => {
    expect(containsTerm(normalizeText("2 cups Sliced Mushrooms"), "mushroom")).toBe(true);
    expect(containsTerm(normalizeText("1 cup cherry tomato"), "Cherries")).toBe(true);
    expect(containsTerm(normalizeText("1 eggplant"), "egg")).toBe(false);
  });

  it("checks exclusions against title and ingredients, never review notes", () => {
    const eggplant = recipe("a", "Eggplant Bake", ["eggplant"], { reviewNotes: ["no mushrooms next time"] });
    expect(violatesExclusion(eggplant, ["egg", "mushrooms"])).toBe(false);
    expect(violatesExclusion(recipe("b", "Risotto", ["Mushroom"]), ["Mushrooms"])).toBe(true);
    expect(violatesExclusion(recipe("c", "Mystery", []), ["nuts"])).toBe(true);
  });

  it("applies food groups without tripping on lookalikes", () => {
    expect(violatesExclusion(recipe("a", "Bars", ["chopped walnuts"]), ["nuts"])).toBe(true);
    expect(violatesExclusion(recipe("b", "Rice Bowl", ["rice", "butter"]), ["dairy"])).toBe(true);
    expect(violatesExclusion(recipe("c", "Curry", ["1 can coconut milk"]), ["dairy"])).toBe(false);
  });

  it("reads durations and ignores absurd ones", () => {
    expect(parseMinutes("PT1H30M")).toBe(90);
    expect(parseMinutes("1 hr 10 min")).toBe(70);
    expect(parseMinutes("PT-494235H34M15S")).toBeNull();
    expect(resolveRecipeMinutes({ prepTime: "PT15M", cookTime: "PT4H", totalTime: null })).toBe(255);
  });

  it("recognizes a recipe asked for by name", () => {
    expect(isNamedIn(library[0], "how about the chow mein")).toBe(true);
    expect(isNamedIn(library[4], "easy weeknight chicken dinner")).toBe(false);
  });

  it("ranks badly rated recipes below unreviewed ones", () => {
    const ranked = rankCandidates(
      [
        recipe("bad", "Chicken A", ["chicken"], { averageRating: 1, reviewCount: 10 }),
        recipe("new", "Chicken B", ["chicken"]),
        recipe("good", "Chicken C", ["chicken"], { averageRating: 5, reviewCount: 2 }),
      ],
      readPrompt("chicken"),
    );
    expect(ranked.map((entry) => entry.recipe.recipeId)).toEqual(["good", "new", "bad"]);
  });
});

describe("picking without AI", () => {
  it("returns only the recipe asked for by name", () => {
    expect(pick("chow mein")).toEqual(["chow"]);
  });

  it("does not pad and returns nothing when nothing matches", () => {
    expect(pick("salad")).toEqual(["salad"]);
    expect(pick("sushi")).toEqual([]);
  });

  it("honors time limits, counts and exclusions", () => {
    expect(pick("chicken under 45 minutes")).toEqual(["lemon"]);
    expect(pick("give me one recipe with orzo")).toHaveLength(1);
    expect(pick("orzo without shrimp")).toEqual(["lemon"]);
  });

  it("finds similar recipes that are not already shown", () => {
    expect(pick("more like the shrimp one", ["orzo"], "orzo")).toEqual(["lemon"]);
  });
});

describe("composing the set", () => {
  const isEligible = () => true;

  it("makes room for additions when the set is full", () => {
    const current = ["1", "2", "3", "4", "5", "6", "7"];
    const set = composeSet({
      pickedIds: ["8", "9"], pinnedIds: ["3"], currentSetRecipeIds: current,
      intent: "add_to_set", requestedCount: null, isEligible,
    });
    expect(set).toHaveLength(7);
    expect(set.slice(0, 3)).toEqual(["3", "8", "9"]);
  });

  it("shows exactly one recipe when one is asked for", () => {
    expect(composeSet({
      pickedIds: ["1", "2"], pinnedIds: ["3"], currentSetRecipeIds: [],
      intent: "replace_set", requestedCount: 1, isEligible,
    })).toEqual(["1"]);
  });
});
