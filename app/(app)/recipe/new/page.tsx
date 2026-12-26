import { CustomRecipeForm } from "@/components/custom-recipe-form";
import { PageIntro, PageShell } from "@/components/page-shell";
import { getCustomRecipeBoardOptions } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function NewRecipePage() {
  const { boards, canPublish } = await getCustomRecipeBoardOptions();

  return (
    <PageShell>
      <PageIntro title="Add a recipe" />
      <CustomRecipeForm boards={boards} canPublish={canPublish} />
    </PageShell>
  );
}
