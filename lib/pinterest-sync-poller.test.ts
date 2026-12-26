import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  claimPinterestSyncRefresh,
  followPinterestSync,
} from "@/lib/pinterest-sync-poller";

const fetchMock = vi.fn();
let visibilityListener: (() => void) | null = null;
const page = {
  hidden: false,
  addEventListener: (_type: string, listener: () => void) => { visibilityListener = listener; },
  removeEventListener: () => { visibilityListener = null; },
};

function respond(run: unknown) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ run })));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", page);
  page.hidden = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("followPinterestSync", () => {
  it("shares one poller, slows down without progress, and stops when the run ends", async () => {
    const running = { syncRunId: "a", status: "running", startedAt: "2026-01-01T00:00:00.000Z", processedPinCount: 1 };
    respond(running);
    const first = vi.fn();
    const second = vi.fn();
    followPinterestSync("a", first);
    followPinterestSync("a", second);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(fetchMock.mock.calls.length).toBeLessThan(10);

    respond({ ...running, status: "success" });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(first).toHaveBeenLastCalledWith(expect.objectContaining({ status: "success" }));
    expect(second).toHaveBeenLastCalledWith(expect.objectContaining({ status: "success" }));

    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("does not poll while the tab is hidden and checks again when it returns", async () => {
    respond({ syncRunId: "b", status: "running", startedAt: "x", processedPinCount: 0 });
    const stop = followPinterestSync("b", vi.fn());
    page.hidden = true;
    visibilityListener?.();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchMock).not.toHaveBeenCalled();

    page.hidden = false;
    visibilityListener?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lets a finished run refresh the page once", () => {
    expect(claimPinterestSyncRefresh("c")).toBe(true);
    expect(claimPinterestSyncRefresh("c")).toBe(false);
  });
});
