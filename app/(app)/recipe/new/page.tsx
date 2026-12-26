import { Plus } from "lucide-react";

import { AddRecipes } from "@/components/add-recipes";
import { PageShell } from "@/components/page-shell";
import { Icon } from "@/components/ui/icon";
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
      <div className="flex items-center gap-3 px-2">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Icon icon={Plus} size="md" />
        </div>
        <div>
          <h1 className="font-[family-name:var(--font-serif)] text-3xl font-semibold">Add recipes</h1>
          <p className="text-sm text-muted-foreground">Paste links from any recipe site, or type in your own.</p>
        </div>
      </div>
      <AddRecipes initialText={initialText} boards={boards} canPublish={canPublish} />
    </PageShell>
  );
}
