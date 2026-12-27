import { cache } from "react";
import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import { notFound, redirect } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { RecipeContent } from "@/components/recipe-content";
import { RecipeDescription } from "@/components/recipe-description";
import { RecipeSummary } from "@/components/recipe-facts";
import { RecipeHero, RecipeHeroTitle, RecipeStickyBar } from "@/components/recipe-hero";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { getPublicRecipeUrl } from "@/lib/public-recipe-url";
import {
  getPublicRecipeDetail,
  hasCurrentUserRecipeAccess,
} from "@/lib/server/queries";

type Props = { params: Promise<{ recipeId: string; versionNumber: string }> };
const loadRecipe = cache(getPublicRecipeDetail);
async function load(params: Props["params"]) {
  const { recipeId, versionNumber } = await params;
  if (!/^[1-9]\d{0,8}$/.test(versionNumber)) return null;
  return loadRecipe(recipeId, Number(versionNumber));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const recipe = await load(params); if (!recipe) return { title: "Recipe not found", robots };
  const url = getPublicRecipeUrl(recipe.recipeId, recipe.versionNumber);
  const description = recipe.description || `Recipe for ${recipe.title}`;
  return {
    title: recipe.title,
    description,
    robots,
    alternates: { canonical: url },
    openGraph: { title: recipe.title, description, url, ...(recipe.imageUrl ? { images: [recipe.imageUrl] } : {}) },
  };
}

export default async function PublicRecipeVersionPage({ params }: Props) {
  const { recipeId } = await params;
  if (await hasCurrentUserRecipeAccess(recipeId)) {
    redirect(`/recipe/${encodeURIComponent(recipeId)}`);
  }

  const recipe = await load(params); if (!recipe) notFound();
  // Review state only means something to the kitchen that can act on it.
  const visibleRecipe = { ...recipe, ingredients: recipe.ingredients.map((ingredient) => ({ ...ingredient, normalizationStatus: "confirmed" as const })) };
  const isOlder = recipe.versionNumber < recipe.latestVersionNumber;
  const photo = {
    imageUrl: recipe.imageUrl,
    previewImageUrl: recipe.previewImageUrl,
    dominantColor: recipe.dominantColor,
  };

  return (
    // The top padding is what `bleed` pulls the photo up through; there is no app header here.
    <main className="mx-auto w-full max-w-[76rem] px-3 pb-12 pt-[var(--shell-top)] md:px-6 lg:px-8">
      <PageShell className="max-w-none">
        <RecipeHero photo={photo} alt={recipe.title}>
          <RecipeHeroTitle>{recipe.title}</RecipeHeroTitle>
        </RecipeHero>
        <RecipeStickyBar photo={photo} title={recipe.title} />
        <RecipeSummary recipe={recipe}>
          {recipe.sourceUrl ? (
            <Button asChild size="lg" className="flex-1 md:h-12">
              <a href={recipe.sourceUrl} target="_blank" rel="noreferrer">
                View original source
                <Icon icon={ExternalLink} size="sm" />
              </a>
            </Button>
          ) : null}
        </RecipeSummary>
        {isOlder ? (
          <p className="rounded-panel bg-secondary px-5 py-4 text-secondary-foreground">
            You are viewing version {recipe.versionNumber}.{" "}
            <a className="font-semibold underline underline-offset-4" href={getPublicRecipeUrl(recipe.recipeId, recipe.latestVersionNumber)}>
              View version {recipe.latestVersionNumber}
            </a>
            .
          </p>
        ) : null}
        <div className="max-w-3xl space-y-3 px-2 md:px-0">
          <p className="text-muted-foreground">
            From <strong className="text-foreground">{recipe.householdName}</strong>, version {recipe.versionNumber}
          </p>
          {recipe.description ? <RecipeDescription description={recipe.description} /> : null}
        </div>
        <RecipeContent recipe={visibleRecipe} />
      </PageShell>
    </main>
  );
}
