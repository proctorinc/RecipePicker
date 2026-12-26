import { describe, expect, it } from "vitest";

import { FIRST_POLL_DELAY_MS, isParseJobActive, nextPollDelay } from "@/lib/parse-job-polling";

const now = Date.parse("2026-06-11T12:00:00.000Z");
const job = { status: "running" as const, canResume: false, createdAt: "2026-06-11T10:00:00.000Z", lastHeartbeatAt: "2026-06-11T11:59:30.000Z" };

describe("parse job polling", () => {
  it("polls queued and running jobs only", () => {
    expect(isParseJobActive(job, now)).toBe(true);
    expect(isParseJobActive({ ...job, status: "queued" }, now)).toBe(true);
    expect(isParseJobActive({ ...job, status: "completed" }, now)).toBe(false);
  });

  it("does not poll a stalled job that is waiting to be resumed", () => {
    expect(isParseJobActive({ ...job, canResume: true, lastHeartbeatAt: "2026-06-11T11:30:00.000Z" }, now)).toBe(false);
    expect(isParseJobActive({ ...job, canResume: true, lastHeartbeatAt: null }, now)).toBe(false);
  });

  it("keeps polling a running job that only recorded an error", () => {
    expect(isParseJobActive({ ...job, canResume: true }, now)).toBe(true);
  });

  it("backs off to one request a minute", () => {
    let delay = FIRST_POLL_DELAY_MS;
    for (let i = 0; i < 10; i += 1) delay = nextPollDelay(delay);
    expect(delay).toBe(60_000);
  });
});
