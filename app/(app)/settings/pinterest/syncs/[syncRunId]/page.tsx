import { notFound } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";
import { LocalDateTime } from "@/components/local-date-time";
import { PageIntro } from "@/components/page-shell";
import { PinterestSyncProgress } from "@/components/pinterest-sync-progress";
import { ActionForm } from "@/components/action-form";
import { cancelPinterestSyncAction, retryPinterestSyncAction } from "@/lib/actions/board-actions";
import { EmptyNote, Fact, FactList, Notice, SettingsPanel } from "@/components/settings-panel";
import { SyncStatusBadge } from "@/components/sync-status-badge";
import { Badge } from "@/components/ui/badge";
import { isAuthorizationError } from "@/lib/server/errors";
import { getPinterestSyncRunDetail } from "@/lib/server/queries";
import { formatPinterestSyncTrigger } from "@/lib/server/sync";
import { requireOwnerOrAdminIntegrationAccess } from "@/lib/server/access";

export const dynamic = "force-dynamic";

export default async function PinterestSyncDetailPage({ params }: { params: Promise<{ syncRunId: string }> }) {
  try {
    await requireOwnerOrAdminIntegrationAccess();
  } catch (error) {
    if (isAuthorizationError(error)) notFound();
    throw error;
  }
  const { syncRunId } = await params;
  const detail = await getPinterestSyncRunDetail(syncRunId);
  if (!detail) notFound();

  const { run } = detail;

  return (
    <>
      <PageIntro title="Sync details" />

      <SettingsPanel order={1}>
        <FactList className="-my-2">
          <Fact label="Result"><SyncStatusBadge status={run.status} /></Fact>
          <Fact label="Started"><LocalDateTime value={run.startedAt} /></Fact>
          <Fact label="Trigger">{formatPinterestSyncTrigger(run.trigger)}</Fact>
          <Fact label="Boards">{run.boardCount}</Fact>
          {run.trigger !== "auto_new_pins" ? (
            <Fact label="Pins read">{run.status === "running" ? run.processedPinCount : run.pinCount}</Fact>
          ) : null}
          <Fact label="Added">{run.createdRecipeCount}</Fact>
          <Fact label="Removed / restored">{run.removedRecipeCount} / {run.restoredRecipeCount}</Fact>
        </FactList>
        {run.message ? <Notice tone="destructive" className="mt-4">{run.message}</Notice> : null}
        {run.status === "running" ? <div className="mt-4"><PinterestSyncProgress run={run} /></div> : null}
        {detail.isLatestRun && run.status === "error" && detail.job?.status === "error" ? (
          <ActionForm action={retryPinterestSyncAction} fields={{ syncRunId }} className="mt-4">Retry sync</ActionForm>
        ) : null}
        {detail.job?.status === "queued" || detail.job?.status === "running" ? (
          <ActionForm action={cancelPinterestSyncAction} fields={{ syncRunId }} buttonVariant="secondary" className="mt-4">Cancel sync</ActionForm>
        ) : null}
      </SettingsPanel>

      <SettingsPanel title="Changed recipes" order={2}>
        {detail.changes.length === 0 ? <EmptyNote>This sync did not change any recipes.</EmptyNote> : (
          <ul className="divide-y divide-border">
            {detail.changes.map((change) => (
              <li key={change.syncRecipeChangeId} className="flex items-center gap-4 py-3 last:pb-0">
                <div className="min-w-0 flex-1">
                  {change.recipeExists ? (
                    <AppTransitionLink
                      href={`/settings/recipes/${change.recipeId}`}
                      className="font-semibold underline-offset-4 hover:underline"
                    >
                      {change.title}
                    </AppTransitionLink>
                  ) : <p className="font-semibold">{change.title}</p>}
                  <p className="text-sm text-muted-foreground"><LocalDateTime value={change.createdAt} /></p>
                </div>
                <Badge variant="secondary" className="shrink-0 capitalize">{change.changeType}</Badge>
              </li>
            ))}
          </ul>
        )}
      </SettingsPanel>
    </>
  );
}
