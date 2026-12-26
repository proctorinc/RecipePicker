import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendSync, sendParse } = vi.hoisted(() => ({ sendSync: vi.fn(), sendParse: vi.fn() }));

vi.mock("@/src/env", async () => ({
  ...(await vi.importActual<typeof import("@/src/env")>("@/src/env")),
  resolveAppEnvironment: () => "development",
  loadAppEnvironment: () => "development",
}));
vi.mock("@/src/inngest/events", () => ({
  sendPinterestSyncRequestedEvent: sendSync,
  sendRecipeParseJobRequestedEvent: sendParse,
}));
vi.mock("@/lib/server/extract", () => ({ extractSingleRecipe: vi.fn(), extractRecipes: vi.fn() }));

import { openDatabase } from "@/lib/server/database";
import {
  boardSyncSubscriptions,
  householdBoards,
  householdPins,
  householdRecipeParseJobItems,
  householdRecipes,
  households,
  pinterestAccounts,
  pinterestSyncJobs,
  pinterestSyncJobSeenRecipes,
  pinterestSyncRuns,
} from "@/lib/server/db";
import { encryptSecret } from "@/lib/server/security";
import {
  cancelPinterestSync,
  describePinterestSyncError,
  markPinterestSyncJobFailure,
  processPinterestSyncJobPage,
  queueDueNightlyPinterestSyncs,
  requestPinterestSync,
  retryPinterestSync,
} from "@/lib/server/sync";
import type { PinterestPin } from "@/lib/server/pinterest";

const HOUSEHOLD = "household";
const OLD = "2026-01-01T00:00:00.000Z";
type Page = { items?: PinterestPin[]; bookmark?: string | null };
type Reply = Page | { status: number; headers?: Record<string, string>; body?: string };

let directory: string;
let boards: Record<string, Reply[]>;
let tokenReply: { status: number; body: unknown };
let requestedTokens: string[];

function pin(id: string, link: string | null = `https://example.com/${id}`, extra: Partial<PinterestPin> = {}): PinterestPin {
  return { id, title: `Recipe ${id}`, link, ...extra };
}

const pinterestApi = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/oauth/token")) {
    return new Response(JSON.stringify(tokenReply.body), { status: tokenReply.status });
  }
  requestedTokens.push(new Headers(init?.headers).get("authorization") ?? "");
  const boardId = /boards\/([^/]+)\/pins/.exec(url.pathname)![1]!;
  const reply = boards[boardId]?.[Number(url.searchParams.get("bookmark") ?? 0)] ?? { status: 404 };
  if ("status" in reply && typeof reply.status === "number") {
    return new Response(reply.body ?? "{}", { status: reply.status, headers: reply.headers });
  }
  return new Response(JSON.stringify(reply));
});

async function withDb<T>(work: (db: Awaited<ReturnType<typeof openDatabase>>["db"]) => Promise<T>) {
  const { db, sqlite } = await openDatabase();
  try {
    return await work(db);
  } finally {
    await sqlite.close();
  }
}

const readAccount = () => withDb(async (db) => (await db.select().from(pinterestAccounts))[0]!);
const readPins = () => withDb((db) => db.select().from(householdPins).orderBy(householdPins.pinId));
const readRecipes = () => withDb((db) => db.select({
  recipeId: householdRecipes.recipeId,
  pinterestPinId: householdPins.pinterestPinId,
  removedAt: householdRecipes.removedAt,
}).from(householdRecipes).innerJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
  .orderBy(householdPins.pinterestPinId));
const readRun = (syncRunId: string) => withDb(async (db) =>
  (await db.select().from(pinterestSyncRuns).where(eq(pinterestSyncRuns.syncRunId, syncRunId)))[0]!);
const readJob = (jobId: string) => withDb(async (db) =>
  (await db.select().from(pinterestSyncJobs).where(eq(pinterestSyncJobs.jobId, jobId)))[0]!);
const readSeen = () => withDb((db) => db.select().from(pinterestSyncJobSeenRecipes));

const start = (trigger: "manual" | "auto_new_pins" | "nightly_full" = "manual") =>
  requestPinterestSync({ householdId: HOUSEHOLD, trigger, requestedByClerkUserId: "user" });

async function drain(jobId: string) {
  for (let page = 0; page < 20; page += 1) {
    const result = await processPinterestSyncJobPage(jobId);
    if (result.status !== "continued") return result;
  }
  throw new Error("The sync did not finish.");
}

async function sync(trigger?: Parameters<typeof start>[0]) {
  const queued = await start(trigger);
  await drain(queued.jobId);
  return queued;
}

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-sync-jobs-"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SQLITE_PATH", path.join(directory, "sync.sqlite"));
  vi.stubEnv("PINTEREST_TOKEN_ENCRYPTION_KEY", "test-key");
  vi.stubEnv("PINTEREST_APP_ID", "app");
  vi.stubEnv("PINTEREST_APP_SECRET", "secret");
  vi.stubEnv("PINTEREST_API_BASE_URL", "https://pinterest.test/v5");
  vi.stubEnv("LOG_LEVEL", "error");
  vi.stubGlobal("fetch", pinterestApi);
  sendSync.mockResolvedValue(undefined);
  sendParse.mockResolvedValue(undefined);
  boards = {};
  requestedTokens = [];
  tokenReply = { status: 500, body: {} };
  await withDb(async (db) => {
    await db.insert(households).values({ householdId: HOUSEHOLD, name: "Kitchen", timeZone: "UTC", createdAt: OLD, updatedAt: OLD }).run();
    await db.insert(pinterestAccounts).values({
      pinterestAccountId: "account", householdId: HOUSEHOLD, connectedByClerkUserId: "user",
      accessTokenEncrypted: encryptSecret("first-token"), refreshTokenEncrypted: encryptSecret("refresh-token"),
      createdAt: OLD, updatedAt: OLD,
    }).run();
    await db.insert(boardSyncSubscriptions).values(["one", "two"].map((id) => ({
      householdId: HOUSEHOLD, pinterestBoardId: id, boardName: `Board ${id}`, syncEnabled: true, createdAt: OLD, updatedAt: OLD,
    }))).run();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("Pinterest sync jobs", () => {
  it("imports several pages, then writes nothing to pins when nothing changed", async () => {
    boards = {
      one: [{ items: [pin("a"), pin("b")], bookmark: "1" }, { items: [pin("c")], bookmark: null }],
      two: [{ items: [pin("d")] }],
    };
    const first = await sync();
    expect(await readRun(first.syncRunId)).toMatchObject({ status: "success", pinCount: 4, createdRecipeCount: 4, boardCount: 2 });
    expect(await readSeen()).toEqual([]);
    expect(sendParse).toHaveBeenCalledTimes(1);

    await withDb((db) => db.run(sql.raw(`
      CREATE TRIGGER no_pin_writes BEFORE UPDATE ON household_pins BEGIN SELECT RAISE(ABORT, 'pin was written'); END
    `)) as unknown as Promise<unknown>);
    const before = await readPins();
    // Key order and view counts are not changes.
    boards.two = [{ items: [{ link: "https://example.com/d", title: "Recipe d", id: "d", pin_metrics: { views: 9 } }] }];
    const second = await sync();
    expect(await readPins()).toEqual(before);
    expect(await readRun(second.syncRunId)).toMatchObject({ status: "success", createdRecipeCount: 0, removedRecipeCount: 0 });
    expect(sendParse).toHaveBeenCalledTimes(1);
    expect((await readAccount()).syncInProgressAt).toBeNull();
  });

  it("updates changed pins and marks pins that left the board", async () => {
    boards = { one: [{ items: [pin("a"), pin("b")] }], two: [{ items: [] }] };
    await sync();
    boards.one = [{ items: [pin("a", "https://example.com/a", { title: "New title", board_section_id: "s1" })] }];
    const run = await sync();
    expect((await readPins()).find((row) => row.pinterestPinId === "a")).toMatchObject({ title: "New title", boardSectionId: "s1" });
    expect((await readRecipes()).map((row) => [row.pinterestPinId, Boolean(row.removedAt)])).toEqual([["a", false], ["b", true]]);
    expect((await readRun(run.syncRunId)).removedRecipeCount).toBe(1);

    boards.one = [{ items: [pin("a"), pin("b")] }];
    await sync();
    expect((await readRecipes()).every((row) => row.removedAt === null)).toBe(true);
  });

  it("survives source URL collisions and swaps", async () => {
    boards = { one: [{ items: [pin("a"), pin("b")] }], two: [{ items: [] }] };
    await sync();
    boards.one = [{ items: [pin("a", "https://example.com/b"), pin("b", "https://example.com/b")] }];
    await sync();
    const keys = async () => Object.fromEntries((await readPins()).map((row) => [row.pinterestPinId, row.sourceUrlKey]));
    expect(await keys()).toEqual({ a: null, b: "https://example.com/b" });

    boards.one = [{ items: [pin("b", "https://example.com/c"), pin("a", "https://example.com/b")] }];
    await sync();
    expect(await keys()).toEqual({ a: "https://example.com/b", b: "https://example.com/c" });
    expect(await readRecipes()).toHaveLength(2);
  });

  it("reuses the recipe of an older pin that has no stored key", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    await sync();
    await withDb(async (db) => { await db.update(householdPins).set({ sourceUrlKey: null }).run(); });
    boards = { one: [{ items: [pin("copy", "https://example.com/a?utm_source=x"), pin("a")] }], two: [{ items: [] }] };
    await sync();
    expect((await readRecipes()).map((row) => row.pinterestPinId)).toEqual(["a"]);
  });

  it("leaves recipes added by link alone: no duplicate from a Pin, no removal when unpinned", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    await sync();
    await withDb(async (db) => {
      await db.update(householdRecipes).set({ addedVia: "url" }).run();
      await db.insert(householdRecipes).values({
        recipeId: "linked", householdId: HOUSEHOLD, addedVia: "url", sourceUrl: "https://example.com/soup",
        sourceUrlKey: "https://example.com/soup", createdAt: OLD, updatedAt: OLD,
      }).run();
    });
    boards.one = [{ items: [pin("soup", "https://example.com/soup?utm_source=x")] }];
    await sync();
    const recipes = await withDb((db) => db.select().from(householdRecipes));
    expect(recipes.map((row) => row.removedAt)).toEqual([null, null]);
  });

  it("skips a missing board, keeps its recipes, and syncs the others", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [pin("d")] }] };
    await sync();
    boards = { one: [{ status: 404 }], two: [{ items: [pin("e")] }] };
    const run = await sync();
    expect((await readRecipes()).map((row) => [row.pinterestPinId, Boolean(row.removedAt)]))
      .toEqual([["a", false], ["d", true], ["e", false]]);
    expect(await readRun(run.syncRunId)).toMatchObject({ status: "success", boardCount: 1, message: expect.stringContaining("Board one") });
    expect(await withDb((db) => db.select({ enabled: boardSyncSubscriptions.syncEnabled }).from(boardSyncSubscriptions)))
      .toEqual([{ enabled: true }, { enabled: true }]);
  });

  it("does not trust a page without items", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    await sync();
    boards.one = [{}];
    const queued = await start();
    const error = await drain(queued.jobId).catch((reason: unknown) => reason);
    expect(describePinterestSyncError(error)).toContain("could not be reached");
    expect((await readRecipes())[0]?.removedAt).toBeNull();
  });

  it("rolls a crashed page back completely and repeats it safely", async () => {
    boards = { one: [{ items: [pin("a")], bookmark: "1" }, { items: [pin("b")] }], two: [{ items: [] }] };
    const queued = await start();
    await processPinterestSyncJobPage(queued.jobId);
    const saved = await readJob(queued.jobId);

    await withDb(async (db) => { await db.run(sql.raw(`
      CREATE TRIGGER crash BEFORE UPDATE OF processed_pin_count ON pinterest_sync_runs BEGIN SELECT RAISE(ABORT, 'crash'); END
    `)); });
    await expect(processPinterestSyncJobPage(queued.jobId)).rejects.toThrow("crash");
    expect(await readRecipes()).toHaveLength(1);
    expect(await readJob(queued.jobId)).toEqual(saved);

    await withDb(async (db) => { await db.run(sql.raw("DROP TRIGGER crash")); });
    await drain(queued.jobId);
    expect(await readRun(queued.syncRunId)).toMatchObject({ status: "success", pinCount: 2, createdRecipeCount: 2 });
    const items = await withDb((db) => db.select().from(householdRecipeParseJobItems));
    expect(items).toHaveLength(2);
  });

  it("cancels without being overwritten, and later parses what the cancelled run created", async () => {
    boards = { one: [{ items: [pin("a")], bookmark: "1" }, { items: [pin("b")] }], two: [{ items: [] }] };
    const queued = await start();
    await processPinterestSyncJobPage(queued.jobId);
    expect(await cancelPinterestSync({ householdId: HOUSEHOLD, syncRunId: queued.syncRunId })).toBe(true);
    expect(await cancelPinterestSync({ householdId: HOUSEHOLD, syncRunId: queued.syncRunId })).toBe(false);

    expect(await processPinterestSyncJobPage(queued.jobId)).toEqual({ status: "finished" });
    await markPinterestSyncJobFailure(queued.jobId, new Error("late failure"));
    expect((await readRun(queued.syncRunId)).status).toBe("cancelled");
    expect((await readJob(queued.jobId)).status).toBe("cancelled");
    expect(await readSeen()).toEqual([]);
    expect((await readAccount()).syncInProgressAt).toBeNull();

    await sync();
    expect(await withDb((db) => db.select().from(householdRecipeParseJobItems))).toHaveLength(2);
  });

  it("never parses the backlog of earlier runs that chose not to parse", async () => {
    boards = { one: [{ items: [pin("a")], bookmark: "1" }, { items: [pin("b")] }], two: [{ items: [] }] };
    const cancelled = await start();
    await processPinterestSyncJobPage(cancelled.jobId);
    await cancelPinterestSync({ householdId: HOUSEHOLD, syncRunId: cancelled.syncRunId });
    await withDb(async (db) => { await db.update(pinterestSyncJobs).set({ parseNewRecipes: false }).run(); });

    await sync();
    const parsed = await withDb((db) => db.select({ recipeId: householdRecipeParseJobItems.recipeId }).from(householdRecipeParseJobItems));
    const recipes = await readRecipes();
    expect(parsed).toEqual([{ recipeId: recipes.find((row) => row.pinterestPinId === "b")!.recipeId }]);
  });

  it("parses recipes whose hand-off failed after an earlier successful sync", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    await sync();
    await withDb(async (db) => {
      await db.delete(householdRecipeParseJobItems).run();
      await db.update(pinterestSyncJobs).set({ recipeParseJobId: null, recipeParseJobQueuedAt: null }).run();
    });
    await sync();
    expect(await withDb((db) => db.select().from(householdRecipeParseJobItems))).toHaveLength(1);
  });

  it("retries a failed sync from its saved page and keeps the lease honest", async () => {
    boards = { one: [{ items: [pin("a")], bookmark: "1" }, { status: 500 }], two: [{ items: [] }] };
    const queued = await start();
    await expect(start()).rejects.toThrow("already running");
    await processPinterestSyncJobPage(queued.jobId);
    const failure = await processPinterestSyncJobPage(queued.jobId).catch((reason: unknown) => reason);
    await markPinterestSyncJobFailure(queued.jobId, failure);
    expect(await readAccount()).toMatchObject({ connectionStatus: "active", lastSyncStatus: "error", syncInProgressAt: null });
    expect(await readSeen()).toHaveLength(1);

    boards.one![1] = { items: [pin("b")] };
    await retryPinterestSync({ householdId: HOUSEHOLD, syncRunId: queued.syncRunId });
    expect((await readRun(queued.syncRunId)).status).toBe("running");
    await expect(start()).rejects.toThrow("already running");
    await drain(queued.jobId);
    expect((await readRecipes()).map((row) => row.removedAt)).toEqual([null, null]);
    expect((await readRun(queued.syncRunId)).status).toBe("success");
  });

  it("retries a stopped sync but never takes over a live one", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    const queued = await start();
    const retry = () => retryPinterestSync({ householdId: HOUSEHOLD, syncRunId: queued.syncRunId });
    await expect(retry()).rejects.toThrow("cannot be retried");
    await withDb(async (db) => {
      await db.update(pinterestSyncJobs).set({ updatedAt: OLD, lastHeartbeatAt: OLD }).run();
      await db.update(pinterestSyncRuns).set({ startedAt: OLD }).run();
      await db.update(pinterestAccounts).set({ syncInProgressAt: OLD }).run();
    });
    await retry();
    await drain(queued.jobId);
    expect((await readRun(queued.syncRunId)).status).toBe("success");
  });

  it("does not leak the lease when the event cannot be sent", async () => {
    sendSync.mockRejectedValueOnce(new Error("inngest down"));
    await expect(start()).rejects.toThrow("inngest down");
    expect(await readAccount()).toMatchObject({ syncInProgressAt: null, connectionStatus: "active", lastSyncStatus: "error" });
    expect((await readAccount()).lastSyncError).not.toContain("inngest down");
  });

  it("stops an incremental sync at the first page of known pins", async () => {
    boards = { one: [{ items: [pin("a")] }], two: [{ items: [] }] };
    await sync();
    boards.one = [
      { items: [pin("new"), pin("a")], bookmark: "1" },
      { items: [pin("a"), pin("copy", "https://example.com/a")], bookmark: "2" },
      { items: [pin("too-old")] },
    ];
    await sync("auto_new_pins");
    expect((await readRecipes()).map((row) => row.pinterestPinId)).toEqual(["a", "new"]);
    expect((await readRecipes()).every((row) => row.removedAt === null)).toBe(true);
  });
});

describe("Pinterest authorization", () => {
  beforeEach(() => {
    boards = { one: [{ status: 401 }], two: [{ items: [] }] };
  });

  it("refreshes once after a 401 and carries on", async () => {
    tokenReply = { status: 200, body: { access_token: "second-token", refresh_token: "next-refresh", expires_in: 3600 } };
    pinterestApi.mockImplementationOnce(async (_input, init) => {
      requestedTokens.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response("{}", { status: 401 });
    });
    boards.one = [{ items: [pin("a")] }];
    await sync();
    expect(requestedTokens.slice(0, 2)).toEqual(["Bearer first-token", "Bearer second-token"]);
    expect((await readAccount()).connectionStatus).toBe("active");
  });

  it("asks for a reconnect when the refreshed token is rejected too", async () => {
    tokenReply = { status: 200, body: { access_token: "second-token", expires_in: 3600 } };
    const queued = await start();
    await expect(processPinterestSyncJobPage(queued.jobId)).rejects.toThrow("reconnected");
    expect((await readAccount()).connectionStatus).toBe("reauthorization_required");
  });

  it.each([
    [400, { error: "invalid_grant" }],
    [400, { code: 1, message: "Something unfamiliar" }],
    [401, { message: "Authentication failed." }],
  ])("asks for a reconnect when the refresh is rejected (%i %j)", async (status, body) => {
    tokenReply = { status, body };
    const queued = await start();
    await expect(processPinterestSyncJobPage(queued.jobId)).rejects.toThrow("reconnected");
    expect((await readAccount()).connectionStatus).toBe("reauthorization_required");
  });

  it.each([
    [401, { error: "invalid_client" }],
    [400, { message: "Invalid client secret" }],
    [429, {}],
    [503, {}],
  ])("keeps the connection when the refresh fails for another reason (%i %j)", async (status, body) => {
    tokenReply = { status, body };
    const queued = await start();
    await expect(processPinterestSyncJobPage(queued.jobId)).rejects.toThrow("token refresh failed");
    expect((await readAccount()).connectionStatus).toBe("active");
  });

  it("asks for a reconnect without calling Pinterest once the refresh token has expired", async () => {
    await withDb(async (db) => {
      await db.update(pinterestAccounts).set({ accessTokenExpiresAt: OLD, refreshTokenExpiresAt: OLD }).run();
    });
    const queued = await start();
    pinterestApi.mockClear();
    await expect(processPinterestSyncJobPage(queued.jobId)).rejects.toThrow("reconnected");
    expect(pinterestApi).not.toHaveBeenCalled();
    expect((await readAccount()).connectionStatus).toBe("reauthorization_required");
  });
});

describe("nightly scheduler", () => {
  const at = (time: string) => new Date(`${new Date().toISOString().slice(0, 10)}T${time}:00.000Z`);

  it("queues once inside the window, limits failed attempts, and isolates failures", async () => {
    await withDb(async (db) => {
      await db.insert(households).values({ householdId: "a-broken", name: "Broken", timeZone: "UTC", createdAt: OLD, updatedAt: OLD }).run();
      await db.insert(pinterestAccounts).values({
        pinterestAccountId: "a-broken", householdId: "a-broken", connectedByClerkUserId: "user",
        accessTokenEncrypted: "x", createdAt: OLD, updatedAt: OLD,
      }).run();
      await db.insert(boardSyncSubscriptions).values({
        householdId: "a-broken", pinterestBoardId: "one", syncEnabled: true, createdAt: OLD, updatedAt: OLD,
      }).run();
    });
    sendSync.mockImplementation(async ({ householdId }: { householdId: string }) => {
      if (householdId === "a-broken") throw new Error("queue failed");
    });

    expect((await queueDueNightlyPinterestSyncs(at("04:00"))).queued).toEqual([]);
    const result = await queueDueNightlyPinterestSyncs(at("00:07"));
    expect(result).toMatchObject({ queued: [expect.any(String)], failed: 1 });

    boards = { one: [{ items: [] }], two: [{ items: [] }] };
    const job = await withDb(async (db) => (await db.select().from(pinterestSyncJobs).where(eq(pinterestSyncJobs.householdId, HOUSEHOLD)))[0]!);
    await drain(job.jobId);
    expect((await readAccount()).lastNightlyFullSyncLocalDate).toBe(new Date().toISOString().slice(0, 10));
    expect((await queueDueNightlyPinterestSyncs(at("00:22"))).queued).toEqual([]);
    await queueDueNightlyPinterestSyncs(at("00:37"));
    await queueDueNightlyPinterestSyncs(at("00:52"));
    const attempts = await withDb((db) => db.select().from(pinterestSyncRuns).where(eq(pinterestSyncRuns.householdId, "a-broken")));
    expect(attempts).toHaveLength(3);
  });

  it("ends stopped syncs and frees their lease", async () => {
    const queued = await start();
    await withDb(async (db) => {
      await db.update(pinterestSyncJobs).set({ updatedAt: OLD, lastHeartbeatAt: OLD }).run();
      await db.update(pinterestAccounts).set({ syncInProgressAt: OLD }).run();
    });
    await queueDueNightlyPinterestSyncs(at("12:00"));
    expect((await readRun(queued.syncRunId)).status).toBe("error");
    expect((await readAccount()).syncInProgressAt).toBeNull();
  });
});
