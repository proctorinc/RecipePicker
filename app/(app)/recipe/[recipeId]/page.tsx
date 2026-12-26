import { Fragment } from "react";
import { CalendarPlus, ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";
import { PageShell } from "@/components/page-shell";
import { CopyPublicRecipeLink } from "@/components/copy-public-recipe-link";
import { RecipeContent } from "@/components/recipe-content";
import { RecipeSummary } from "@/components/recipe-facts";
import { RecipeMetadataEditor } from "@/components/recipe-metadata-editor";
import { RecipeReviewLauncher } from "@/components/recipe-review-launcher";
import { RecipeFlagButton } from "@/components/recipe-flag-button";
import { SaveForLaterButton } from "@/components/save-for-later-button";
import { RatingPill } from "@/components/rating-pill";
import { StatusBadge } from "@/components/status-badge";
import { PublishPersonalRecipe } from "@/components/publish-personal-recipe";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { RecipePageScrollToTop } from "@/app/(app)/recipe/[recipeId]/scroll-to-top";
import {
  getCustomRecipeBoardOptions,
  getRecipeDetail,
  getRecipeTags,
} from "@/lib/server/queries";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getPublicRecipeUrl } from "@/lib/public-recipe-url";
import { SAVE_FOR_LATER_TAG_NORMALIZED_NAME } from "@/lib/recipe-tags";

export const dynamic = "force-dynamic";

export default async function RecipePage({
  params,
}: {
  params: Promise<{ recipeId: string }>;
}) {
  const { recipeId } = await params;
  const [recipe, access, household, availableTags] = await Promise.all([
    getRecipeDetail(recipeId),
    getCurrentUserAccess(),
    requireHouseholdContext(),
    getRecipeTags(),
  ]);

  if (!recipe) {
    notFound();
  }

  const publishOptions = recipe.pin.pinterestPinId.startsWith("personal:")
    ? await getCustomRecipeBoardOptions()
    : null;

  // The elements passed as props need keys: React can't see they are fixed slots once they stream in.
  return (
    <PageShell className="max-w-none">
      <RecipePageScrollToTop />
      <RecipeMetadataEditor
        recipeId={recipe.recipeId}
        title={recipe.title}
        description={recipe.description}
        tags={recipe.tags}
        availableTags={availableTags}
        photo={{
          imageUrl: recipe.imageUrl,
          previewImageUrl: recipe.previewImageUrl,
          dominantColor: recipe.dominantColor,
        }}
        photoBadge={
          recipe.averageRating !== null && recipe.reviewCount > 0 ? (
            <RatingPill key="rating" rating={recipe.averageRating} />
          ) : null
        }
        photoControls={
          <Fragment key="controls">
            <SaveForLaterButton
              recipeId={recipe.recipeId}
              initiallySaved={recipe.tags.some(
                (tag) => tag.name.toLocaleLowerCase() === SAVE_FOR_LATER_TAG_NORMALIZED_NAME,
              )}
            />
            <CopyPublicRecipeLink
              url={getPublicRecipeUrl(recipe.recipeId, recipe.primaryVersionNumber)}
            />
          </Fragment>
        }
        summary={
          <RecipeSummary key="summary" recipe={recipe}>
            <Button asChild size="lg" className="flex-1 md:h-12">
              <AppTransitionLink
                href={`/history?recipeId=${encodeURIComponent(recipe.recipeId)}&from=recipe`}
              >
                <Icon icon={CalendarPlus} />
                Add to calendar
              </AppTransitionLink>
            </Button>
            <RecipeReviewLauncher
              buttonOnly
              recipeId={recipe.recipeId}
              recipeTitle={recipe.title}
              averageRating={recipe.averageRating}
              reviewCount={recipe.reviewCount}
              reviews={recipe.reviews}
            />
          </RecipeSummary>
        }
        byline={<RecipeByline key="byline" siteName={recipe.siteName} sourceUrl={recipe.sourceUrl} />}
        content={
          <RecipeContent
            key="content"
            recipe={recipe}
            emptyIngredients={<EmptyRecipeState status={recipe.status} />}
            showEmptySteps={false}
            canReviewIngredients={household.role === "owner" || access.isActualAdmin}
          />
        }
      />

      <RecipeReviewLauncher
        recipeId={recipe.recipeId}
        recipeTitle={recipe.title}
        averageRating={recipe.averageRating}
        reviewCount={recipe.reviewCount}
        reviews={recipe.reviews}
      />

      {publishOptions ? (
        <PublishPersonalRecipe
          recipeId={recipe.recipeId}
          boards={publishOptions.boards}
          canPublish={publishOptions.canPublish}
        />
      ) : null}

      {recipe.status !== "recipe_ready" ? (
        <Card className="flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold">Recipe parsing status</p>
              <StatusBadge status={recipe.status} />
            </div>
            <p className="text-muted-foreground">{recipe.statusSummary}</p>
            {recipe.statusReason ? (
              <p className="text-destructive">{recipe.statusReason}</p>
            ) : null}
          </div>
          <RecipeFlagButton recipeId={recipe.recipeId} isFlagged={recipe.isFlagged} />
        </Card>
      ) : null}

      {access.isAdmin && (
        <Card className="flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6">
          <div className="space-y-1">
            <p className="font-semibold">Recipe source and parsing</p>
            <p className="text-muted-foreground">
              {recipe.extractionSummary ??
                "This recipe has not been parsed into structured instructions yet."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2.5">
            {recipe.sourceUrl && (
              <Button asChild variant="secondary">
                <a href={recipe.sourceUrl} target="_blank" rel="noreferrer">
                  Source page
                  <Icon icon={ExternalLink} size="sm" />
                </a>
              </Button>
            )}
            <Button asChild variant="secondary">
              <AppTransitionLink href={`/settings/recipes/${recipe.recipeId}`}>
                Detailed settings
              </AppTransitionLink>
            </Button>
          </div>
        </Card>
      )}
    </PageShell>
  );
}

function RecipeByline({
  siteName,
  sourceUrl,
}: {
  siteName: string | null;
  sourceUrl: string | null;
}) {
  if (!siteName && !sourceUrl) {
    return null;
  }

  return (
    <p className="text-muted-foreground">
      {siteName ? (
        <>
          From{" "}
          {sourceUrl ? (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="-my-2.5 inline-flex min-h-11 items-center gap-1.5 font-semibold text-foreground underline underline-offset-4"
            >
              {siteName}
              <Icon icon={ExternalLink} size="sm" />
            </a>
          ) : (
            <strong className="text-foreground">{siteName}</strong>
          )}
        </>
      ) : (
        <>
          View{" "}
          <a
            href={sourceUrl ?? undefined}
            target="_blank"
            rel="noreferrer"
            className="-my-2.5 inline-flex min-h-11 items-center gap-1.5 font-semibold text-foreground underline underline-offset-4"
          >
            original recipe
            <Icon icon={ExternalLink} size="sm" />
          </a>
        </>
      )}
    </p>
  );
}

function EmptyRecipeState({
  status,
}: {
  status: string;
}) {
  return (
    <p className="text-muted-foreground">
      {status === "not_extracted"
        ? "This recipe is synced and waiting for structured recipe content."
        : "Structured recipe content is not available yet for this recipe."}
    </p>
  );
}
