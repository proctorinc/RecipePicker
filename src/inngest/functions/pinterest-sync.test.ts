import { NonRetriableError, RetryAfterError } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { processPage } = vi.hoisted(() => ({ processPage: vi.fn() }));

vi.mock("@/lib/server/sync", () => ({
  PINTEREST_SYNC_MAX_RETRY_DELAY_MS: 480_000,
  describePinterestSyncError: () => "Friendly message",
  markPinterestSyncJobFailure: vi.fn(),
  processPinterestSyncJobPage: processPage,
  queueDueNightlyPinterestSyncs: vi.fn(),
}));
vi.mock("@/lib/server/logger", () => ({ logError: vi.fn(), logInfo: vi.fn() }));

import { UserFacingError } from "@/lib/server/errors";
import { runPinterestSyncWorkflow } from "@/src/inngest/functions/pinterest-sync";
import { parseRetryAfterMs, PinterestApiError } from "@/src/pinterest-api";

const step = { run: (_id: string, work: () => Promise<unknown>) => work() } as unknown as Parameters<typeof runPinterestSyncWorkflow>[1];
const failWith = async (error: Error) => {
  processPage.mockRejectedValueOnce(error);
  return runPinterestSyncWorkflow("job", step).catch((reason: unknown) => reason);
};

beforeEach(() => processPage.mockReset());

describe("runPinterestSyncWorkflow", () => {
  it("runs pages until the job stops continuing", async () => {
    processPage.mockResolvedValueOnce({ status: "continued" }).mockResolvedValueOnce({ status: "completed" });
    expect(await runPinterestSyncWorkflow("job", step)).toEqual({ status: "completed" });
    expect(processPage).toHaveBeenCalledTimes(2);
  });

  it("waits as long as Pinterest asks, within reason", async () => {
    const wait = await failWith(new PinterestApiError("limited", { status: 429, retryAfterMs: 90_000 }));
    expect(wait).toBeInstanceOf(RetryAfterError);
    expect((wait as RetryAfterError).retryAfter).toBe("90");
    expect(await failWith(new PinterestApiError("limited", { status: 429, retryAfterMs: 3_600_000 }))).toBeInstanceOf(NonRetriableError);
  });

  it("does not repeat errors only a person can fix, and hides raw detail otherwise", async () => {
    expect(await failWith(new UserFacingError("Reconnect"))).toBeInstanceOf(NonRetriableError);
    const error = await failWith(new Error("SQLITE detail"));
    expect(error).not.toBeInstanceOf(NonRetriableError);
    expect((error as Error).message).toBe("Friendly message");
  });
});

describe("parseRetryAfterMs", () => {
  it("reads seconds and dates", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfterMs("30", now)).toBe(30_000);
    expect(parseRetryAfterMs("Thu, 01 Jan 2026 00:01:00 GMT", now)).toBe(60_000);
    expect(parseRetryAfterMs(null, now)).toBeNull();
  });
});
