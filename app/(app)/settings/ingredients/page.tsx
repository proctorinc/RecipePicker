import { AppTransitionLink } from "@/components/app-transition-link";
import { IngredientReviewTable } from "@/components/ingredient-review-table";
import { IngredientCatalog } from "@/components/ingredient-catalog";
import { PageIntro } from "@/components/page-shell";
import { SettingsPanel } from "@/components/settings-panel";
import { buttonVariants } from "@/components/ui/button";
import { requireHouseholdContext } from "@/lib/server/auth";
import { requireOwnerOrAdminSettingsAccess } from "@/lib/server/access";
import { isAuthorizationError } from "@/lib/server/errors";
import { notFound } from "next/navigation";
import { getHouseholdAiConnectionStatus } from "@/lib/server/ai-provider";
import { getIngredientCatalog, getIngredientReviewQueue } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;
const CATALOG_PAGE_SIZE = 25;

export default async function IngredientSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  try {
    await requireOwnerOrAdminSettingsAccess();
  } catch (error) {
    if (isAuthorizationError(error)) notFound();
    throw error;
  }

  const params = (await searchParams) ?? {};
  const rawPage = typeof params.page === "string" ? Number.parseInt(params.page, 10) : 1;
  const requestedPage = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawCatalogPage = typeof params.catalogPage === "string" ? Number.parseInt(params.catalogPage, 10) : 1;
  const requestedCatalogPage = Number.isInteger(rawCatalogPage) && rawCatalogPage > 0 ? rawCatalogPage : 1;
  const catalogQuery = typeof params.catalogQuery === "string" ? params.catalogQuery : "";
  const recipeId = typeof params.recipeId === "string" ? params.recipeId : undefined;
  const context = await requireHouseholdContext();
  const [queue, catalog, aiConnectionStatus] = await Promise.all([
    getIngredientReviewQueue(requestedPage, PAGE_SIZE, recipeId),
    getIngredientCatalog(requestedCatalogPage, CATALOG_PAGE_SIZE, catalogQuery),
    getHouseholdAiConnectionStatus(context.householdId),
  ]);
  const startItem = queue.totalCount === 0 ? 0 : (queue.page - 1) * queue.pageSize + 1;
  const endItem = queue.totalCount === 0 ? 0 : startItem + queue.items.length - 1;
  const recipeParam = recipeId ? `&recipeId=${encodeURIComponent(recipeId)}` : "";
  const previousHref = queue.page > 2 ? `/settings/ingredients?page=${queue.page - 1}${recipeParam}` : `/settings/ingredients${recipeId ? `?recipeId=${encodeURIComponent(recipeId)}` : ""}`;
  const nextHref = `/settings/ingredients?page=${queue.page + 1}${recipeParam}`;

  return (
    <>
      <PageIntro title="Ingredients" />

      <SettingsPanel
        title="To review"
        description={recipeId ? "Showing one recipe's ingredients." : undefined}
        order={1}
      >
        <IngredientReviewTable
          items={queue.items}
          page={queue.page}
          recipeId={recipeId ?? null}
          aiEnabled={aiConnectionStatus === "active"}
        />
        {queue.totalCount > 0 ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[0.9375rem] text-muted-foreground">
            <p>
              {startItem}–{endItem} of {queue.totalCount}
            </p>
            {queue.totalPages > 1 ? (
              <div className="flex items-center gap-2">
                <PageLink href={queue.page > 1 ? previousHref : null}>Previous</PageLink>
                <PageLink href={queue.page < queue.totalPages ? nextHref : null}>Next</PageLink>
              </div>
            ) : null}
          </div>
        ) : null}
      </SettingsPanel>

      <SettingsPanel id="catalog" title="Catalog" description="Group ingredients into families, or merge duplicates." order={2}>
        <IngredientCatalog catalog={catalog} recipeId={recipeId} />
      </SettingsPanel>
    </>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }) {
  const className = buttonVariants({ variant: "secondary", className: "aria-disabled:pointer-events-none aria-disabled:opacity-50" });
  return href
    ? <AppTransitionLink href={href} className={className}>{children}</AppTransitionLink>
    : <span aria-disabled="true" className={className}>{children}</span>;
}
