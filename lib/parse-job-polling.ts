import type { RecipeParseJobSummary } from "@/types/view-models";

export const FIRST_POLL_DELAY_MS = 10_000;
const MAX_POLL_DELAY_MS = 60_000;
/** Matches the server, which offers to resume a job after two minutes without a heartbeat. */
const STALE_HEARTBEAT_MS = 2 * 60 * 1000;

type JobActivity = Pick<RecipeParseJobSummary, "status" | "canResume" | "createdAt" | "lastHeartbeatAt">;

/** False for a stalled job: it stays "running" until somebody resumes it. */
export function isParseJobActive(job: JobActivity, now = Date.now()) {
  if (!["queued", "running", "cancelling"].includes(job.status)) return false;
  if (!job.canResume) return true;
  return now - new Date(job.lastHeartbeatAt ?? job.createdAt).getTime() < STALE_HEARTBEAT_MS;
}

export function nextPollDelay(delay: number) {
  return Math.min(MAX_POLL_DELAY_MS, Math.round(delay * 1.5));
}
