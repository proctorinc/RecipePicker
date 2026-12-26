import { notFound } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { RecipePicker } from "@/components/recipe-picker";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getRecipePickerInitialState } from "@/lib/server/recipe-picker";

export const dynamic = "force-dynamic";

export default async function PickerPage() {
  const access = await getCurrentUserAccess();

  if (!access.isPremium) {
    notFound();
  }

  const { householdId } = await requireHouseholdContext();
  const initialState = await getRecipePickerInitialState(householdId);

  return (
    <PageShell className="max-w-6xl">
      <RecipePicker initialState={initialState} />
    </PageShell>
  );
}
