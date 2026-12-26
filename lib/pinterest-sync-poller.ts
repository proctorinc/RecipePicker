import { PINTEREST_SYNC_STALE_MS, type PinterestSyncProgressRun } from "@/lib/pinterest-sync-progress";

export type PinterestSyncStatusRun = PinterestSyncProgressRun & {
  syncRunId: string;
  completedAt: string | null;
  pinCount: number;
  message: string | null;
};

type Listener = (run: PinterestSyncStatusRun | null) => void;

type Poller = {
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout> | null;
  delayMs: number;
  lastProgress: string;
  lastProgressAt: number;
  inFlight: boolean;
  stop: () => void;
};

const MIN_DELAY_MS = 3_000;
const MAX_DELAY_MS = 15_000;
const SYNC_STARTED_EVENT = "pinterest-sync-started";
const pollers = new Map<string, Poller>();
const refreshedRunIds = new Set<string>();

/**
 * Follows one running sync, however many components show it. Polls only while
 * the tab is visible, slows down when nothing changes, and reports `null` once
 * the run can no longer be followed.
 */
export function followPinterestSync(syncRunId: string, listener: Listener) {
  const poller = pollers.get(syncRunId) ?? startPoller(syncRunId);
  poller.listeners.add(listener);
  return () => {
    poller.listeners.delete(listener);
    if (poller.listeners.size === 0) poller.stop();
  };
}

/** True for the first caller only, so a finished sync refreshes the page once. */
export function claimPinterestSyncRefresh(syncRunId: string) {
  if (refreshedRunIds.has(syncRunId)) return false;
  refreshedRunIds.add(syncRunId);
  return true;
}

export function announcePinterestSync(run: PinterestSyncStatusRun) {
  refreshedRunIds.delete(run.syncRunId);
  window.dispatchEvent(new CustomEvent(SYNC_STARTED_EVENT, { detail: run }));
}

export function onPinterestSyncAnnounced(listener: (run: PinterestSyncStatusRun) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<PinterestSyncStatusRun>).detail);
  window.addEventListener(SYNC_STARTED_EVENT, handler);
  return () => window.removeEventListener(SYNC_STARTED_EVENT, handler);
}

/** Loads one run, or the kitchen's active run when no ID is given. */
export async function fetchPinterestSyncStatus(syncRunId?: string) {
  const query = syncRunId ? `?syncRunId=${encodeURIComponent(syncRunId)}` : "";
  const response = await fetch(`/api/pinterest/sync-status${query}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Sync status request failed (${response.status}).`);
  return ((await response.json()) as { run: PinterestSyncStatusRun | null }).run;
}

function startPoller(syncRunId: string): Poller {
  const schedule = () => {
    if (poller.timer) clearTimeout(poller.timer);
    poller.timer = document.hidden || !pollers.has(syncRunId)
      ? null
      : setTimeout(() => void poll(), poller.delayMs);
  };
  const finish = (run: PinterestSyncStatusRun | null) => {
    const listeners = [...poller.listeners];
    poller.stop();
    for (const listener of listeners) listener(run);
  };
  const poll = async () => {
    if (poller.inFlight) return;
    poller.inFlight = true;
    try {
      const run = await fetchPinterestSyncStatus(syncRunId);
      if (pollers.get(syncRunId) !== poller) return;
      if (!run || run.status !== "running") return finish(run);

      const progress = `${run.startedAt}:${run.processedPinCount}`;
      if (progress !== poller.lastProgress) {
        poller.lastProgress = progress;
        poller.lastProgressAt = Date.now();
        poller.delayMs = MIN_DELAY_MS;
      } else {
        poller.delayMs = Math.min(poller.delayMs * 1.5, MAX_DELAY_MS);
      }
      for (const listener of [...poller.listeners]) listener(run);
    } catch {
      // Keep the last known progress visible through a transient network error.
      poller.delayMs = Math.min(poller.delayMs * 2, MAX_DELAY_MS);
    } finally {
      poller.inFlight = false;
    }
    if (pollers.get(syncRunId) !== poller) return;
    if (Date.now() - poller.lastProgressAt > PINTEREST_SYNC_STALE_MS) return finish(null);
    schedule();
  };
  const onVisibilityChange = () => {
    if (document.hidden) {
      if (poller.timer) clearTimeout(poller.timer);
      poller.timer = null;
    } else {
      poller.lastProgressAt = Date.now();
      poller.delayMs = MIN_DELAY_MS;
      void poll();
    }
  };
  const poller: Poller = {
    listeners: new Set(),
    timer: null,
    delayMs: MIN_DELAY_MS,
    lastProgress: "",
    lastProgressAt: Date.now(),
    inFlight: false,
    stop: () => {
      if (poller.timer) clearTimeout(poller.timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (pollers.get(syncRunId) === poller) pollers.delete(syncRunId);
    },
  };
  pollers.set(syncRunId, poller);
  document.addEventListener("visibilitychange", onVisibilityChange);
  schedule();
  return poller;
}
