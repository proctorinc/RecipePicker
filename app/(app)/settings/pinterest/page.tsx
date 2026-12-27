import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { AppTransitionLink } from "@/components/app-transition-link";
import { BoardSyncPicker } from "@/components/board-sync-picker";
import { LocalDateTime } from "@/components/local-date-time";
import { PageIntro } from "@/components/page-shell";
import { PinterestAutoSyncToggle } from "@/components/pinterest-auto-sync-toggle";
import { PinterestConnectionSettings } from "@/components/pinterest-connection-settings";
import { PinterestSyncProgress } from "@/components/pinterest-sync-progress";
import { PinterestSyncTimeZoneSettings } from "@/components/pinterest-sync-time-zone-settings";
import { EmptyNote, Fact, FactList, Notice, SettingsPanel } from "@/components/settings-panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  setBoardSyncEnabledAction,
  forcePinterestResyncAction,
} from "@/lib/actions/board-actions";
import {
  requireOwnerOrAdminIntegrationAccess,
} from "@/lib/server/access";
import { formatTimeUntil } from "@/lib/pinterest-sync-progress";
import { isAuthorizationError } from "@/lib/server/errors";
import { logWarn, serializeError } from "@/lib/server/logger";
import {
  type PinterestConnectionStatus,
  getPinterestConnectionSummary,
  listRemotePinterestBoards,
} from "@/lib/server/pinterest";
import { getBoardSyncOptions, getPinterestSyncHistory } from "@/lib/server/queries";
import {
  formatPinterestAutoSyncFrequency,
  getNextPinterestAutoSyncEligibleAt,
} from "@/lib/server/sync";
import { formatRelativeTimeShort } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function PinterestSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const oauthError =
    typeof params.oauthError === "string" ? params.oauthError : null;
  let integrationAccess: Awaited<
    ReturnType<typeof requireOwnerOrAdminIntegrationAccess>
  >;

  try {
    integrationAccess = await requireOwnerOrAdminIntegrationAccess();
  } catch (error) {
    if (isAuthorizationError(error)) {
      notFound();
    }

    throw error;
  }

  const { household, access: appAccess } = integrationAccess;

  const connection = await getPinterestConnectionSummary(household.householdId);
  let boardsUnavailable = false;
  if (!["not_connected", "reauthorization_required", "revoked"].includes(connection.status)) {
    try {
      await listRemotePinterestBoards(household.householdId);
    } catch (error) {
      logWarn("pinterest.boards.load_failed", { error: serializeError(error) });
      boardsUnavailable = true;
    }
  }
  const [boards, syncRuns] = await Promise.all([
    getBoardSyncOptions(),
    getPinterestSyncHistory(1),
  ]);
  const latestSync = syncRuns[0] ?? null;
  const syncInProgress = latestSync?.status === "running";
  const syncedBoards = boards.filter((board) => board.syncEnabled);
  const totalPins = syncedBoards.reduce(
    (total, board) => total + board.pinCount,
    0,
  );
  const syncFrequency = formatPinterestAutoSyncFrequency(
    appAccess.subscriptionTier,
  );
  const canManagePinterest = household.role === "owner";
  const canManageAutoSync = appAccess.isActualAdmin;
  const canForcePinterestResync = appAccess.isActualAdmin;
  const requiresReconnect = [
    "expired",
    "reauthorization_required",
    "revoked",
  ].includes(connection.status);
  const nextSyncIn = formatTimeUntil(getNextPinterestAutoSyncEligibleAt({
    autoSyncEnabled: connection.autoSyncEnabled,
    lastSyncAttemptAt: connection.lastNewPinSyncAttemptAt ?? connection.lastSyncAttemptAt,
    subscriptionTier: appAccess.subscriptionTier,
  }));

  return (
    <>
      <PageIntro title="Integrations" />

      <SettingsPanel title="Pinterest" description="Optional. Bring in recipes from your boards." order={1}>
        <FactList>
          <Fact label="Status">
            <Badge variant={connectionTone(connection.status)}>
              {formatConnectionStatus(connection.status)}
            </Badge>
          </Fact>
          {connection.accountLabel ? <Fact label="Signed in as">{connection.accountLabel}</Fact> : null}
          <Fact label="Boards syncing">{syncedBoards.length}</Fact>
          <Fact label="Total pins">{totalPins}</Fact>
        </FactList>
        {oauthError ? <Notice tone="destructive" className="mt-2">{oauthError}</Notice> : null}
        {canManagePinterest ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {requiresReconnect || connection.status === "not_connected" ? (
              <a href="/api/pinterest/connect?returnTo=/settings/pinterest" className={buttonVariants()}>
                {connection.status === "not_connected" ? "Connect Pinterest" : "Reconnect"}
              </a>
            ) : null}
            {connection.status !== "not_connected" ? <PinterestConnectionSettings /> : null}
          </div>
        ) : null}
      </SettingsPanel>

      <SettingsPanel
        title="Boards"
        order={2}
        actions={canManagePinterest ? <BoardSyncPicker boards={boards} /> : null}
      >
        {boardsUnavailable ? (
          <Notice tone="destructive" className="mb-2">
            Pinterest boards could not be loaded, so new boards may be missing. Try again in a minute.
          </Notice>
        ) : null}
        {syncedBoards.length === 0 ? (
          <EmptyNote>
            {connection.status === "not_connected"
              ? "Connect Pinterest, then choose the boards you want."
              : "No boards are syncing yet."}
          </EmptyNote>
        ) : (
          <ul className="divide-y divide-border">
            {syncedBoards.map((board) => (
              <li key={board.boardId} className="flex items-center gap-3 py-3 last:pb-0">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{board.name ?? board.boardId}</p>
                  {board.name ? <p className="truncate text-sm text-muted-foreground">{board.boardId}</p> : null}
                  <p className="text-sm text-muted-foreground">
                    {board.pinCount} {board.pinCount === 1 ? "pin" : "pins"} · Last synced <LocalDateTime value={board.lastSyncedAt} />
                  </p>
                </div>
                {canManagePinterest ? (
                  <ActionForm
                    action={setBoardSyncEnabledAction}
                    fields={{ boardId: board.boardId, boardName: board.name ?? "", syncEnabled: "false" }}
                    buttonVariant="secondary"
                    confirmMessage={`Stop syncing ${board.name ?? "this board"}? Its recipes stay in your library.`}
                  >
                    Stop
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SettingsPanel>

      <SettingsPanel
        title="Sync"
        order={3}
        description={connection.status === "not_connected"
          ? "Once connected, new pins from your chosen boards are added for you."
          : `New pins are checked ${syncFrequency}. A full sync runs every night.`}
      >
        <div className="divide-y divide-border [&>*]:py-4 [&>:first-child]:pt-0 [&>:last-child]:pb-0">
          <div className="space-y-2">
            {latestSync?.status === "running" ? (
              <PinterestSyncProgress run={latestSync} />
            ) : latestSync ? (
              <p>
                {latestSync.status === "success" ? "Last sync succeeded" : latestSync.status === "cancelled" ? "Last sync was cancelled" : "Last sync failed"}{" "}
                {formatRelativeTimeShort(latestSync.startedAt)} · {latestSync.createdRecipeCount} added, {latestSync.removedRecipeCount} removed, {latestSync.restoredRecipeCount} restored.
                {latestSync.message ? ` ${latestSync.message}` : ""}
              </p>
            ) : (
              <p>No syncs yet.</p>
            )}
            {connection.status !== "not_connected" ? (
              <p className="text-muted-foreground">
                {!connection.autoSyncEnabled
                  ? "Automatic sync is off."
                  : syncInProgress
                    ? "Automatic sync is running now."
                    : nextSyncIn
                      ? `The next new-pin sync can run ${nextSyncIn}, when you open the feed.`
                      : "The next new-pin sync can run when you open the feed."}
              </p>
            ) : null}
            {connection.lastSyncError && connection.lastSyncError !== latestSync?.message ? <Notice tone="destructive">{connection.lastSyncError}</Notice> : null}
          </div>
          {canManageAutoSync && connection.status !== "not_connected" ? (
            <PinterestAutoSyncToggle enabled={connection.autoSyncEnabled} />
          ) : null}
          {canManagePinterest && connection.status !== "not_connected" ? (
            <PinterestSyncTimeZoneSettings timeZone={household.householdTimeZone} />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <AppTransitionLink
              href="/settings/pinterest/syncs"
              className={buttonVariants({ variant: "secondary" })}
              pendingClassName="opacity-60"
            >
              View sync history
            </AppTransitionLink>
            {canForcePinterestResync ? (
              <ActionForm action={forcePinterestResyncAction} buttonVariant="secondary">
                Force resync
              </ActionForm>
            ) : null}
          </div>
        </div>
      </SettingsPanel>
    </>
  );
}

function formatConnectionStatus(status: PinterestConnectionStatus) {
  switch (status) {
    case "active":
      return "Connected";
    case "expiring_soon":
      return "Token expiring soon";
    case "expired":
      return "Expired";
    case "reauthorization_required":
      return "Reconnect required";
    case "revoked":
      return "Revoked";
    case "not_connected":
      return "Not connected";
  }
}

function connectionTone(
  status: PinterestConnectionStatus,
): "success" | "secondary" | "destructive" | "warning" | "outline" {
  switch (status) {
    case "active":
      return "success";
    case "expiring_soon":
      return "warning";
    case "expired":
    case "reauthorization_required":
    case "revoked":
      return "destructive";
    case "not_connected":
      return "outline";
  }
}
