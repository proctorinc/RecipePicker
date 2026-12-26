import { PageGlow } from "@/components/page-glow";
import { PageIntro, PageShell } from "@/components/page-shell";
import { TagCollections } from "@/components/tag-collections";
import { getRecipeTagCollections } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function TagsPage() {
  const collections = await getRecipeTagCollections();
  const glow = collections.flatMap((collection) => collection.previewRecipes).find((recipe) => recipe.imageUrl);

  return (
    <PageShell className="max-w-none">
      <PageGlow imageUrl={glow?.imageUrl} color={glow?.dominantColor} />
      <PageIntro title="Collections" />
      <TagCollections collections={collections} />
    </PageShell>
  );
}
