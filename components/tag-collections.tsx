import type { CSSProperties } from "react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { RecipeCollage } from "@/components/recipe-collage";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SAVE_FOR_LATER_TAG_NORMALIZED_NAME } from "@/lib/recipe-tags";
import { cn } from "@/lib/utils";
import type { RecipeTagCollectionView } from "@/types/view-models";

export function TagCollections({ collections }: { collections: RecipeTagCollectionView[] }) {
  if (!collections.some((collection) => collection.recipeCount > 0)) {
    return (
      <Card className="flex animate-rise flex-col items-center gap-4 px-6 py-14 text-center">
        <h2 className="text-2xl font-bold">No collections yet</h2>
        <p className="max-w-sm text-muted-foreground">Save or tag a recipe and it shows up here.</p>
        <Button asChild size="lg">
          <AppTransitionLink href="/">Browse recipes</AppTransitionLink>
        </Button>
      </Card>
    );
  }

  const ordered = [...collections].sort((left, right) => getRank(left) - getRank(right));

  return (
    <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-5">
      {ordered.map((collection, index) => {
        const isLead = index === 0;
        // With an even total, the last tile would sit alone beside a gap on phones.
        const isEmpty = collection.recipeCount === 0;
        const isWide = !isLead && index === ordered.length - 1 && ordered.length % 2 === 0;

        return (
          <li
            key={collection.tagId}
            className={cn("animate-rise stagger", (isLead || isWide) && "col-span-2", isLead && "md:row-span-2", isWide && "md:col-span-1")}
            style={{ "--i": index } as CSSProperties}
          >
            <AppTransitionLink
              href={`/tags/${collection.tagId}`}
              pendingClassName="opacity-85"
              className={cn(
                "press relative block overflow-hidden rounded-panel outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                isLead ? "aspect-[5/4] md:aspect-auto md:h-full" : isWide ? "aspect-[14/5] md:aspect-square" : "aspect-square",
                isEmpty ? "bg-card text-card-foreground" : "text-white",
              )}
            >
              {isEmpty ? null : (
                <>
                  <RecipeCollage recipes={collection.previewRecipes} layout={isLead ? "lead" : "tile"} />
                  <div aria-hidden="true" className="scrim absolute inset-0" />
                </>
              )}
              <div className={cn("absolute inset-x-0 bottom-0 p-[1.125rem]", isLead && "md:p-7")}>
                <h2 className={cn("line-clamp-2 break-words font-bold leading-[1.08]", isLead ? "text-4xl md:text-[2.75rem]" : "text-[1.1875rem] md:text-2xl")}>
                  {collection.name}
                </h2>
                <p className="mt-1 text-sm font-medium">{formatRecipeCount(collection.recipeCount)}</p>
              </div>
            </AppTransitionLink>
          </li>
        );
      })}
    </ul>
  );
}

export function formatRecipeCount(count: number) {
  return `${count} ${count === 1 ? "recipe" : "recipes"}`;
}

/** Saved for later leads, and empty collections go last. */
function getRank(collection: RecipeTagCollectionView) {
  if (collection.recipeCount === 0) return 2;
  return collection.name.toLocaleLowerCase() === SAVE_FOR_LATER_TAG_NORMALIZED_NAME ? 0 : 1;
}
