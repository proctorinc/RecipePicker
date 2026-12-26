"use client";

import { useEffect } from "react";

import { announcePinterestSync, fetchPinterestSyncStatus } from "@/lib/pinterest-sync-poller";

const LAST_CHECK_KEY = "pinterest-sync-last-check";
const CHECK_INTERVAL_MS = 10 * 60 * 1000;

export function FeedSyncTrigger() {
  useEffect(() => {
    if (!claimSyncCheck()) return;

    void (async () => {
      try {
        const response = await fetch("/api/pinterest/sync-if-needed", {
          method: "POST",
          cache: "no-store",
        });
        if (!response.ok) return;
        const { status, syncRunId } = (await response.json()) as { status: string; syncRunId?: string };
        if (status !== "triggered" && status !== "skipped_locked") return;
        const run = await fetchPinterestSyncStatus(syncRunId);
        if (run?.status === "running") announcePinterestSync(run);
      } catch {
        // The feed should stay usable even if background sync cannot start.
      }
    })();
  }, []);

  return null;
}

function claimSyncCheck() {
  try {
    const lastCheck = Number(window.sessionStorage.getItem(LAST_CHECK_KEY));
    if (Date.now() - lastCheck < CHECK_INTERVAL_MS) return false;
    window.sessionStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
  } catch {
    // Storage can be unavailable; the server applies its own cooldown.
  }
  return true;
}
