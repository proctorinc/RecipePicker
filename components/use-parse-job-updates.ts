"use client";

import { useEffect, useRef, useState } from "react";

import { FIRST_POLL_DELAY_MS, isParseJobActive, nextPollDelay } from "@/lib/parse-job-polling";
import type { RecipeParseJobSummary } from "@/types/view-models";

/**
 * Overlays live progress on the server-rendered jobs. Polls only active jobs in
 * a visible tab, backing off over time, and calls onFinished once per finish.
 */
export function useParseJobUpdates(jobs: RecipeParseJobSummary[], onFinished: () => void) {
  const [updates, setUpdates] = useState<Record<string, RecipeParseJobSummary>>({});
  const onFinishedRef = useRef(onFinished);
  const activeIds = jobs.filter((job) => isParseJobActive(job)).map((job) => job.jobId).join(",");

  useEffect(() => {
    onFinishedRef.current = onFinished;
  });

  useEffect(() => {
    setUpdates({});
  }, [jobs]);

  useEffect(() => {
    if (!activeIds) return;
    const controller = new AbortController();
    let pendingIds = activeIds.split(",");
    let delay = FIRST_POLL_DELAY_MS;
    let timer: number | undefined;
    let isPolling = false;

    function schedule() {
      window.clearTimeout(timer);
      if (controller.signal.aborted || pendingIds.length === 0 || document.visibilityState !== "visible") return;
      timer = window.setTimeout(poll, delay);
      delay = nextPollDelay(delay);
    }

    async function poll() {
      isPolling = true;
      let finished = false;
      for (const jobId of pendingIds) {
        try {
          const response = await fetch(`/api/recipe-parse-jobs/${encodeURIComponent(jobId)}`, { signal: controller.signal });
          if (response.status >= 500 || response.status === 429) continue;
          const job = response.ok ? ((await response.json()) as { job: RecipeParseJobSummary }).job : null;
          if (controller.signal.aborted) return;
          if (job) setUpdates((current) => ({ ...current, [jobId]: job }));
          if (!job || !isParseJobActive(job)) {
            pendingIds = pendingIds.filter((id) => id !== jobId);
            finished = true;
          }
        } catch {
          if (controller.signal.aborted) return;
        }
      }
      isPolling = false;
      if (finished) onFinishedRef.current();
      schedule();
    }

    function handleVisibilityChange() {
      delay = FIRST_POLL_DELAY_MS;
      if (!isPolling) schedule();
    }

    schedule();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeIds]);

  return jobs.map((job) => updates[job.jobId] ?? job);
}
