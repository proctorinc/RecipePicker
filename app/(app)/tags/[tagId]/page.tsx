import { notFound } from "next/navigation";

import { HomeFeedShell } from "@/components/home-feed-shell";
import { PageGlow } from "@/components/page-glow";
import { PageIntro, PageShell } from "@/components/page-shell";
import { formatRecipeCount } from "@/components/tag-collections";
import { readFeedFilters } from "@/lib/feed-filters";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getFeedPinsPage, getRecipeTagCollections } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function TagPage({
  params,
  searchParams,
}: {
  params: Promise<{ tagId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ tagId }, feedParams] = await Promise.all([params, searchParams]);
  const query = typeof feedParams.q === "string" ? feedParams.q : "";
  const filters = readFeedFilters(feedParams);
  const [{ householdId }, collections] = await Promise.all([requireHouseholdContext(), getRecipeTagCollections()]);
  const collection = collections.find((entry) => entry.tagId === tagId);
  if (!collection) notFound();
  const page = await getFeedPinsPage({ tagId, searchText: query, filters });
  const glow = collection.previewRecipes[0];

  return (
    <PageShell className="max-w-none">
      <PageGlow imageUrl={glow?.imageUrl} color={glow?.dominantColor} />
      <HomeFeedShell
        householdId={householdId}
        initialPage={page}
        initialQuery={query}
        initialFilters={filters}
        tagId={tagId}
        header={<PageIntro title={collection.name} description={formatRecipeCount(collection.recipeCount)} />}
      />
    </PageShell>
  );
}
