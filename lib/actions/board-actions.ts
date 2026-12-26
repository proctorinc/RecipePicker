"use server";

import { requireHouseholdContext, requireHouseholdRole } from "@/lib/server/auth";
import { requireAdminAccess } from "@/lib/server/access";
import { openDatabase } from "@/lib/server/database";
import { boardSyncSubscriptions } from "@/lib/server/db";
import { isUserFacingError } from "@/lib/server/errors";
import { logError, withActionLogging } from "@/lib/server/logger";
import {
  cancelPinterestSync,
  PinterestSyncBusyError,
  requestPinterestSync,
  retryPinterestSync,
} from "@/lib/server/sync";
import {
  revalidateAll,
  recipeScopedPaths,
  toErrorState,
  toOptionalString,
} from "@/lib/actions/helpers";
import type { ActionState } from "@/lib/actions/types";

function revalidatePinterestPages(syncRunId?: string) {
  revalidateAll([
    ...recipeScopedPaths(),
    "/settings/pinterest",
    "/settings/pinterest/syncs",
    ...(syncRunId ? [`/settings/pinterest/syncs/${syncRunId}`] : []),
  ]);
}

export const forcePinterestResyncAction = withActionLogging(
  "action.force_pinterest_resync",
  async (_: ActionState, _formData: FormData): Promise<ActionState> => {
    try {
      const [context] = await Promise.all([
        requireHouseholdContext(),
        requireAdminAccess(),
      ]);
      const result = await requestPinterestSync({ householdId: context.householdId, trigger: "force", requestedByClerkUserId: context.clerkUserId });
      revalidatePinterestPages();
      return {
        status: "success",
        message: "Force resync queued.",
        data: { redirectTo: `/settings/pinterest/syncs/${result.syncRunId}` },
      };
    } catch (error) {
      return toErrorState(error, "Unable to force Pinterest resync.");
    }
  },
);

export const retryPinterestSyncAction = withActionLogging(
  "action.retry_pinterest_sync",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const syncRunId = String(formData.get("syncRunId") ?? "").trim();
    if (!syncRunId) return { status: "error", message: "Sync run is required." };
    try {
      const context = await requireHouseholdRole("owner");
      await retryPinterestSync({ householdId: context.householdId, syncRunId });
      revalidatePinterestPages(syncRunId);
      return { status: "success", message: "Pinterest sync retry queued." };
    } catch (error) {
      return toErrorState(error, "Unable to retry Pinterest sync.");
    }
  },
);

export const cancelPinterestSyncAction = withActionLogging(
  "action.cancel_pinterest_sync",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const syncRunId = String(formData.get("syncRunId") ?? "").trim();
    if (!syncRunId) return { status: "error", message: "Sync run is required." };
    try {
      const context = await requireHouseholdRole("owner");
      const cancelled = await cancelPinterestSync({ householdId: context.householdId, syncRunId });
      revalidatePinterestPages(syncRunId);
      return cancelled
        ? { status: "success", message: "Pinterest sync cancelled." }
        : { status: "error", message: "This sync is no longer active." };
    } catch (error) {
      return toErrorState(error, "Unable to cancel Pinterest sync.");
    }
  },
);

export const setBoardSyncEnabledAction = withActionLogging(
  "action.set_board_sync_enabled",
  async (
    _: ActionState,
    formData: FormData,
  ): Promise<ActionState> => {
    const boardId = String(formData.get("boardId") ?? "").trim();
    const boardName = toOptionalString(formData.get("boardName"));
    const syncEnabled =
      String(formData.get("syncEnabled") ?? "").trim() === "true";

    if (!boardId) {
      return { status: "error", message: "Board ID is required." };
    }

    const label = boardName ?? boardId;
    try {
      const context = await requireHouseholdRole("owner");
      await saveBoardSubscription({ householdId: context.householdId, boardId, boardName, syncEnabled });

      if (!syncEnabled) {
        revalidatePinterestPages();
        return { status: "success", message: `Disabled sync for ${label}.` };
      }

      try {
        const result = await requestPinterestSync({
          householdId: context.householdId,
          trigger: "manual",
          requestedByClerkUserId: context.clerkUserId,
          boardId,
          boardName,
        });
        revalidatePinterestPages();
        return {
          status: "success",
          message: `Added ${label} to synced boards. Sync and recipe parsing are queued.`,
          data: { redirectTo: `/settings/pinterest/syncs/${result.syncRunId}` },
        };
      } catch (error) {
        // The board is already saved, so a later sync picks it up.
        if (!isUserFacingError(error)) logError("pinterest.sync.board_start_failed", error);
        revalidatePinterestPages();
        return {
          status: "success",
          message: error instanceof PinterestSyncBusyError
            ? `Added ${label}. A sync is already running, so this board will be included in the next one.`
            : `Added ${label}. Its sync could not start now, so it will be included in the next one.`,
        };
      }
    } catch (error) {
      return toErrorState(error, "Unable to update board sync selection.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        boardId: String(formData.get("boardId") ?? "").trim() || null,
      },
      result: {
        syncEnabled: String(formData.get("syncEnabled") ?? "").trim() === "true",
      },
    }),
  },
);

async function saveBoardSubscription(args: {
  householdId: string;
  boardId: string;
  boardName: string | null;
  syncEnabled: boolean;
}) {
  const { db, sqlite } = await openDatabase();
  try {
    const now = new Date().toISOString();
    await db.insert(boardSyncSubscriptions)
      .values({
        householdId: args.householdId,
        pinterestBoardId: args.boardId,
        boardName: args.boardName,
        syncEnabled: args.syncEnabled,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [boardSyncSubscriptions.householdId, boardSyncSubscriptions.pinterestBoardId],
        set: { boardName: args.boardName, syncEnabled: args.syncEnabled, updatedAt: now },
      })
      .run();
  } finally {
    await sqlite.close();
  }
}
