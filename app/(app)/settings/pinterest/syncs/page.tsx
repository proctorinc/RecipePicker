import { notFound } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";
import { LocalDateTime } from "@/components/local-date-time";
import { PageIntro } from "@/components/page-shell";
import { EmptyNote, SettingsChevron, SettingsPanel } from "@/components/settings-panel";
import { SyncStatusBadge } from "@/components/sync-status-badge";
import { isAuthorizationError } from "@/lib/server/errors";
import { getPinterestSyncHistory } from "@/lib/server/queries";
import { formatPinterestSyncTrigger } from "@/lib/server/sync";
import { requireOwnerOrAdminIntegrationAccess } from "@/lib/server/access";

export const dynamic = "force-dynamic";

export default async function PinterestSyncHistoryPage() {
  try {
    await requireOwnerOrAdminIntegrationAccess();
  } catch (error) {
    if (isAuthorizationError(error)) notFound();
    throw error;
  }
  const runs = await getPinterestSyncHistory();

  return (
    <>
      <PageIntro title="Sync history" />
      <SettingsPanel order={1}>
        {runs.length === 0 ? <EmptyNote>No syncs have run yet.</EmptyNote> : (
          <ul className="-my-2 divide-y divide-border">
            {runs.map((run) => (
              <li key={run.syncRunId}>
                <AppTransitionLink
                  href={`/settings/pinterest/syncs/${run.syncRunId}`}
                  className="group flex items-center gap-4 rounded-tile py-3.5 outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring active:opacity-60"
                  pendingClassName="opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold"><LocalDateTime value={run.startedAt} /></span>
                    <span className="block text-sm text-muted-foreground">{formatPinterestSyncTrigger(run.trigger)}</span>
                    <span className="block text-sm text-muted-foreground">
                      {run.createdRecipeCount + run.removedRecipeCount + run.restoredRecipeCount === 0
                        ? "No changes"
                        : `${run.createdRecipeCount} added · ${run.removedRecipeCount} removed · ${run.restoredRecipeCount} restored`}
                    </span>
                  </span>
                  <SyncStatusBadge status={run.status} />
                  <SettingsChevron />
                </AppTransitionLink>
              </li>
            ))}
          </ul>
        )}
      </SettingsPanel>
    </>
  );
}
