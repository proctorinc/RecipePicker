import { Bookmark, Hash } from "lucide-react";
import { notFound } from "next/navigation";

import { HomeFeedShell } from "@/components/home-feed-shell";
import { PageShell } from "@/components/page-shell";
import { Icon } from "@/components/ui/icon";
import { readFeedFilters } from "@/lib/feed-filters";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getFeedPinsPage, getRecipeTag } from "@/lib/server/queries";
import { SAVE_FOR_LATER_TAG_NORMALIZED_NAME } from "@/lib/recipe-tags";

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
  const [{ householdId }, tag] = await Promise.all([requireHouseholdContext(), getRecipeTag(tagId)]);
  if (!tag) notFound();
  const page = await getFeedPinsPage({ tagId, searchText: query, filters });
  const CollectionIcon = tag.name.toLocaleLowerCase() === SAVE_FOR_LATER_TAG_NORMALIZED_NAME
    ? Bookmark
    : Hash;
  return (
    <PageShell>
      <HomeFeedShell
        householdId={householdId}
        initialPage={page}
        initialQuery={query}
        initialFilters={filters}
        tagId={tagId}
        header={
          <div className="px-2">
            <h1 className="flex items-center gap-2 font-[family-name:var(--font-serif)] text-3xl font-semibold">
              <Icon icon={CollectionIcon} size="md" />
              {tag.name}
            </h1>
            <p className="text-sm text-muted-foreground">
              Recipes in this collection
            </p>
          </div>
        }
      />
    </PageShell>
  );
}
