import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuth, mockCurrentUser } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockCurrentUser: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth, currentUser: mockCurrentUser }));

import { getHouseholdInvitePreview, joinHouseholdWithInvite, requireHouseholdContext } from "@/lib/server/auth";
import { openDatabase } from "@/lib/server/database";
import { householdBoards, householdInvites, householdMembers, households } from "@/lib/server/db";

const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2999-01-01T00:00:00.000Z";
let tempDir: string;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "food-picker-auth-"));
  vi.stubEnv("SQLITE_PATH", path.join(tempDir, "test.sqlite"));
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("LOG_LEVEL", "error");
  mockCurrentUser.mockResolvedValue({ firstName: "Sam" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function withDb<T>(work: (db: Awaited<ReturnType<typeof openDatabase>>["db"]) => Promise<T>) {
  const { db, sqlite } = await openDatabase();
  try {
    return await work(db);
  } finally {
    await sqlite.close();
  }
}

async function addKitchen(householdId: string, members: Array<[string, "owner" | "member"]>) {
  await withDb(async (db) => {
    await db.insert(households).values({ householdId, name: householdId, createdAt: NOW, updatedAt: NOW }).run();
    for (const [clerkUserId, role] of members) {
      await db.insert(householdMembers).values({ householdId, clerkUserId, role, joinedAt: NOW }).run();
    }
  });
}

async function addInvite(inviteToken: string, householdId: string, expiresAt = LATER) {
  await withDb(async (db) => {
    await db.insert(householdInvites).values({ inviteToken, householdId, createdByClerkUserId: "host", createdAt: NOW, expiresAt }).run();
  });
}

const membershipsOf = (clerkUserId: string) => withDb((db) => db.query.householdMembers.findMany({
  where: (table, { eq }) => eq(table.clerkUserId, clerkUserId),
  columns: { householdId: true, role: true },
}));
const inviteRow = (token: string) => withDb((db) => db.query.householdInvites.findFirst({
  where: (table, { eq }) => eq(table.inviteToken, token),
}));
const kitchenIds = () => withDb(async (db) => (await db.query.households.findMany()).map((row) => row.householdId).sort());

describe("first sign-in", () => {
  it("creates one kitchen when requests arrive at the same time", async () => {
    mockAuth.mockResolvedValue({ userId: "new_user" });
    await kitchenIds();

    const contexts = await Promise.all([requireHouseholdContext(), requireHouseholdContext(), requireHouseholdContext()]);

    expect(new Set(contexts.map((context) => context.householdId)).size).toBe(1);
    expect(contexts[0]).toMatchObject({ role: "owner", householdName: "Sam's kitchen", householdTimeZone: "UTC" });
    expect(await kitchenIds()).toHaveLength(1);
    expect(await membershipsOf("new_user")).toHaveLength(1);
  });

  it("leaves an existing user's kitchen alone", async () => {
    await addKitchen("existing", [["cook", "member"]]);
    mockAuth.mockResolvedValue({ userId: "cook" });

    expect(await requireHouseholdContext()).toMatchObject({ householdId: "existing", role: "member" });
    expect(await kitchenIds()).toEqual(["existing"]);
  });
});

describe("joining a kitchen", () => {
  it("does not demote an owner who opens their own invite", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addInvite("token", "host_kitchen");

    expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "host" })).toMatchObject({ status: "already_member" });
    expect(await membershipsOf("host")).toEqual([{ householdId: "host_kitchen", role: "owner" }]);
    expect((await inviteRow("token"))?.consumedAt).toBeNull();
  });

  it("joins a brand-new user without creating a kitchen for them", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addInvite("token", "host_kitchen");

    expect(await getHouseholdInvitePreview({ inviteToken: "token", clerkUserId: "guest" })).toMatchObject({ status: "ready" });
    expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "guest" })).toMatchObject({ status: "joined" });
    expect(await membershipsOf("guest")).toEqual([{ householdId: "host_kitchen", role: "member" }]);
    expect((await inviteRow("token"))?.consumedByClerkUserId).toBe("guest");
    expect(await kitchenIds()).toEqual(["host_kitchen"]);
  });

  it("lets only one person use an invite", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addInvite("token", "host_kitchen");
    await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "first" });

    expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "second" })).toMatchObject({ status: "invalid_invite", reason: "used" });
    expect(await membershipsOf("second")).toEqual([]);
  });

  it("rejects expired and unknown invites", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addInvite("old", "host_kitchen", NOW);

    expect(await joinHouseholdWithInvite({ inviteToken: "old", clerkUserId: "guest" })).toMatchObject({ reason: "expired" });
    expect(await joinHouseholdWithInvite({ inviteToken: "nope", clerkUserId: "guest" })).toMatchObject({ reason: "not_found" });
  });

  it("replaces an empty kitchen", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addKitchen("empty", [["guest", "owner"]]);
    await addInvite("token", "host_kitchen");
    await addInvite("stale", "empty");

    expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "guest" })).toMatchObject({ status: "joined" });
    expect(await kitchenIds()).toEqual(["host_kitchen"]);
  });

  it("blocks a sole owner whose kitchen has other cooks or saved boards", async () => {
    await addKitchen("host_kitchen", [["host", "owner"]]);
    await addKitchen("shared", [["guest", "owner"], ["friend", "member"]]);
    await addKitchen("stocked", [["solo", "owner"]]);
    await withDb((db) => db.insert(householdBoards).values({
      boardId: "board", householdId: "stocked", pinterestBoardId: "board", name: "Dinner", rawJson: "{}", syncEnabled: false, lastSyncedAt: NOW,
    }).run() as Promise<unknown>);
    await addInvite("token", "host_kitchen");

    for (const clerkUserId of ["guest", "solo"]) {
      expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId })).toMatchObject({ status: "sole_owner_blocked" });
    }
    expect(await membershipsOf("guest")).toEqual([{ householdId: "shared", role: "owner" }]);
    expect((await inviteRow("token"))?.consumedAt).toBeNull();
  });
});
