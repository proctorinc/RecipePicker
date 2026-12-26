import {
  formatIngredientMeasurements,
  parseAmountText,
  parseIngredientLine,
  type IngredientMeasurement,
} from "@/lib/ingredient-parsing";
import { formatIngredientUnit, normalizeIngredientUnit } from "@/lib/ingredient-units";

export type ScalableIngredient = {
  originalText: string;
  measurements?: Array<{
    amountText: string;
    amountValue: number | null;
    amountMaxValue: number | null;
    unit: string;
  }>;
  amount: string | null;
  amountValue: number | null;
  amountMaxValue: number | null;
  unit: string | null;
  parsedText: string | null;
  notes: string | null;
};

const VOLUME_UNITS = [
  { unit: "cup", teaspoons: 48 },
  { unit: "tablespoon", teaspoons: 3 },
  { unit: "teaspoon", teaspoons: 1 },
] as const;

const UNIT_LABELS: Record<string, { singular: string; plural: string }> = {
  cup: { singular: "cup", plural: "cups" },
  tablespoon: { singular: "tablespoon", plural: "tablespoons" },
  teaspoon: { singular: "teaspoon", plural: "teaspoons" },
  pound: { singular: "pound", plural: "pounds" },
  ounce: { singular: "ounce", plural: "ounces" },
  clove: { singular: "clove", plural: "cloves" },
  can: { singular: "can", plural: "cans" },
  gram: { singular: "gram", plural: "grams" },
  kilogram: { singular: "kilogram", plural: "kilograms" },
  milliliter: { singular: "milliliter", plural: "milliliters" },
  liter: { singular: "liter", plural: "liters" },
  quart: { singular: "quart", plural: "quarts" },
  pint: { singular: "pint", plural: "pints" },
  package: { singular: "package", plural: "packages" },
  pinch: { singular: "pinch", plural: "pinches" },
};

export function formatScaledIngredient(
  ingredient: ScalableIngredient,
  multiplier: 1 | 2 | 3,
) {
  const parts = formatScaledIngredientParts(ingredient, multiplier);
  return [parts.amount, parts.description].filter(Boolean).join(" ");
}

export function formatScaledIngredientParts(
  ingredient: ScalableIngredient,
  multiplier: 1 | 2 | 3,
) {
  const measurements = getStoredMeasurements(ingredient);
  if (ingredient.parsedText && measurements.length > 0) {
    return {
      amount: formatScaledMeasurements(measurements, multiplier),
      description: joinNotes(ingredient.parsedText, ingredient.notes),
    };
  }

  const leading = splitLeadingAmount(ingredient.originalText);
  if (!leading) return { amount: null, description: ingredient.originalText };
  return {
    amount: formatScaledMeasurements(leading.measurements, multiplier),
    description: leading.text,
  };
}

export type EditableIngredient = {
  /** Amounts without a unit ("2 eggs") are kept with an empty unit. */
  measurements: IngredientMeasurement[];
  ingredientText: string;
  notes: string | null;
};

/** Splits an ingredient into editable fields without dropping its quantity. */
export function toEditableIngredient(ingredient: ScalableIngredient): EditableIngredient {
  const text = ingredient.parsedText?.trim() ?? "";
  const notes = ingredient.notes?.trim() || null;
  const measurements = getStoredMeasurements(ingredient);
  if (text && measurements.length > 0) return { measurements, ingredientText: text, notes };

  const fromText = splitLeadingAmount(text);
  if (fromText) return { measurements: fromText.measurements, ingredientText: fromText.text, notes };

  const originalText = ingredient.originalText.trim();
  if (text) {
    return { measurements: splitLeadingAmount(originalText)?.measurements ?? [], ingredientText: text, notes };
  }

  const suffix = notes ? `, ${notes}` : "";
  const line = suffix && originalText.endsWith(suffix) ? originalText.slice(0, -suffix.length) : originalText;
  const fromLine = splitLeadingAmount(line);
  return { measurements: fromLine?.measurements ?? [], ingredientText: fromLine?.text ?? line, notes };
}

/**
 * Rebuilds the values that get saved. A single amount can be stored without a
 * unit ("2 eggs"); any other incomplete measurement stays in the ingredient text.
 */
export function composeIngredient({ measurements, ingredientText, notes }: EditableIngredient) {
  const filled = measurements.filter(({ amountText, unit }) => amountText.trim() || unit.trim());
  const isStorable = ({ amountText, unit }: IngredientMeasurement) =>
    Boolean(amountText.trim() && (unit.trim() || filled.length === 1));
  const complete = filled.filter(isStorable);
  const incomplete = filled.filter((measurement) => !isStorable(measurement));
  const text = [
    ...incomplete.map(({ amountText, unit }) => [amountText.trim(), unit.trim()].filter(Boolean).join(" ")),
    ingredientText.trim(),
  ].filter(Boolean).join(" ");

  return {
    measurements: complete,
    ingredientText: text,
    notes: notes?.trim() || null,
    originalText: joinNotes(
      [formatIngredientMeasurements(complete), text].filter(Boolean).join(" "),
      notes?.trim() || null,
    ),
  };
}

/** The values to save for an ingredient, whether or not it was edited. */
export function toSubmittedIngredient(ingredient: ScalableIngredient) {
  const text = ingredient.parsedText?.trim() ?? "";
  const amountIsInText = getStoredMeasurements(ingredient).length === 0 && splitLeadingAmount(text) !== null;
  return composeIngredient(
    amountIsInText
      ? { measurements: [], ingredientText: text, notes: ingredient.notes }
      : toEditableIngredient(ingredient),
  );
}

function joinNotes(text: string, notes: string | null) {
  return notes ? `${text}, ${notes}` : text;
}

function getStoredMeasurements(ingredient: ScalableIngredient): IngredientMeasurement[] {
  if (ingredient.measurements?.length) return ingredient.measurements;
  if (ingredient.amount === null || (ingredient.unit === null && ingredient.amountValue === null)) return [];
  return [{
    amountText: ingredient.amount,
    amountValue: ingredient.amountValue,
    amountMaxValue: ingredient.amountMaxValue,
    unit: ingredient.unit ?? "",
  }];
}

const FRACTION_CHARACTERS = "¼½¾⅓⅔⅛⅜⅝⅞";
const NUMBER = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s*[${FRACTION_CHARACTERS}]|\\d+(?:\\.\\d+)?|[${FRACTION_CHARACTERS}])`;
const RANGE_SEPARATOR = new RegExp(`^(${NUMBER})\\s*(?:–|—|\\bto\\b)\\s*(?=${NUMBER})`, "iu");
const ATTACHED_UNIT = new RegExp(`^(${NUMBER}(?:\\s*-\\s*${NUMBER})?)(kg|g|ml|l|oz|lbs?)(?=\\s)`, "iu");
const LEADING_AMOUNT = new RegExp(`^(${NUMBER}(?:\\s*-\\s*${NUMBER})?)\\s+(?=[\\p{L}\\d(])(.+)$`, "iu");
/** "1 lemon or 2 limes" and "3 eggs plus 1 yolk" cannot be scaled by their first number alone. */
const SECOND_AMOUNT = new RegExp(`(?:\\b(?:or|plus|and)\\b|\\+|/)\\s*(?:about\\s+)?[\\d${FRACTION_CHARACTERS}]`, "iu");
/** Numbers that name the ingredient instead of counting it, as in "5 spice powder". */
const NAMED_NUMBER = /^(?:spice|grain|cheese|percent|day|minute)\b/i;

function splitLeadingAmount(value: string): { measurements: IngredientMeasurement[]; text: string } | null {
  const line = value
    .replace(/\s+/g, " ")
    .trim()
    .replace(RANGE_SEPARATOR, "$1-")
    .replace(ATTACHED_UNIT, "$1 $2");

  const parsed = parseIngredientLine(line);
  if (parsed.measurements.length > 0) {
    if (!parsed.ingredientText) return null;
    const text = joinNotes(parsed.ingredientText, parsed.notes);
    return SECOND_AMOUNT.test(text) || text.startsWith("/") ? null : { measurements: parsed.measurements, text };
  }

  const match = line.match(LEADING_AMOUNT);
  if (!match) return null;
  const [, amountText, rest] = match;
  const amount = parseAmountText(amountText);
  if (amount.amountValue === null || NAMED_NUMBER.test(rest) || SECOND_AMOUNT.test(rest)) return null;

  const [firstWord, ...otherWords] = rest.split(" ");
  const unit = otherWords.length > 0 ? normalizeIngredientUnit(firstWord) : null;
  return {
    measurements: [{ amountText, ...amount, unit: unit ?? "" }],
    text: unit ? otherWords.join(" ") : rest,
  };
}

function formatScaledMeasurements(measurements: IngredientMeasurement[], multiplier: 1 | 2 | 3) {
  return measurements.map((measurement) => formatScaledMeasurement(measurement, multiplier)).join(" · ");
}

function formatScaledMeasurement(measurement: IngredientMeasurement, multiplier: 1 | 2 | 3) {
  if (measurement.amountValue === null) return [measurement.amountText, formatIngredientUnit(measurement.unit)].filter(Boolean).join(" ");
  const minimum = measurement.amountValue * multiplier;
  const maximum = measurement.amountMaxValue === null ? null : measurement.amountMaxValue * multiplier;
  const normalized = normalizeVolumeUnit(minimum, maximum, measurement.unit);
  const approximate = multiplier > 1;
  const amount = formatAmountRange(normalized.minimum, normalized.maximum, normalized.unit, approximate);
  const unit = normalized.unit ? ` ${formatUnit(normalized.unit, normalized.minimum, normalized.maximum)}` : "";
  const qualifier = getAmountQualifier(measurement.amountText);
  return `${amount}${qualifier}${unit}`.replace(/\s+/g, " ").trim();
}

function normalizeVolumeUnit(minimum: number, maximum: number | null, unit: string | null) {
  const sourceUnit = VOLUME_UNITS.find((entry) => entry.unit === unit);
  if (!sourceUnit) {
    return { minimum, maximum, unit };
  }

  const minimumTeaspoons = minimum * sourceUnit.teaspoons;
  const maximumTeaspoons = maximum === null ? null : maximum * sourceUnit.teaspoons;
  const targetUnit = VOLUME_UNITS.find(
    (entry) =>
      entry.teaspoons >= sourceUnit.teaspoons &&
      isMeasurableAmount(minimumTeaspoons / entry.teaspoons) &&
      (maximumTeaspoons === null || isMeasurableAmount(maximumTeaspoons / entry.teaspoons)),
  ) ?? sourceUnit;

  return {
    minimum: minimumTeaspoons / targetUnit.teaspoons,
    maximum: maximumTeaspoons === null ? null : maximumTeaspoons / targetUnit.teaspoons,
    unit: targetUnit.unit,
  };
}

const COMMON_FRACTIONS: Array<[number, string]> = [
  [0, ""],
  [1 / 8, "⅛"],
  [1 / 4, "¼"],
  [1 / 3, "⅓"],
  [3 / 8, "⅜"],
  [1 / 2, "½"],
  [5 / 8, "⅝"],
  [2 / 3, "⅔"],
  [3 / 4, "¾"],
  [7 / 8, "⅞"],
  [1, ""],
];

function nearestFraction(value: number) {
  const whole = Math.floor(value);
  const [fraction, label] = COMMON_FRACTIONS.reduce((best, candidate) =>
    Math.abs(candidate[0] - (value - whole)) < Math.abs(best[0] - (value - whole)) ? candidate : best,
  );
  return { value: whole + fraction, whole: fraction === 1 ? whole + 1 : whole, label };
}

/** At least one whole unit, and close enough to a fraction found on measuring spoons and cups. */
function isMeasurableAmount(value: number) {
  return value >= 0.99 && Math.abs(nearestFraction(value).value - value) / value <= 0.02;
}

function formatAmountRange(minimum: number, maximum: number | null, unit: string | null, approximate: boolean) {
  const format = (value: number) => formatAmount(value, unit, approximate);
  return maximum === null ? format(minimum) : `${format(minimum)}–${format(maximum)}`;
}

function formatAmount(value: number, unit: string | null, approximate: boolean) {
  const nearest = nearestFraction(value);
  const countsOrVolume = !unit || VOLUME_UNITS.some((entry) => entry.unit === unit);
  const isClose = Math.abs(nearest.value - value) < 0.005;
  if (nearest.value > 0 && (isClose || (approximate && countsOrVolume))) {
    return nearest.label ? `${nearest.whole || ""}${nearest.label}` : String(nearest.whole);
  }

  return String(approximate ? roundDecimal(value) : Math.round(value * 1_000_000) / 1_000_000);
}

function roundDecimal(value: number) {
  if (value >= 100) return Math.round(value);
  return value >= 10 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100;
}

function formatUnit(unit: string, minimum: number, maximum: number | null) {
  if (unit === "cup") {
    return (maximum ?? minimum) <= 1 ? "cup" : "cups";
  }
  const abbreviated = formatIngredientUnit(unit);
  if (abbreviated !== unit) {
    return abbreviated;
  }
  const labels = UNIT_LABELS[unit];
  if (!labels) {
    return unit;
  }
  return (maximum ?? minimum) <= 1 ? labels.singular : labels.plural;
}

function getAmountQualifier(amount: string | null) {
  const qualifier = amount?.match(/\s*(\([^)]+\))\s*$/)?.[1];
  return qualifier ? ` ${qualifier}` : "";
}
