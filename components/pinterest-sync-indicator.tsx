"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import {
  claimPinterestSyncRefresh,
  followPinterestSync,
  onPinterestSyncAnnounced,
  type PinterestSyncStatusRun as SyncRun,
} from "@/lib/pinterest-sync-poller";
import { getPinterestSyncProgressDisplay } from "@/lib/pinterest-sync-progress";

export function PinterestSyncIndicator({ initialRun }: { initialRun: SyncRun | null }) {
  const router = useRouter();
  const [run, setRun] = useState<SyncRun | null>(initialRun);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  useEffect(() => {
    setRun(initialRun);
  }, [initialRun]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      "--pinterest-sync-indicator-height",
      run?.status === "running" ? "2.5rem" : "0px",
    );

    return () => {
      root.style.removeProperty("--pinterest-sync-indicator-height");
    };
  }, [run?.status]);

  useEffect(() => onPinterestSyncAnnounced(setRun), []);

  const activeRunId = run?.status === "running" ? run.syncRunId : null;
  useEffect(() => {
    if (!activeRunId) return;
    return followPinterestSync(activeRunId, (nextRun) => {
      setRun(nextRun);
      if (nextRun?.status !== "running" && claimPinterestSyncRefresh(activeRunId)) router.refresh();
    });
  }, [activeRunId, router]);

  if (!run || run.status !== "running") return null;

  const display = getPinterestSyncProgressDisplay(run);
  const expectedPinCount = display.state === "normal" ? display.expectedPinCount : null;
  const percentComplete = display.state === "normal" || display.state === "auto" ? display.percentComplete : 0;
  const timeRemainingMs = display.state === "normal" ? display.timeRemainingMs : null;
  const timeRemaining = timeRemainingMs !== null
    ? formatCompactTimeRemaining(timeRemainingMs)
    : null;
  const isAutoSync = display.state === "auto";
  const progressLabel = isAutoSync
    ? "New pins are syncing"
    : expectedPinCount === null
    ? `${display.processedPinCount} pins synced`
    : `${display.processedPinCount} / ${expectedPinCount} pins synced (${percentComplete}%)`;

  return (
    <>
      <div className="fixed inset-x-0 top-[var(--shell-top)] z-40 flex justify-center">
        <button
          aria-describedby="pinterest-sync-tooltip"
          aria-label={`Pinterest is syncing: ${progressLabel}. Show details.`}
          aria-expanded={tooltipOpen}
          className="relative h-8 animate-fade rounded-full bg-card text-foreground outline-none before:absolute before:-inset-x-2 before:-inset-y-1.5 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setTooltipOpen((open) => !open)}
          onMouseEnter={() => setTooltipOpen(true)}
          onMouseLeave={() => setTooltipOpen(false)}
          type="button"
        >
          <span className="relative flex h-full items-center overflow-hidden rounded-full px-4 text-sm font-medium tabular-nums">
            <span className="absolute inset-y-0 left-0 bg-secondary transition-[width] duration-500 ease-kitchen" style={{ width: `${percentComplete}%` }} />
            <span className="relative">{isAutoSync ? "Syncing new pins" : expectedPinCount === null ? `Syncing pins, ${display.processedPinCount} so far` : `Syncing pins, ${percentComplete}%`}</span>
          </span>
          <span
            className={`absolute left-1/2 top-full mt-1.5 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-tile bg-foreground px-4 py-2.5 text-left text-sm font-normal text-background transition-opacity ${tooltipOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
            id="pinterest-sync-tooltip"
            role="tooltip"
          >
            Pinterest is syncing. {progressLabel}.{timeRemaining ? ` Estimated time remaining: ${timeRemaining}.` : ""}
          </span>
        </button>
      </div>
      {/* Same height as the variable, which `.bleed` pulls back in one go. */}
      <div aria-hidden="true" className="h-[var(--pinterest-sync-indicator-height)]" />
    </>
  );
}

function formatCompactTimeRemaining(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
