import { RecipeImage } from "@/components/recipe-image";
import { cn } from "@/lib/utils";

export type RecipeCollageItem = {
  recipeId: string;
  imageUrl: string | null;
  previewImageUrl: string | null;
  dominantColor: string | null;
};

/** Up to three photos with thin gaps. `lead` gives most of the space to the first one. */
export function RecipeCollage({
  recipes,
  sizes = "(max-width: 640px) 100vw, 66vw",
  layout = "tile",
  className,
}: {
  recipes: RecipeCollageItem[];
  sizes?: string;
  layout?: "tile" | "lead";
  className?: string;
}) {
  const visibleRecipes = recipes.slice(0, 3);

  return (
    <div className={cn("absolute inset-0 grid gap-[3px] overflow-hidden bg-background", getLayoutClass(visibleRecipes.length, layout), className)}>
      {visibleRecipes.map((recipe) => (
        <div
          key={recipe.recipeId}
          className="relative min-h-0 min-w-0 overflow-hidden bg-secondary"
          style={recipe.dominantColor ? { backgroundColor: recipe.dominantColor } : undefined}
        >
          {recipe.imageUrl ? (
            <RecipeImage src={recipe.imageUrl} previewSrc={recipe.previewImageUrl} alt="" fill sizes={sizes} className="object-cover" />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function getLayoutClass(recipeCount: number, layout: "tile" | "lead") {
  if (recipeCount <= 1) return "grid-cols-1 grid-rows-1";
  if (recipeCount === 2) return layout === "lead" ? "grid-cols-[2fr_1fr] grid-rows-1" : "grid-cols-2 grid-rows-1";
  return layout === "lead"
    ? "grid-cols-[2fr_1fr] grid-rows-2 [&>*:first-child]:row-span-2"
    : "grid-cols-2 grid-rows-[2fr_3fr] [&>*:last-child]:col-span-2";
}
