import type { RecipePickerIntent } from "@/types/recipe-picker";

export const MAX_SET_SIZE = 7;
export const MAX_AI_CANDIDATES = 36;
const LOW_RATING = 3;
const MAX_PLAUSIBLE_MINUTES = 72 * 60;

export type RecipeCandidate = {
  recipeId: string;
  title: string;
  siteName: string | null;
  shortDescription: string | null;
  cuisine: string | null;
  categories: string[];
  keywords: string[];
  minutes: number | null;
  averageRating: number | null;
  reviewCount: number;
  reviewNotes: string[];
  updatedAt: string;
  /** Short display names, in recipe order. */
  ingredients: string[];
  /** Everything known about the ingredients: original lines, canonical names and their parents. */
  ingredientText: string;
};

export type PromptReading = {
  intent: RecipePickerIntent;
  wantedTerms: string[];
  excludedTerms: string[];
  maxMinutes: number | null;
  requestedCount: number | null;
  prefersHighlyRated: boolean;
  wantsSimilar: boolean;
};

export type RankedCandidate = {
  recipe: RecipeCandidate;
  matchScore: number;
  score: number;
  reasons: string[];
};

const STOP_WORDS = new Set(
  (
    "a about actually add all also am an and another any anything are as at be best but can cook could couple day dinner dish " +
    "dishes do don dont eat else every few find food for from get give go good got great had has have highest i idea ideas if in instead " +
    "into is it just keep kitchen kind less let like ll look looking loved m made make making many maybe me meal meals mix more most my " +
    "need new nice no not of ok okay on one ones only option options or other our out over please rated rating really recipe recipes " +
    "review reviews s said same saved show similar some something star stars suggest suggestion suggestions t tell than thanks that the " +
    "them then there these they thing things this those to today tomorrow tonight too top toss try us use using ve very want " +
    "was we week weeknight well what whatever when which will with without would yes you your " +
    "different swap replace narrow under minute minutes min mins hour hours half favorite favorites favourite favourites " +
    "surprise random hungry tasty delicious yummy family " +
    "two three four five six seven eight nine ten"
  ).split(" "),
);

/** Mood words people use, and the recipe words that stand for them. */
const DESCRIPTORS: Record<string, string[]> = {
  light: ["light", "healthy", "salad", "fresh"],
  lighter: ["light", "healthy", "salad", "fresh"],
  healthier: ["healthy", "light", "salad"],
  cozy: ["cozy", "comfort", "soup", "stew", "casserole", "creamy"],
  coziest: ["cozy", "comfort", "soup", "stew", "casserole", "creamy"],
  comforting: ["comfort", "cozy", "casserole"],
  spicier: ["spicy", "chili"],
  easier: ["easy", "simple"],
  seafood: ["seafood", "fish", "shrimp", "salmon", "tuna", "cod", "crab"],
};

const QUICK = /\b(quick|quicker|quickest|fast|faster|fastest|speedy)\b/;

const MEATS = [
  "meat", "beef", "steak", "pork", "ham", "bacon", "sausage", "chorizo", "pepperoni", "prosciutto", "salami", "lamb", "veal",
  "chicken", "turkey", "duck", "venison", "meatball", "brisket",
];
const SHELLFISH = ["shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel", "oyster", "scallop"];
const FISH = ["fish", "salmon", "tuna", "cod", "tilapia", "halibut", "trout", "anchovy", "sardine", "mackerel"];
const DAIRY = [
  "dairy", "milk", "butter", "cheese", "cream", "yogurt", "yoghurt", "buttermilk", "ghee", "parmesan", "mozzarella", "cheddar",
  "feta", "ricotta", "mascarpone", "half and half", "creme fraiche",
];
const TREE_NUTS = ["nut", "almond", "walnut", "pecan", "cashew", "pistachio", "hazelnut", "macadamia", "pine nut"];

/** A whole food group must rule out its members, not just recipes that spell out the group's name. */
const FOOD_GROUPS: Record<string, string[]> = {
  meat: MEATS,
  poultry: ["poultry", "chicken", "turkey", "duck"],
  seafood: ["seafood", ...FISH, ...SHELLFISH],
  shellfish: SHELLFISH,
  fish: FISH,
  dairy: DAIRY,
  lactose: DAIRY,
  nut: [...TREE_NUTS, "peanut"],
  "tree nut": TREE_NUTS,
  gluten: [
    "gluten", "flour", "wheat", "bread", "breadcrumb", "panko", "pasta", "spaghetti", "noodle", "orzo", "couscous", "tortellini",
    "macaroni", "penne", "lasagna", "barley", "rye", "soy sauce", "hoisin", "cracker",
  ],
  egg: ["egg", "mayonnaise", "mayo"],
};

const DIETS: Array<[RegExp, string[]]> = [
  [/\bvegan\b/, ["meat", "seafood", "dairy", "egg", "honey", "gelatin"]],
  [/\bvegetarian|\bveggie only|\bmeatless\b/, ["meat", "seafood", "gelatin"]],
  [/\bpescatarian\b/, ["meat"]],
];

/** Ingredients whose name contains an excluded word but which are not that food. */
const LOOKALIKES: Array<[Set<string>, RegExp]> = [
  [
    new Set(DAIRY),
    / (?:(?:coconut|almond|oat|soy|cashew|rice|vegan|plant based|dairi free|non dairi) (?:milk|cream|butter|yogurt|cheese)|(?:peanut|nut|apple|cocoa|sunflower) butter|butter (?:lettuce|bean)|cream of tartar) /g,
  ],
  [new Set(FOOD_GROUPS.gluten), / (?:(?:almond|coconut|rice|oat|corn|tapioca|chickpea) (?:flour|noodle)|gluten free \w+(?: flour)?) /g],
];

/** Lowercases and singularizes into space-delimited words; "|" separates fields so phrases cannot span two. */
export function normalizeText(value: string) {
  const words = value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/[|\n]+/g, " | ")
    .split(/[^a-z0-9|]+/)
    .filter(Boolean)
    .map(singularize);
  return ` ${words.join(" ")} `;
}

/** Reduces singular and plural spellings to the same form; the result is only for comparing. */
function singularize(word: string) {
  if (word.length < 4) return word;
  if (word.endsWith("ies")) return word.slice(0, -2);
  if (word.endsWith("ie")) return word.slice(0, -1);
  if (word.endsWith("y")) return `${word.slice(0, -1)}i`;
  if (/(?:oes|ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (/(?:ss|us|is)$/.test(word)) return word;
  return word.endsWith("s") ? word.slice(0, -1) : word;
}

/** `text` must already be normalized. */
export function containsTerm(text: string, term: string) {
  const normalized = normalizeText(term);
  return normalized.trim().length > 0 && text.includes(normalized);
}

const normalizedGroups = new Map(
  Object.entries(FOOD_GROUPS).map(([name, members]) => [normalizeText(name).trim(), members]),
);

export function violatesExclusion(recipe: RecipeCandidate, excludedTerms: string[]) {
  if (excludedTerms.length === 0) return false;
  if (recipe.ingredients.length === 0) return true;

  const text = normalizeText(`${recipe.title} | ${recipe.ingredientText}`);
  return excludedTerms.some((term) => {
    const members = normalizedGroups.get(normalizeText(term).trim()) ?? [term];
    return members.some((member) => {
      const lookalikes = LOOKALIKES.find(([foods]) => foods.has(member))?.[1];
      return containsTerm(lookalikes ? text.replace(lookalikes, "  ") : text, member);
    });
  });
}

const EXCLUSION =
  /\b(?:without|excluding|except|avoid|avoiding|hate|hates|allergic to|allergy to|cannot have|cant have|cannot eat|cant eat|dont want|dont like|doesnt like|not|no|skip)\s+(?=([a-z][a-z\s,-]*))/g;
const EXCLUSION_FILLERS = /^(?:(?:any|more|the|a|an|of|all|have|has|too|much|to|eat|use|using|with|fan|anything|something|recipes?|dishes|meals?|contain|containing|include|including)\s+)+/;
const EXCLUSION_STOP = /\b(?:but|please|with|without|no|not|except|that|which|instead|because|since|so|just|only|make|give|show|find|add|keep|for|in|on|tonight|this|recipes?|dish(?:es)?|meals?|dinners?|options?|i|im|we|id)\b/;
const NOT_A_FOOD = new Set(
  (
    "i it that this those these them thanks thank one ones idea ideas problem matter preference longer need really sure way " +
    "worries just what as so too very yet much many me my we you like good quick easy healthy spicy new same different " +
    "than cook bake feeling feel hungry"
  ).split(" "),
);

function readExcludedTerms(prompt: string) {
  const text = prompt.toLowerCase().replace(/['’]/g, "");
  const terms: string[] = [];

  for (const [pattern, foods] of DIETS) {
    if (pattern.test(text)) terms.push(...foods);
  }
  for (const match of text.matchAll(/\b((?:tree )?[a-z]+)[\s-](?:free|intolerant|allergy)\b/g)) {
    if (!NOT_A_FOOD.has(match[1])) terms.push(match[1]);
  }
  for (const match of text.matchAll(EXCLUSION)) {
    const clause = match[1].replace(EXCLUSION_FILLERS, "").split(EXCLUSION_STOP)[0];
    for (const [index, part] of clause.split(/,|\band\b|\bor\b|\bnor\b/).entries()) {
      const term = part.trim().replace(/^no\s+/, "").replace(EXCLUSION_FILLERS, "").trim();
      const words = term.split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      // Later list items only count while they still look like foods: "no nuts, eggs or make it quick".
      const isFood =
        words.length <= 3 &&
        !words.some((word) => NOT_A_FOOD.has(word) || word in DESCRIPTORS || QUICK.test(word));
      if (!isFood || (index > 0 && words.length > 2)) break;
      terms.push(term);
    }
  }

  return uniqueStrings(terms);
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, single: 1, two: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const NUMBER = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join("|")})`;
const COUNT_PATTERNS = [
  new RegExp(
    `\\b${NUMBER}(?!\\s*-)\\s+(?!(?:pot|pan|skillet|bowl|sheet|dish|minute|min|hour|ingredient|star|step)s?\\b)(?:of\\s+)?(?:[a-z]+\\s+){0,3}?(?:recipe|idea|option|dish|dishes|meal|dinner|lunch|lunches|breakfast|dessert|suggestion|pick)s?\\b`,
  ),
  new RegExp(`\\b${NUMBER}\\s+more\\b`),
  new RegExp(`\\b(?:just|only|give me|show me|pick|need|want|top|best|add)\\s+(?:a\\s+|me\\s+)?${NUMBER}(?:\\s+(?:more|others?|please|for|to|that|with)\\b|\\s*[.!?]?$)`),
];

function readRequestedCount(text: string) {
  for (const pattern of COUNT_PATTERNS) {
    const value = text.match(pattern)?.[1];
    if (value) {
      const count = NUMBER_WORDS[value] ?? Number.parseInt(value, 10);
      return count > 0 ? Math.min(count, MAX_SET_SIZE) : null;
    }
  }
  return null;
}

function readMaxMinutes(text: string) {
  if (/\bhalf (?:an |a )?hour\b/.test(text)) return 30;
  if (/\b(?:under|within|less than|in) an hour\b/.test(text)) return 60;
  const hours = text.match(/\b(\d+(?:\.\d+)?)[\s-]*(?:hours?|hrs?)\b/);
  if (hours) return Math.round(Number(hours[1]) * 60);
  const minutes = text.match(/\b(\d{1,3})[\s-]*(?:minutes?|mins?)\b/);
  return minutes ? Number(minutes[1]) : null;
}

export function readPrompt(prompt: string): PromptReading {
  const text = prompt.trim().toLowerCase().replace(/['’]/g, "");
  const excludedTerms = readExcludedTerms(prompt);
  const excludedWords = new Set(
    excludedTerms.flatMap((term) => normalizeText(term).trim().split(" ")),
  );
  const wantedTerms = uniqueStrings(
    text
      .split(/[^a-z]+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word) && !["free", "intolerant"].includes(word))
      .filter((word) => !excludedWords.has(normalizeText(word).trim()))
      .filter((word) => !/^(?:vegan|vegetarian|pescatarian|meatless|allerg|hate|avoid|exclud|except|skip)/.test(word)),
  ).slice(0, 12);

  return {
    intent: /\b(?:add|also|another|more like|couple more|few more)\b/.test(text)
      ? "add_to_set"
      : /\b(?:dont like|different|instead|replace|swap|else)\b/.test(text)
        ? "replace_set"
        : /\b(?:keep|narrow|only|these|of those|lighter|quicker|faster|make it)\b/.test(text)
          ? "refine_set"
          : "replace_set",
    wantedTerms,
    excludedTerms,
    maxMinutes: readMaxMinutes(text) ?? (QUICK.test(text) ? 30 : null),
    requestedCount: readRequestedCount(text),
    prefersHighlyRated:
      /\b(?:best|top|highest|most)[\s-]*(?:rated|reviewed|loved)\b|\bfavou?rites?\b|\b(?:i|we) (?:really )?(?:like|love)d?\b|\bgo[\s-]to\b/.test(text),
    wantsSimilar: /\b(?:more like|similar|like (?:the|this|that))\b/.test(text),
  };
}

/** Exclusions stated earlier in a chat (an allergy, say) hold until the person asks for that food. */
export function carryExclusions(readings: PromptReading[]) {
  let excluded: string[] = [];
  for (const reading of readings) {
    excluded = uniqueStrings([
      ...excluded.filter(
        (term) => !reading.wantedTerms.some((wanted) => normalizeText(wanted) === normalizeText(term)),
      ),
      ...reading.excludedTerms,
    ]);
  }
  return excluded;
}

/** Reads ISO durations ("PT1H30M") and text ("1 hr 30 min"); null for missing or absurd values. */
export function parseMinutes(value: string | null | undefined) {
  if (!value) return null;
  const iso = value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/i);
  const minutes = iso
    ? Number(iso[1] ?? 0) * 1440 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0)
    : Number(value.match(/(\d+)\s*(?:hours?|hrs?|h)\b/i)?.[1] ?? 0) * 60 +
      Number(value.match(/(\d+)\s*(?:minutes?|mins?|m)\b/i)?.[1] ?? 0);
  return minutes > 0 && minutes <= MAX_PLAUSIBLE_MINUTES ? minutes : null;
}

export function resolveRecipeMinutes(times: {
  prepTime: string | null;
  cookTime: string | null;
  totalTime: string | null;
}) {
  const total = parseMinutes(times.totalTime);
  if (total) return total;
  const parts = [parseMinutes(times.prepTime), parseMinutes(times.cookTime)];
  return parts.some(Boolean) ? (parts[0] ?? 0) + (parts[1] ?? 0) : null;
}

const GENERIC_TITLE_WORDS = new Set(
  normalizeText(
    "a an and the with in of for my our best easy quick simple homemade famous delicious perfect ultimate recipe dinner",
  ).trim().split(" "),
);

function distinctiveWords(value: string) {
  return normalizeText(value).trim().split(" ").filter((word) => word && !GENERIC_TITLE_WORDS.has(word));
}

/** True when the prompt asks for this recipe by name, ignoring the filler that pin titles collect. */
export function isNamedIn(recipe: RecipeCandidate, prompt: string) {
  const name = recipe.title.split(/\s[|–—-]\s|:/)[0];
  const words = distinctiveWords(name);
  if (words.length >= 2 || (words.length === 1 && !name.trim().includes(" "))) {
    if (` ${distinctiveWords(prompt).join(" ")} `.includes(` ${words.join(" ")} `)) return true;
  }

  const { wantedTerms } = readPrompt(prompt);
  const title = normalizeText(recipe.title);
  return wantedTerms.length >= 2 && wantedTerms.every((term) => containsTerm(title, term));
}

export function isPoorlyRated(recipe: RecipeCandidate) {
  return recipe.averageRating !== null && recipe.averageRating < LOW_RATING;
}

export function rankCandidates(
  recipes: RecipeCandidate[],
  reading: PromptReading,
  extraTerms: string[] = [],
): RankedCandidate[] {
  return recipes
    .map((recipe) => scoreCandidate(recipe, reading, extraTerms))
    .sort(
      (left, right) =>
        right.score - left.score ||
        (right.recipe.averageRating ?? 0) - (left.recipe.averageRating ?? 0) ||
        right.recipe.updatedAt.localeCompare(left.recipe.updatedAt),
    );
}

function scoreCandidate(
  recipe: RecipeCandidate,
  reading: PromptReading,
  extraTerms: string[],
): RankedCandidate {
  const title = normalizeText(recipe.title);
  const ingredients = normalizeText(recipe.ingredientText);
  const labels = normalizeText([recipe.cuisine, ...recipe.categories, ...recipe.keywords].join(" | "));
  const description = normalizeText(recipe.shortDescription ?? "");
  const notes = normalizeText(recipe.reviewNotes.join(" | "));
  const reasons: string[] = [];

  const scoreTerm = (term: string): [number, string] => {
    if (containsTerm(title, term)) return [5, `Title matches ${term}`];
    if (containsTerm(ingredients, term)) return [4, `Includes ${term}`];
    if (containsTerm(labels, term)) return [3, `Matches ${term}`];
    if (containsTerm(notes, term)) return [3, `Reviews mention ${term}`];
    return containsTerm(description, term) ? [2, `Mentions ${term}`] : [0, ""];
  };

  let matchScore = 0;
  for (const term of reading.wantedTerms) {
    const options = [term, ...(DESCRIPTORS[term] ?? [])].map(scoreTerm);
    const [score, reason] = options.reduce((best, option) => (option[0] > best[0] ? option : best));
    if (score > 0) {
      matchScore += score;
      reasons.push(reason);
    }
  }

  if (reading.maxMinutes && recipe.minutes) {
    if (recipe.minutes <= reading.maxMinutes) {
      matchScore += 3;
      reasons.push(`Ready in ${recipe.minutes} minutes`);
    } else {
      matchScore -= 4;
    }
  }

  let score = matchScore + 0.4 * extraTerms.reduce((sum, term) => sum + scoreTerm(term)[0], 0);
  if (recipe.averageRating !== null) {
    const weight = reading.prefersHighlyRated ? 3 : 0.5;
    score += (recipe.averageRating - LOW_RATING) * weight * (Math.min(recipe.reviewCount, 3) / 3);
    if (reading.prefersHighlyRated && recipe.averageRating > LOW_RATING) {
      reasons.push(`Rated ${recipe.averageRating.toFixed(1)} stars by your kitchen`);
    }
  }

  return { recipe, matchScore, score, reasons: uniqueStrings(reasons).slice(0, 3) };
}

/** Picks without AI. Returns nothing rather than recipes that do not match. */
export function pickByKeywords(args: {
  ranked: RankedCandidate[];
  reading: PromptReading;
  prompt: string;
  currentSetRecipeIds: string[];
  activeRecipeId: string | null;
}): string[] {
  const { reading } = args;
  const limit = reading.requestedCount ?? MAX_SET_SIZE;
  const current = new Set(args.currentSetRecipeIds);

  if (reading.wantsSimilar) {
    const shown = args.ranked.filter(({ recipe }) => current.has(recipe.recipeId));
    const reference =
      args.ranked.find(({ recipe }) => isNamedIn(recipe, args.prompt)) ??
      shown.find(({ matchScore }) => matchScore > 0) ??
      shown.find(({ recipe }) => recipe.recipeId === args.activeRecipeId);
    if (reference) {
      const terms = uniqueStrings([
        ...normalizeText(reference.recipe.title).trim().split(" "),
        reference.recipe.cuisine,
      ]).filter((term) => term.length > 2 && !STOP_WORDS.has(term) && !GENERIC_TITLE_WORDS.has(term));
      const others = args.ranked
        .map(({ recipe }) => recipe)
        .filter((recipe) => recipe.recipeId !== reference.recipe.recipeId && !current.has(recipe.recipeId));
      return rankCandidates(others, { ...reading, wantedTerms: terms })
        .filter(({ matchScore }) => matchScore >= 4)
        .slice(0, limit)
        .map(({ recipe }) => recipe.recipeId);
    }
  } else {
    const named = args.ranked.filter(({ recipe }) => isNamedIn(recipe, args.prompt));
    if (named.length > 0 && !reading.requestedCount) {
      return named.slice(0, limit).map(({ recipe }) => recipe.recipeId);
    }
  }

  let pool = args.ranked;
  if (reading.intent === "refine_set" && current.size > 0) {
    pool = pool.filter(({ recipe }) => current.has(recipe.recipeId));
  } else if (reading.intent === "add_to_set") {
    pool = pool.filter(({ recipe }) => !current.has(recipe.recipeId));
  }
  if (reading.maxMinutes) {
    pool = pool.filter(({ recipe }) => !recipe.minutes || recipe.minutes <= reading.maxMinutes!);
  }

  if (reading.wantedTerms.length > 0 || reading.maxMinutes) {
    const best = Math.max(0, ...pool.map(({ matchScore }) => matchScore));
    pool = pool.filter(({ matchScore }) => matchScore > 0 && matchScore >= best / 2);
  } else if (reading.prefersHighlyRated) {
    pool = pool.filter(({ recipe }) => recipe.averageRating !== null);
  }

  return pool.slice(0, limit).map(({ recipe }) => recipe.recipeId);
}

/** Merges the new picks with what stays on screen: pinned recipes, and the current set when adding. */
export function composeSet(args: {
  pickedIds: string[];
  pinnedIds: string[];
  currentSetRecipeIds: string[];
  intent: RecipePickerIntent;
  requestedCount: number | null;
  isEligible: (recipeId: string) => boolean;
}) {
  const eligible = (ids: string[]) => ids.filter(args.isEligible);
  const picked = uniqueStrings(eligible(args.pickedIds)).slice(0, args.requestedCount ?? MAX_SET_SIZE);

  if (args.intent === "add_to_set") {
    return uniqueStrings([
      ...eligible(args.pinnedIds).slice(0, MAX_SET_SIZE - picked.length),
      ...picked,
      ...eligible(args.currentSetRecipeIds),
    ]).slice(0, MAX_SET_SIZE);
  }
  if (args.requestedCount) return picked;
  return uniqueStrings([...picked, ...eligible(args.pinnedIds)]).slice(0, MAX_SET_SIZE);
}

export function uniqueStrings(values: Array<string | null | undefined>) {
  return [
    ...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))),
  ];
}
