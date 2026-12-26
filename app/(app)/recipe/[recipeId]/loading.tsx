import { RecipePageScrollToTop } from "@/app/(app)/recipe/[recipeId]/scroll-to-top";
import { RecipePageSkeleton } from "@/components/recipe-page-skeleton";

export default function RecipeLoading() {
  return (
    <>
      {/* Before the tapped photo grows, or it would grow into a part-scrolled page. */}
      <RecipePageScrollToTop />
      <RecipePageSkeleton />
    </>
  );
}
