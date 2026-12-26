import type { ReactNode } from "react";

import { PageGlow } from "@/components/page-glow";
import { PageShell } from "@/components/page-shell";
import { SettingsBackLink } from "@/components/settings-back-link";
import { SettingsNav } from "@/components/settings-nav";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function SettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [household, access] = await Promise.all([
    requireHouseholdContext(),
    getCurrentUserAccess(),
  ]);

  return (
    <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10">
      <PageGlow />
      <aside className="hidden lg:block">
        <div className="sticky top-[var(--shell-top)] pt-6">
          <SettingsNav
            canManageSettings={household.role === "owner" || access.isActualAdmin}
            isAdmin={access.isActualAdmin}
          />
        </div>
      </aside>
      <PageShell className="min-w-0 max-w-none gap-2.5 md:gap-4 [&>header]:pb-2.5">
        <SettingsBackLink />
        {children}
      </PageShell>
    </div>
  );
}
