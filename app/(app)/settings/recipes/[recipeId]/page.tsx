import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { LocalDateTime } from "@/components/local-date-time";
import { RecipeSettingsWorkspace } from "@/components/recipe-settings-workspace";
import { EmptyNote, Fact, FactList, Notice, SettingsPanel } from "@/components/settings-panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { extractRecipeAction, rerunRecipeAction } from "@/lib/actions/operations";
import { getRecipeOpsDetail } from "@/lib/server/queries";
import { requireOwnerOrAdminSettingsAccess } from "@/lib/server/access";
import { isAuthorizationError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export default async function RecipeOpsDetailPage({ params }: { params: Promise<{ recipeId: string }> }) {
  try {
    await requireOwnerOrAdminSettingsAccess();
  } catch (error) {
    if (isAuthorizationError(error)) notFound();
    throw error;
  }

  const { recipeId } = await params;
  const detail = await getRecipeOpsDetail(recipeId);

  if (!detail) {
    notFound();
  }

  const hasParsedBefore = detail.hasRecipeContent || Boolean(detail.latestExtractionStatus);
  const recipeAction = hasParsedBefore ? rerunRecipeAction : extractRecipeAction;
  const recipeActionLabel = hasParsedBefore ? "Re-fetch and re-parse" : "Extract recipe";

  return (
    <>
      <header className="flex animate-rise flex-col items-start gap-3 px-1.5 pt-3 md:pt-6">
        <h1 className="text-[2.125rem] font-bold leading-[1.08]">{detail.title}</h1>
        <StatusBadge status={detail.status} />
      </header>

      <SettingsPanel title="Status" description={detail.plainLanguageStatus} order={1}>
        <FactList>
          <Fact label="Recipe content">{detail.hasRecipeContent ? "Ready to review" : "Not available yet"}</Fact>
          <Fact label="Ingredient reviews">
            {detail.ingredientReviewCount > 0 ? `${detail.ingredientReviewCount} pending` : "None pending"}
          </Fact>
          <Fact label="Latest extraction">
            {detail.latestExtractionStatus ? capitalize(detail.latestExtractionStatus.replaceAll("_", " ")) : "None yet"}
          </Fact>
          {detail.latestFetchAt ? <Fact label="Last fetch"><LocalDateTime value={detail.latestFetchAt} /></Fact> : null}
          <Fact label="Board"><span className="break-all">{detail.boardId ?? "Added here"}</span></Fact>
        </FactList>
        <div className="mt-4 flex flex-wrap gap-2">
          <ActionForm action={recipeAction} fields={{ recipeId: String(detail.recipeId) }}>
            {recipeActionLabel}
          </ActionForm>
          <Button asChild variant="secondary">
            <Link href={`/recipe/${detail.recipeId}`}>Open recipe</Link>
          </Button>
          {detail.sourceUrl ? (
            <Button asChild variant="secondary">
              <a href={detail.sourceUrl} target="_blank" rel="noreferrer">
                Source
                <Icon icon={ExternalLink} size="sm" />
              </a>
            </Button>
          ) : null}
        </div>
      </SettingsPanel>

      <SettingsPanel title="What needs attention" description={detail.recommendedNextStep} order={2}>
        {detail.latestAttentionReason ? <Notice tone="warning">{detail.latestAttentionReason}</Notice> : null}
        {detail.actionableIssues.length > 0 ? (
          <ul className="mt-2 divide-y divide-border">
            {detail.actionableIssues.map((issue) => <li key={issue} className="py-3 last:pb-0">{issue}</li>)}
          </ul>
        ) : null}
      </SettingsPanel>

      <RecipeSettingsWorkspace detail={detail} />

      <SettingsPanel title="Page preview" description="How the source page looked when it was last read.">
        {detail.latestPagePreviewDataUrl ? (
          <img
            src={detail.latestPagePreviewDataUrl}
            alt={`Preview of ${detail.title} source page`}
            className="block h-auto w-full rounded-tile"
          />
        ) : (
          <EmptyNote>No preview yet. Fetching the page again may save one.</EmptyNote>
        )}
      </SettingsPanel>
    </>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
