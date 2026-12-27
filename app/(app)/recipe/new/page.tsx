import { AddRecipes } from "@/components/add-recipes";
import { PageIntro, PageShell } from "@/components/page-shell";
import { getCustomRecipeBoardOptions } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function NewRecipePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ url }, { boards, canPublish }] = await Promise.all([searchParams, getCustomRecipeBoardOptions()]);
  // A share sheet or bookmarklet can fill in the box, but only the user submits it.
  const initialText = [url ?? []].flat().join("\n");

  return (
    <PageShell>
      <PageIntro title="Add recipes" />
      <AddRecipes initialText={initialText} boards={boards} canPublish={canPublish} />
    </PageShell>
  );
}
