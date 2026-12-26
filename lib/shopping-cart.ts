import { parseAmountText, parseIngredientLine } from "@/lib/ingredient-parsing";
import { formatIngredientUnit } from "@/lib/ingredient-units";

export type CartIngredientInput = {
  ingredientId: string;
  canonicalIngredientId: string | null;
  canonicalName: string | null;
  originalText: string;
  ingredientText: string | null;
  amountText: string | null;
  amountValue: number | null;
  amountMaxValue: number | null;
  unit: string | null;
  measurements?: Array<{ amountText: string; amountValue: number | null; amountMaxValue: number | null; unit: string }>;
  normalizationStatus: string;
  sourceMeal: { eventId: string; date: string; recipeId: string; recipeTitle: string; recipeImageUrl: string | null };
  alternatives: CartIngredientAlternative[];
};

export type CartIngredientAlternative = {
  alternativeId: string;
  ingredientText: string;
  canonicalIngredientId: string | null;
  canonicalName: string | null;
  normalizationStatus: string;
};

const VOLUME_UNITS = [
  { unit: "cup", teaspoons: 48 },
  { unit: "tablespoon", teaspoons: 3 },
  { unit: "teaspoon", teaspoons: 1 },
] as const;

const VOLUME_TO_TEASPOONS = Object.fromEntries(
  VOLUME_UNITS.map(({ unit, teaspoons }) => [unit, teaspoons]),
) as Record<string, number>;

export type BuiltCartItem = {
  itemId: string;
  /** Ids this row's ingredients used before rows were merged; carries over saved checks and order. */
  legacyItemIds: string[];
  canonicalIngredientId: string | null;
  displayName: string;
  amountText: string | null;
  unit: string | null;
  sourceMeals: CartIngredientInput["sourceMeal"][];
  alternativeOptions: Array<{ canonicalIngredientId: string | null; displayName: string }> | null;
};

type CartQuantity = { amountText: string; amountValue: number | null; amountMaxValue: number | null; unit: string | null };
type CartEntry = {
  ingredientId: string;
  canonicalIngredientId: string | null;
  displayName: string;
  /** Equivalent measurements of one amount, e.g. 1 cup and 120 grams. */
  quantities: CartQuantity[];
  sourceMeal: CartIngredientInput["sourceMeal"];
};

export function buildShoppingCartItems(inputs: CartIngredientInput[]): BuiltCartItem[] {
  const items: BuiltCartItem[] = [];
  const grouped = new Map<string, CartEntry[]>();

  for (const input of inputs) {
    const choices = getAlternativeChoices(input);
    if (choices.length > 1) {
      items.push(buildAlternativeItem(input, choices));
      continue;
    }
    if (choices.length === 0 && input.normalizationStatus === "not_ingredient") continue;

    const entry = toCartEntry(choices.length === 1 ? { ...input, ...choices[0] } : input);
    const key = entry.canonicalIngredientId ? `canonical:${entry.canonicalIngredientId}` : `raw:${normalizeName(entry.displayName)}`;
    const group = grouped.get(key);
    if (group) group.push(entry);
    else grouped.set(key, [entry]);
  }

  for (const [key, entries] of grouped) items.push(...buildGroup(key, entries));
  return items.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Finds a row's saved state, falling back to the ids its ingredients had before rows were merged. */
export function findSavedCartItemState<State extends { checked: boolean; sortPosition: number }>(
  item: Pick<BuiltCartItem, "itemId" | "legacyItemIds">,
  stateByItemId: Map<string, State>,
): { checked: boolean; sortPosition: number } | null {
  const saved = stateByItemId.get(item.itemId);
  if (saved) return saved;

  const legacy = item.legacyItemIds.map((id) => stateByItemId.get(id));
  const known = legacy.filter((state): state is State => Boolean(state));
  if (known.length === 0) return null;
  return {
    checked: known.length === legacy.length && known.every((state) => state.checked),
    sortPosition: Math.min(...known.map((state) => state.sortPosition)),
  };
}

function getAlternativeChoices(input: CartIngredientInput) {
  const choices = new Map<string, Pick<CartIngredientInput, "canonicalIngredientId" | "canonicalName" | "ingredientText">>();
  for (const alternative of input.alternatives) {
    if (alternative.normalizationStatus === "not_ingredient") continue;
    const key = alternative.canonicalIngredientId ?? normalizeName(alternative.ingredientText);
    if (!choices.has(key)) {
      choices.set(key, {
        canonicalIngredientId: alternative.canonicalIngredientId,
        canonicalName: alternative.canonicalName,
        ingredientText: alternative.ingredientText,
      });
    }
  }
  return [...choices.values()];
}

function buildAlternativeItem(input: CartIngredientInput, choices: ReturnType<typeof getAlternativeChoices>): BuiltCartItem {
  const alternativeOptions = choices.map((choice) => ({
    canonicalIngredientId: choice.canonicalIngredientId,
    displayName: choice.canonicalName ?? choice.ingredientText ?? input.originalText,
  }));
  return {
    itemId: `alternative:${input.ingredientId}:${input.sourceMeal.eventId}`,
    legacyItemIds: [],
    canonicalIngredientId: null,
    displayName: alternativeOptions.map((option) => option.displayName).join(" or "),
    ...toDisplayQuantity(resolveQuantities(input).quantities),
    sourceMeals: [input.sourceMeal],
    alternativeOptions,
  };
}

function toCartEntry(input: CartIngredientInput): CartEntry {
  const { quantities, name } = resolveQuantities(input);
  return {
    ingredientId: input.ingredientId,
    canonicalIngredientId: input.canonicalIngredientId,
    displayName: input.canonicalName ?? name,
    quantities,
    sourceMeal: input.sourceMeal,
  };
}

/** Separates the quantity from the name so the list never shows or loses it twice. */
function resolveQuantities(input: CartIngredientInput): { quantities: CartQuantity[]; name: string } {
  const text = input.ingredientText?.trim() || input.originalText.trim();
  const parsed = parseIngredientLine(text);
  const inText = parsed.measurements.length > 0 && parsed.ingredientText
    ? { quantities: parsed.measurements, name: parsed.ingredientText }
    : splitLeadingAmount(text);
  const structured = input.measurements?.length
    ? input.measurements.map((measurement) => ({ ...measurement, unit: measurement.unit || null }))
    : input.amountText
      ? [{ amountText: input.amountText, amountValue: input.amountValue, amountMaxValue: input.amountMaxValue, unit: input.unit || null }]
      : [];

  if (structured.length === 0) return inText;
  return { quantities: structured, name: input.ingredientText?.trim() ? text : inText.name };
}

function splitLeadingAmount(text: string): { quantities: CartQuantity[]; name: string } {
  const match = text.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?\s*[¼½¾⅓⅔⅛⅜⅝⅞]?|[¼½¾⅓⅔⅛⅜⅝⅞])\s+(\p{L}.*|\(.*)$/u);
  if (!match) return { quantities: [], name: text };
  const amountText = match[1]!.trim();
  const amount = parseAmountText(amountText);
  if (amount.amountValue === null) return { quantities: [], name: text };
  return { quantities: [{ amountText, ...amount, unit: null }], name: match[2]! };
}

function normalizeName(name: string) {
  return name.toLowerCase().replace(/\s+/g, " ").replace(/[.,;:\s]+$/, "").trim();
}

function unitKeyOf(quantity: CartQuantity) {
  const unit = quantity.unit ?? "";
  return VOLUME_TO_TEASPOONS[unit] ? "volume" : unit;
}

function isSummable(entry: CartEntry) {
  return entry.quantities.length > 0 && entry.quantities.every((quantity) => quantity.amountValue !== null && quantity.amountMaxValue === null);
}

function buildGroup(key: string, entries: CartEntry[]): BuiltCartItem[] {
  const { canonicalIngredientId, displayName } = entries[0]!;
  const toItem = (itemId: string, members: CartEntry[], quantity: { amountText: string | null; unit: string | null }): BuiltCartItem => ({
    itemId,
    legacyItemIds: [...new Set(members.map((entry) => entry.ingredientId))],
    canonicalIngredientId,
    displayName,
    ...quantity,
    sourceMeals: uniqueSources(members.map((entry) => entry.sourceMeal)),
    alternativeOptions: null,
  });

  const items: BuiltCartItem[] = [];
  const unmeasured = entries.filter((entry) => entry.quantities.length === 0);
  if (unmeasured.length > 0) items.push(toItem(`${key}:unmeasured`, unmeasured, { amountText: null, unit: null }));

  const summable = entries.filter(isSummable);
  if (summable.length > 0) {
    const sharedUnits = [...new Set(summable[0]!.quantities.map(unitKeyOf))]
      .filter((unit) => summable.every((entry) => entry.quantities.some((quantity) => unitKeyOf(quantity) === unit)));

    if (sharedUnits.length > 0) {
      const totals = sharedUnits.map((unit) => sumQuantities(unit, summable.map((entry) => entry.quantities.find((quantity) => unitKeyOf(quantity) === unit)!)));
      items.push(toItem(`${key}:${sharedUnits[0]}`, summable, toDisplayQuantity(totals)));
    } else {
      const byUnit = new Map<string, CartEntry[]>();
      for (const entry of summable) {
        const unit = unitKeyOf(entry.quantities[0]!);
        byUnit.set(unit, [...(byUnit.get(unit) ?? []), entry]);
      }
      for (const [unit, members] of byUnit) {
        items.push(toItem(`${key}:${unit}`, members, sumQuantities(unit, members.map((entry) => entry.quantities[0]!))));
      }
    }
  }

  for (const entry of entries) {
    if (entry.quantities.length === 0 || isSummable(entry)) continue;
    items.push(toItem(`${entry.ingredientId}:${entry.sourceMeal.eventId}`, [entry], toDisplayQuantity(entry.quantities)));
  }
  return items;
}

function sumQuantities(unitKey: string, quantities: CartQuantity[]) {
  if (unitKey !== "volume") {
    return {
      amountText: formatAmount(quantities.reduce((sum, quantity) => sum + quantity.amountValue!, 0)),
      unit: quantities[0]!.unit,
    };
  }
  const teaspoons = quantities.reduce((sum, quantity) => sum + quantity.amountValue! * VOLUME_TO_TEASPOONS[quantity.unit!]!, 0);
  const unit = chooseVolumeUnit(teaspoons, quantities);
  return { amountText: formatAmount(teaspoons / VOLUME_TO_TEASPOONS[unit]!), unit };
}

function toDisplayQuantity(quantities: Array<{ amountText: string | null; unit: string | null }>) {
  if (quantities.length === 1) return { amountText: quantities[0]!.amountText, unit: quantities[0]!.unit };
  return {
    amountText: quantities.map((quantity) => formatCartQuantity(quantity.amountText, quantity.unit)).filter(Boolean).join(" · ") || null,
    unit: null,
  };
}

function chooseVolumeUnit(teaspoons: number, entries: Array<{ unit: string | null }>) {
  // Keep the largest original unit as the floor. This matches recipe scaling:
  // 1/2 cup remains a cup measurement instead of being demoted to 8 tbsp.
  const preferredUnit = VOLUME_UNITS.find((candidate) => entries.some((entry) => entry.unit === candidate.unit))!;

  return VOLUME_UNITS.find(
    (candidate) => candidate.teaspoons >= preferredUnit.teaspoons && teaspoons / candidate.teaspoons >= 1,
  )?.unit ?? preferredUnit.unit;
}

function formatAmount(amount: number) {
  const rounded = Math.round(amount * 1_000_000) / 1_000_000;
  const whole = Math.floor(rounded);
  const fraction = rounded - whole;
  const commonFractions: Array<[number, string]> = [
    [1 / 8, "⅛"],
    [1 / 4, "¼"],
    [1 / 3, "⅓"],
    [3 / 8, "⅜"],
    [1 / 2, "½"],
    [5 / 8, "⅝"],
    [2 / 3, "⅔"],
    [3 / 4, "¾"],
    [7 / 8, "⅞"],
  ];
  const commonFraction = commonFractions.find(([candidate]) => Math.abs(fraction - candidate) < 0.000001);

  if (commonFraction) {
    return whole ? `${whole}${commonFraction[1]}` : commonFraction[1];
  }

  return `${rounded}`;
}

function uniqueSources(sources: CartIngredientInput["sourceMeal"][]) {
  return [...new Map(sources.map((source) => [source.eventId, source])).values()];
}

export function formatCartQuantity(amountText: string | null, unit: string | null) {
  return [amountText, formatIngredientUnit(unit)].filter(Boolean).join(" ");
}
