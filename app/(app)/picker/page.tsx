import { notFound } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { RecipePicker } from "@/components/recipe-picker";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getFeedPinsPage } from "@/lib/server/queries";
import { getRecipePickerInitialState } from "@/lib/server/recipe-picker";

export const dynamic = "force-dynamic";

export default async function PickerPage() {
  const access = await getCurrentUserAccess();

  if (!access.isPremium) {
    notFound();
  }

  const { householdId } = await requireHouseholdContext();
  const [initialState, library] = await Promise.all([
    getRecipePickerInitialState(householdId),
    getFeedPinsPage({ pageSize: 8 }),
  ]);
  const libraryPhotos = library.items
    .filter((item) => item.imageUrl)
    .slice(0, 5)
    .map(({ imageUrl, previewImageUrl }) => ({ imageUrl, previewImageUrl }));

  return (
    <PageShell className="max-w-6xl">
      <RecipePicker initialState={initialState} libraryPhotos={libraryPhotos} />
    </PageShell>
  );
}
