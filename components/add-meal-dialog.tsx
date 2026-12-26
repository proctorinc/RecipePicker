"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Search } from "lucide-react";

import { RecipeImageCard } from "@/components/recipe-image-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn, formatDay } from "@/lib/utils";
import type { FeedPinsPage, RecipeHistoryRecipeOption } from "@/types/view-models";

const NO_RECIPES: RecipeHistoryRecipeOption[] = [];

export type AddMealDay = { date: string; hasMeals: boolean };

type AddMealDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Days to choose from. Leave empty to pick only a recipe. */
  days: AddMealDay[];
  initialDate: string | null;
  today: string;
  isPending: boolean;
  onAdd: (recipe: RecipeHistoryRecipeOption, dates: string[]) => void;
  onPickOnCalendar: (recipe: RecipeHistoryRecipeOption) => void;
};

export function AddMealDialog({ open, onOpenChange, days, initialDate, today, isPending, onAdd, onPickOnCalendar }: AddMealDialogProps) {
  const [dates, setDates] = useState<string[]>([]);
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeHistoryRecipeOption | null>(null);
  const [searchValue, setSearchValue] = useState("");
  const { recipes, emptyMessage, load } = useRecipeSearch(searchValue);
  const picksDays = days.length > 0;

  useEffect(() => {
    if (!open) return;
    setDates(initialDate ? [initialDate] : []);
    setSelectedRecipe(null);
    setSearchValue("");
    void load();
    // Only opening starts over; the calendar can refresh behind the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function toggleDate(date: string) {
    setDates((current) => (current.includes(date) ? current.filter((entry) => entry !== date) : [...current, date].sort()));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(100dvh-3rem)] flex-col gap-4 overflow-hidden sm:h-[46rem] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{picksDays ? "Add a meal" : "Choose a recipe"}</DialogTitle>
          <DialogDescription className="sr-only">
            {picksDays ? "Choose one or more days, then a recipe." : "Choose a recipe to place on the calendar."}
          </DialogDescription>
        </DialogHeader>

        {picksDays ? (
          <div role="group" aria-label="Days" className="scrollbar-none -mx-5 flex shrink-0 gap-1.5 overflow-x-auto px-5 py-1 sm:-mx-6 sm:px-6">
            {days.map((day) => {
              const isSelected = dates.includes(day.date);
              return (
                <button
                  key={day.date}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`${day.date === today ? "Today, " : ""}${formatDay(day.date)}${day.hasMeals ? ", has a meal" : ""}`}
                  onClick={() => toggleDate(day.date)}
                  className={cn(
                    "press relative flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-tile outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
                    isSelected ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
                  )}
                >
                  <span className="text-sm font-medium">{day.date === today ? "Today" : formatDayPart(day.date, { weekday: "short" })}</span>
                  <span className="text-lg font-bold leading-tight">{Number(day.date.slice(8))}</span>
                  {day.hasMeals ? <span aria-hidden="true" className="absolute bottom-1.5 size-1 rounded-full bg-current" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        <label className="relative block shrink-0">
          <Icon icon={Search} size="md" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchValue}
            onChange={(event) => setSearchValue(event.target.value)}
            placeholder="Search your recipes"
            aria-label="Search your recipes"
            className="pl-12"
          />
        </label>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
          {recipes.length > 0 ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {recipes.map((recipe) => {
                const isSelected = selectedRecipe?.recipeId === recipe.recipeId;
                return (
                  <button
                    key={recipe.recipeId}
                    type="button"
                    disabled={isPending}
                    aria-pressed={picksDays ? isSelected : undefined}
                    onClick={() => (picksDays ? setSelectedRecipe(isSelected ? null : recipe) : onPickOnCalendar(recipe))}
                    className={cn(
                      "press relative rounded-panel text-left outline-none ring-ring focus-visible:ring-2",
                      isSelected && "ring-[3px] focus-visible:ring-[3px]",
                    )}
                  >
                    <RecipeImageCard
                      title={recipe.recipeTitle}
                      imageUrl={recipe.recipeImageUrl}
                      previewImageUrl={recipe.recipePreviewImageUrl}
                      dominantColor={recipe.dominantColor}
                      averageRating={recipe.averageRating}
                      reviewCount={recipe.reviewCount}
                      sizes="(max-width: 640px) 100vw, 400px"
                      className="aspect-[4/5]"
                    />
                    {isSelected ? (
                      <span className="absolute left-3 top-3 flex size-8 animate-pop items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Icon icon={Check} size="sm" />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <p role="status" className="px-6 py-12 text-center text-muted-foreground">{emptyMessage}</p>
          )}
        </div>

        {picksDays ? (
          <div className="flex shrink-0 flex-col gap-1 sm:flex-row-reverse">
            <Button
              type="button"
              size="lg"
              className="sm:flex-1"
              disabled={isPending || !selectedRecipe || dates.length === 0}
              onClick={() => selectedRecipe && onAdd(selectedRecipe, dates)}
            >
              <Icon icon={Plus} size="md" />
              {isPending ? "Adding…" : getAddLabel(Boolean(selectedRecipe), dates, today)}
            </Button>
            {selectedRecipe ? (
              <Button type="button" variant="ghost" className="sm:h-[3.375rem]" disabled={isPending} onClick={() => onPickOnCalendar(selectedRecipe)}>
                Pick days on the calendar
              </Button>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function getAddLabel(hasRecipe: boolean, dates: string[], today: string) {
  if (!hasRecipe) return "Choose a recipe";
  if (dates.length === 0) return "Choose a day";
  if (dates.length > 1) return `Add to ${dates.length} days`;
  return dates[0] === today ? "Add to today" : `Add to ${formatDayPart(dates[0]!, { weekday: "short", month: "short", day: "numeric" })}`;
}

/** Calendar days have no time zone, so they are always read and shown in UTC. */
export function formatDayPart(date: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(date));
}

/** Matches titles in the browser, and asks the server only when no title matches. */
function useRecipeSearch(searchValue: string) {
  const [recipeOptions, setRecipeOptions] = useState<RecipeHistoryRecipeOption[] | null>(null);
  const [recipeOptionsFailed, setRecipeOptionsFailed] = useState(false);
  const isLoadingRef = useRef(false);
  const deferredSearchValue = useDeferredValue(searchValue);
  const [fallbackResult, setFallbackResult] = useState<{ query: string; recipeIds: string[]; failed: boolean } | null>(null);

  const titleMatches = useMemo(() => {
    const terms = deferredSearchValue.trim().toLocaleLowerCase().split(/\s+/);
    return (recipeOptions ?? NO_RECIPES)
      .filter((recipe) => {
        const title = recipe.recipeTitle.toLocaleLowerCase();
        return terms.every((term) => title.includes(term));
      })
      .slice(0, 12);
  }, [deferredSearchValue, recipeOptions]);

  const trimmedSearch = deferredSearchValue.trim();
  const fallbackQuery = recipeOptions && titleMatches.length === 0 && trimmedSearch.length >= 3 ? trimmedSearch : "";

  useEffect(() => {
    if (!fallbackQuery) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/feed?q=${encodeURIComponent(fallbackQuery)}&pageSize=12`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Search failed.");
        const page = (await response.json()) as FeedPinsPage;
        if (controller.signal.aborted) return;
        setFallbackResult({
          query: fallbackQuery,
          recipeIds: [...new Set(page.items.map((item) => item.recipeId))],
          failed: false,
        });
      } catch {
        if (!controller.signal.aborted) {
          setFallbackResult({ query: fallbackQuery, recipeIds: [], failed: true });
        }
      }
    }, 400);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [fallbackQuery]);

  const currentFallback = fallbackQuery && fallbackResult?.query === fallbackQuery ? fallbackResult : null;
  const recipes = useMemo(() => {
    if (!currentFallback) return titleMatches;
    const optionsById = new Map((recipeOptions ?? NO_RECIPES).map((option) => [option.recipeId, option]));
    return currentFallback.recipeIds.flatMap((recipeId) => optionsById.get(recipeId) ?? []);
  }, [currentFallback, recipeOptions, titleMatches]);
  const emptyMessage = recipeOptionsFailed
    ? "Your recipes couldn't be loaded. Close this and try again."
    : !recipeOptions
      ? "Loading your recipes…"
      : fallbackQuery && !currentFallback
        ? "Searching…"
        : currentFallback?.failed
          ? "Search isn't working right now. Try again in a moment."
          : trimmedSearch
            ? "No recipes matched that search."
            : "No recipes yet.";

  async function load() {
    if (recipeOptions || isLoadingRef.current) return;
    isLoadingRef.current = true;
    setRecipeOptionsFailed(false);
    try {
      const response = await fetch("/api/recipes/options");
      if (!response.ok) throw new Error("Unable to load recipes.");
      const data = (await response.json()) as { recipes: RecipeHistoryRecipeOption[] };
      setRecipeOptions(data.recipes);
    } catch {
      setRecipeOptionsFailed(true);
    } finally {
      isLoadingRef.current = false;
    }
  }

  return { recipes, emptyMessage, load };
}
