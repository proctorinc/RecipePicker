"use client";

import { usePathname } from "next/navigation";

import { AppLoadingScreen } from "@/components/loading-skeletons";
import { RecipePageSkeleton } from "@/components/recipe-page-skeleton";

export default function AppLoading() {
  const pathname = usePathname();
  // This can show before the recipe's own loading state arrives, and the tapped photo must have somewhere to grow into.
  const isRecipe = pathname.startsWith("/recipe/") && pathname !== "/recipe/new";
  return isRecipe ? <RecipePageSkeleton /> : <AppLoadingScreen />;
}
