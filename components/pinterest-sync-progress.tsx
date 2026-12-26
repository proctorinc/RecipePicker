"use client";

import { Info } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { ActivityIndicator } from "@/components/activity-indicator";
import { Icon } from "@/components/ui/icon";
import {
  formatPinterestSyncTimeRemaining,
  getPinterestSyncProgressDisplay,
} from "@/lib/pinterest-sync-progress";
import {
  announcePinterestSync,
  claimPinterestSyncRefresh,
  followPinterestSync,
  type PinterestSyncStatusRun as SyncProgressRun,
} from "@/lib/pinterest-sync-poller";

export function PinterestSyncProgress({ run }: { run: SyncProgressRun }) {
  const router = useRouter();
  const [currentRun, setCurrentRun] = useState(run);

  useEffect(() => {
    setCurrentRun(run);
  }, [run]);

  const activeRunId = currentRun.status === "running" ? currentRun.syncRunId : null;
  useEffect(() => {
    if (run.status === "running") announcePinterestSync(run);
  }, [run]);

  useEffect(() => {
    if (!activeRunId) return;
    return followPinterestSync(activeRunId, (nextRun) => {
      if (nextRun) setCurrentRun(nextRun);
      if (nextRun?.status !== "running" && claimPinterestSyncRefresh(activeRunId)) router.refresh();
    });
  }, [activeRunId, router]);

  if (currentRun.status !== "running") return null;
  const display = getPinterestSyncProgressDisplay(currentRun);

  return (
    <div className="rounded-tile bg-secondary p-4 text-[0.9375rem]">
      <div className="flex items-center gap-2 font-semibold">
        <ActivityIndicator label="Pinterest sync in progress" />
        <span>Pinterest sync in progress</span>
      </div>

      {display.state === "count_only" ? (
        <p className="mt-2 text-muted-foreground">{display.processedPinCount} pins processed</p>
      ) : null}

      {display.state === "auto" ? (
        <div
          aria-label="Pinterest new-pin sync progress"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={display.percentComplete}
          className="mt-2 h-2 overflow-hidden rounded-full bg-card"
          role="progressbar"
        >
          <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-kitchen" style={{ width: `${display.percentComplete}%` }} />
        </div>
      ) : null}

      {display.state === "normal" ? (
        <div className="mt-2 space-y-2">
          <div className="flex items-center text-muted-foreground">
            <span>{display.processedPinCount} / {display.expectedPinCount} pins</span>
            <ProgressInfo />
          </div>
          <div
            aria-label={`${display.percentComplete}% complete`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={display.percentComplete}
            className="h-2 overflow-hidden rounded-full bg-card"
            role="progressbar"
          >
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-kitchen" style={{ width: `${display.percentComplete}%` }} />
          </div>
          <p className="text-muted-foreground">{display.percentComplete}% complete</p>
          {display.timeRemainingMs !== null ? <p className="text-muted-foreground">Time remaining: {formatPinterestSyncTimeRemaining(display.timeRemainingMs)}</p> : null}
        </div>
      ) : null}

      {display.state === "overtime" ? (
        <div className="mt-2 flex items-center gap-2 text-muted-foreground">
          <ActivityIndicator label="Processing additional pins" />
          <span>{display.processedPinCount} pins processed · Processing additional pins</span>
        </div>
      ) : null}
    </div>
  );
}

function ProgressInfo() {
  return (
    <span className="group relative inline-flex">
      <button aria-label="About Pinterest sync progress" className="-my-3 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" type="button">
        <Icon icon={Info} size="sm" />
      </button>
      <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-64 -translate-x-1/2 rounded-tile bg-foreground px-4 py-3 text-sm text-background opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" role="tooltip">
        Pin totals and time remaining are approximate and are based on the most recent successful sync of this type.
      </span>
    </span>
  );
}
