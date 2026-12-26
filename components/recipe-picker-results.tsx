"use client";

import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CalendarPlus, Check, ChevronLeft, ChevronRight, ThumbsUp } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { RecipeImage } from "@/components/recipe-image";
import { RecipeImageCard } from "@/components/recipe-image-card";
import { PICKER_CARD_ASPECT, PICKER_CARD_WIDTH } from "@/components/recipe-picker-photo-stack";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { RecipePickerCard } from "@/types/recipe-picker";

type RecipePickerResultsProps = {
  recipes: RecipePickerCard[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onTogglePin: (recipeId: string) => void;
  /** The question and answer these recipes belong to. */
  children: ReactNode;
};

/**
 * Photo cards to swipe through. The one in focus is centred on small screens. On
 * wide ones it is first in a row that runs off the right edge, beside the answer.
 */
export function RecipePickerResults({ recipes, activeIndex, onActiveIndexChange, onTogglePin, children }: RecipePickerResultsProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const activeIndexRef = useRef(activeIndex);
  const activeRecipe = recipes[activeIndex];

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTo({ left: activeIndexRef.current * cardStride(scroller), behavior: "instant" });
  }, []);

  function updateActiveCard() {
    const scroller = scrollerRef.current;
    const stride = scroller ? cardStride(scroller) : 0;
    if (!scroller || !stride) return;
    const index = Math.max(0, Math.min(recipes.length - 1, Math.round(scroller.scrollLeft / stride)));
    if (index === activeIndexRef.current) return;
    activeIndexRef.current = index;
    onActiveIndexChange(index);
  }

  function scrollToCard(index: number) {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ left: index * cardStride(scroller), behavior: isReduced ? "instant" : "smooth" });
  }

  function move(direction: -1 | 1) {
    scrollToCard((activeIndex + direction + recipes.length) % recipes.length);
  }

  function moveWithKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  }

  if (recipes.length === 0) return children;

  return (
    <div
      role="group"
      aria-label="Suggested recipes"
      tabIndex={0}
      onKeyDown={moveWithKeys}
      className="grid gap-4 rounded-panel outline-none focus-visible:ring-2 focus-visible:ring-ring lg:grid-cols-[20rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-10"
    >
      {children}
      <div
        ref={scrollerRef}
        onScroll={updateActiveCard}
        className={cn(
          "scrollbar-none mx-[calc(50%-50vw)] flex w-screen snap-x snap-mandatory gap-2.5 overflow-x-auto overscroll-x-contain px-[calc((100vw-var(--card-width))/2)] md:gap-4",
          "lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:ml-0 lg:mr-[calc(-1*var(--gutter))] lg:w-auto lg:pl-0 lg:pr-[calc(100%+var(--gutter)-var(--card-width))] lg:[--gutter:max(2rem,50vw-36rem)]",
          PICKER_CARD_WIDTH,
        )}
      >
        {recipes.map((recipe, index) => {
          const isActive = index === activeIndex;
          return (
            <article
              key={recipe.recipeId}
              data-recipe-card
              aria-current={isActive}
              className="stagger w-[var(--card-width)] shrink-0 animate-rise snap-center lg:snap-start"
              style={{ "--i": index } as CSSProperties}
            >
              <div className={cn("relative transition duration-500 ease-kitchen", !isActive && "scale-[0.92] opacity-75 lg:origin-left")}>
                <AppTransitionLink
                  href={`/recipe/${recipe.recipeId}`}
                  photo={{
                    imageUrl: recipe.imageUrl,
                    previewImageUrl: recipe.previewImageUrl,
                    dominantColor: null,
                    title: recipe.title,
                  }}
                  onClick={(event) => {
                    // A tap on a card at the side brings it to the middle. The keyboard opens it.
                    if (isActive || event.detail === 0) return;
                    event.preventDefault();
                    scrollToCard(index);
                  }}
                  className="press block rounded-panel outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <RecipeImageCard
                    title={recipe.title}
                    imageUrl={recipe.imageUrl}
                    previewImageUrl={recipe.previewImageUrl}
                    averageRating={recipe.averageRating}
                    reviewCount={recipe.reviewCount}
                    priority={isActive}
                    sizes="(min-width: 768px) 44rem, 156vw"
                    className={PICKER_CARD_ASPECT}
                    titleClassName="text-[1.75rem] leading-[1.2]"
                  >
                    {recipe.matchedReasons.length > 0 ? (
                      <p className="line-clamp-2 pt-1 leading-snug text-white/90">{recipe.matchedReasons.join(" · ")}</p>
                    ) : null}
                  </RecipeImageCard>
                </AppTransitionLink>
                <button
                  type="button"
                  aria-pressed={recipe.isPinned}
                  aria-label={`Keep ${recipe.title} in the next picks`}
                  onClick={() => onTogglePin(recipe.recipeId)}
                  className={cn(
                    "press absolute left-3 top-3 z-10 flex h-11 items-center gap-2 rounded-full px-4 text-[0.9375rem] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    recipe.isPinned ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground",
                  )}
                >
                  <Icon
                    key={String(recipe.isPinned)}
                    icon={recipe.isPinned ? Check : ThumbsUp}
                    size="sm"
                    className={recipe.isPinned ? "animate-pop" : undefined}
                  />
                  {recipe.isPinned ? "Kept" : "Keep"}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="space-y-4 lg:flex lg:flex-col lg:gap-5 lg:space-y-0">
        {recipes.length > 1 ? (
          <div className="flex items-center justify-center gap-2 lg:order-last lg:justify-start">
            <Button type="button" size="icon" variant="secondary" aria-label="Previous recipe" className="hidden md:inline-flex" onClick={() => move(-1)}>
              <Icon icon={ChevronLeft} size="md" />
            </Button>
            {recipes.map((recipe, index) => (
              <button
                key={recipe.recipeId}
                type="button"
                onClick={() => scrollToCard(index)}
                aria-label={`Show ${recipe.title}`}
                aria-current={index === activeIndex}
                className={cn(
                  "press relative h-12 min-w-0 max-w-12 flex-1 overflow-hidden rounded-tile bg-secondary outline-none ring-offset-2 ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring",
                  index === activeIndex ? "ring-2 ring-primary" : "opacity-60",
                )}
              >
                {recipe.imageUrl ? (
                  <RecipeImage src={recipe.imageUrl} previewSrc={recipe.previewImageUrl} alt="" fill sizes="96px" className="object-cover" />
                ) : null}
              </button>
            ))}
            <Button type="button" size="icon" variant="secondary" aria-label="Next recipe" className="hidden md:inline-flex" onClick={() => move(1)}>
              <Icon icon={ChevronRight} size="md" />
            </Button>
          </div>
        ) : null}

        {activeRecipe ? (
          <div key={activeRecipe.recipeId} className="mx-auto flex max-w-xl animate-fade flex-col items-center gap-3 px-1.5 text-center lg:mx-0 lg:items-start lg:text-left">
            <p className="line-clamp-2 min-h-12 lg:line-clamp-4 lg:min-h-24 text-muted-foreground">
              {[activeRecipe.shortDescription, activeRecipe.siteName].filter(Boolean).join(" · ")}
            </p>
            <Button asChild size="lg" className="w-full md:h-12 md:w-auto">
              <AppTransitionLink href={`/history?recipeId=${encodeURIComponent(activeRecipe.recipeId)}&from=recipe`}>
                <Icon icon={CalendarPlus} size="md" />
                Add to calendar
              </AppTransitionLink>
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function cardStride(scroller: HTMLElement) {
  const [first, second] = scroller.querySelectorAll<HTMLElement>("[data-recipe-card]");
  return first && second ? second.offsetLeft - first.offsetLeft : 0;
}
