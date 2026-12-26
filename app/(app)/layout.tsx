import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";
import { KitchenTimeZoneDetector } from "@/components/kitchen-time-zone-detector";
import { PinterestSyncIndicator } from "@/components/pinterest-sync-indicator";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import {
  getActivePinterestSyncRunProgress,
  getHouseholdCookRatingsView,
} from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [household, access, activePinterestSync, cooks] = await Promise.all([
    requireHouseholdContext(),
    getCurrentUserAccess(),
    getActivePinterestSyncRunProgress(),
    getHouseholdCookRatingsView(),
  ]);

  return (
    <AppShell
      householdName={household.householdName}
      householdLogoUrl={household.householdLogoUrl}
      cooks={cooks}
      showAiPicker={access.isPremium}
      showSettings
      mobileProfileLinksToSettings
      topContent={<PinterestSyncIndicator initialRun={activePinterestSync ?? null} />}
    >
      {household.role === "owner" && household.householdTimeZone === "UTC" ? (
        <KitchenTimeZoneDetector householdId={household.householdId} />
      ) : null}
      {children}
    </AppShell>
  );
}
