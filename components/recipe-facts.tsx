import type { CSSProperties, ReactNode } from "react";

import { formatIso8601Duration } from "@/lib/utils";
import type { PublicRecipeDetailView } from "@/types/view-models";

/** Facts and main actions. A white panel overlapping the photo by day, straight on the page at night. */
export function RecipeSummary({
  recipe,
  children,
}: {
  recipe: PublicRecipeDetailView;
  children?: ReactNode;
}) {
  const facts = getRecipeFacts(recipe);
  if (facts.length === 0 && !children) return null;

  return (
    <div
      className="stagger relative z-10 -mt-12 flex animate-rise flex-col gap-4 rounded-panel bg-card p-5 dark:-mt-2 dark:bg-transparent dark:px-2 dark:py-0 md:-mt-14 md:flex-row md:items-center md:justify-between md:gap-8 md:p-6 dark:md:-mt-4 dark:md:p-0"
      style={{ "--i": 1 } as CSSProperties}
    >
      <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 md:gap-x-5">
        {facts.map((fact) => (
          <div key={fact.label} className="flex flex-row-reverse items-baseline gap-1.5">
            <dt className={fact.hideLabel ? "sr-only" : "text-sm text-muted-foreground md:text-base"}>{fact.label}</dt>
            <dd className="font-bold md:text-xl">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {children ? <div className="flex shrink-0 gap-2.5">{children}</div> : null}
    </div>
  );
}

type RecipeFact = { label: string; value: string; hideLabel?: boolean };

function getRecipeFacts(recipe: PublicRecipeDetailView): RecipeFact[] {
  const facts: Array<{ label: string; value: string | null; hideLabel?: boolean }> = [
    { label: "total", value: getDuration(recipe.totalTime) },
    { label: "prep", value: getDuration(recipe.prepTime) },
    { label: "cook", value: getDuration(recipe.cookTime) },
    getServings(recipe.yieldText),
    count(recipe.ingredients.length, "ingredient"),
    count(recipe.steps.length, "step"),
  ];

  return facts.filter((fact): fact is RecipeFact => Boolean(fact.value));
}

/** Some sites publish broken durations such as "PT-499379H39M32S", which stay unformatted. */
function getDuration(value: string | null) {
  const duration = formatIso8601Duration(value);
  return duration && /^-?P[T\d-]/i.test(duration) ? null : duration;
}

function count(total: number, noun: string) {
  return { label: total === 1 ? noun : `${noun}s`, value: total > 0 ? String(total) : null };
}

/** Sites write "4", "4 servings" or free text such as "Makes one loaf". */
function getServings(yieldText: string | null) {
  const text = yieldText?.trim() ?? "";
  if (/^[\d\s.–-]+$/.test(text)) return { label: text === "1" ? "serving" : "servings", value: text };

  const match = text.match(/^(\d[\d\s.–-]*)\s+(\D+)$/);
  if (match) return { label: match[2], value: match[1].trim() };
  return { label: "Servings", value: text || null, hideLabel: true };
}
