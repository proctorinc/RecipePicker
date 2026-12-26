import { NonRetriableError, RetryAfterError, type GetStepTools } from "inngest";

import { inngest } from "@/src/inngest/client";
import { PINTEREST_SYNC_REQUESTED_EVENT } from "@/src/inngest/events";
import { isUserFacingError } from "@/lib/server/errors";
import { logError } from "@/lib/server/logger";
import {
  describePinterestSyncError,
  markPinterestSyncJobFailure,
  PINTEREST_SYNC_MAX_RETRY_DELAY_MS,
  processPinterestSyncJobPage,
  queueDueNightlyPinterestSyncs,
} from "@/lib/server/sync";
import { PinterestApiError } from "@/src/pinterest-api";

type WorkflowStep = Pick<GetStepTools<typeof inngest>, "run">;

/** Logs the detail and tells Inngest whether, and when, to try the page again. */
async function runPage(jobId: string) {
  try {
    return await processPinterestSyncJobPage(jobId);
  } catch (error) {
    logError("pinterest.sync.page_failed", error, { target: { jobId } });
    const message = describePinterestSyncError(error);
    if (isUserFacingError(error)) throw new NonRetriableError(message);
    if (error instanceof PinterestApiError && error.retryAfterMs !== null) {
      if (error.retryAfterMs > PINTEREST_SYNC_MAX_RETRY_DELAY_MS) throw new NonRetriableError(message);
      throw new RetryAfterError(message, error.retryAfterMs);
    }
    throw new Error(message);
  }
}

export async function runPinterestSyncWorkflow(jobId: string, step: WorkflowStep) {
  let page = 1;
  while (true) {
    const result = await step.run(`page-${page}`, () => runPage(jobId));
    if (result.status !== "continued") return result;
    page += 1;
  }
}

export const pinterestSyncRunner = inngest.createFunction(
  {
    id: "pinterest-sync-runner",
    triggers: { event: PINTEREST_SYNC_REQUESTED_EVENT },
    retries: 3,
    concurrency: { limit: 1, key: "event.data.householdId" },
    onFailure: async ({ event, error }) => {
      await markPinterestSyncJobFailure(event.data.event.data.jobId, error);
    },
  },
  async ({ event, step }) => {
    return runPinterestSyncWorkflow(event.data.jobId, step);
  },
);

export const pinterestNightlySyncScheduler = inngest.createFunction(
  {
    id: "pinterest-nightly-sync-scheduler",
    triggers: { cron: "*/15 * * * *" },
    retries: 2,
    concurrency: 1,
  },
  async () => queueDueNightlyPinterestSyncs(),
);
