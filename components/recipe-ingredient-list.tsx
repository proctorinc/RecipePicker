"use client";

import { AlertTriangle } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { IngredientReviewDialog } from "@/components/ingredient-review-table";
import {
  formatScaledIngredientParts,
  type ScalableIngredient,
} from "@/lib/ingredient-scaling";
import { cn } from "@/lib/utils";
import type { IngredientReviewItemView } from "@/types/view-models";

const SCALE_OPTIONS = ([1, 2, 3] as const).map((value) => ({ value, label: `${value}×` }));

type IngredientListProps = {
  ingredients: Array<
    ScalableIngredient & {
      id: string;
      originalText: string;
      normalizationStatus?: "auto_matched" | "needs_review" | "confirmed";
    }
  >;
  recipeId?: string;
  recipeTitle?: string;
  sourceUrl?: string | null;
  canReview?: boolean;
};

export function RecipeIngredientList({
  ingredients,
  recipeId,
  recipeTitle,
  sourceUrl,
  canReview = false,
}: IngredientListProps) {
  const [multiplier, setMultiplier] = useState<1 | 2 | 3>(1);
  const [reviewingIngredient, setReviewingIngredient] = useState<
    IngredientListProps["ingredients"][number] | null
  >(null);

  const reviewItem: IngredientReviewItemView | null =
    reviewingIngredient && recipeId && recipeTitle
      ? {
          ingredientId: reviewingIngredient.id,
          recipeId,
          recipeTitle,
          originalText: reviewingIngredient.originalText,
          measurements: (reviewingIngredient.measurements ?? []).map(
            (measurement, index) => ({
              id: `recipe-measurement-${index}`,
              ...measurement,
            }),
          ),
          amountText: reviewingIngredient.amount ?? null,
          unit: reviewingIngredient.unit ?? null,
          notes: reviewingIngredient.notes ?? null,
          parsedIngredientText: reviewingIngredient.parsedText ?? null,
          normalizedIngredientPhrase: null,
          suggestedCanonicalIngredientId: null,
          suggestedCanonicalName: null,
          suggestedParentCanonicalIngredientId: null,
          suggestedParentCanonicalName: null,
          suggestedAction: "keep_unresolved",
          suggestedIngredientKind: null,
          suggestedAttributes: [],
          matchConfidence: null,
          matchedBy: null,
          aiSuggestions: [],
          aiParseOutcome: null,
          aiParseReason: null,
          occurrenceCount: 1,
          sourceUrl: sourceUrl ?? null,
        }
      : null;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">Ingredients</h2>
        <SegmentedControl
          label="Scale ingredients"
          size="sm"
          value={multiplier}
          onChange={setMultiplier}
          options={SCALE_OPTIONS}
        />
      </div>
      <p className="sr-only" aria-live="polite">
        Ingredient scale set to {multiplier}×.
      </p>
      <ul>
        {ingredients.map((ingredient) => {
          const needsReview = canReview && ingredient.normalizationStatus === "needs_review";
          const parts = formatScaledIngredientParts(ingredient, multiplier);
          return (
            <li
              key={ingredient.id}
              className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-x-3 border-b py-3 last:border-b-0"
            >
              {parts.amount ? <span className="break-words font-bold">{parts.amount}</span> : null}
              <span className={cn("break-words", !parts.amount && "col-span-2")}>{parts.description}</span>
              {needsReview && recipeId && recipeTitle ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="col-start-2 -ml-4 h-11 justify-self-start text-warning hover:text-warning"
                  onClick={() => setReviewingIngredient(ingredient)}
                >
                  <Icon icon={AlertTriangle} size="sm" />
                  Resolve
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <IngredientReviewDialog
        item={reviewItem}
        open={Boolean(reviewingIngredient)}
        onOpenChange={(open) => {
          if (!open) setReviewingIngredient(null);
        }}
        onDone={() => setReviewingIngredient(null)}
      />
    </div>
  );
}
