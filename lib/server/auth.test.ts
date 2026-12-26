import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuth, mockCurrentUser } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockCurrentUser: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth, currentUser: mockCurrentUser }));

import {
  getHouseholdInvitePreview,
  joinHouseholdWithInvite,
  leaveHousehold,
  removeHouseholdMember,
  requireHouseholdContext,
  transferHouseholdOwnership,
} from "@/lib/server/auth";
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

    const preview = await getHouseholdInvitePreview({ inviteToken: "token", clerkUserId: "guest" });
    expect(preview).toMatchObject({ message: expect.stringContaining("Transfer ownership to one of them in Settings") });
    await transferHouseholdOwnership({ householdId: "shared", clerkUserId: "guest", targetClerkUserId: "friend" });
    expect(await joinHouseholdWithInvite({ inviteToken: "token", clerkUserId: "guest" })).toMatchObject({ status: "joined" });
  });
});

const rolesIn = (householdId: string) => withDb(async (db) => Object.fromEntries(
  (await db.query.householdMembers.findMany({ where: (table, { eq }) => eq(table.householdId, householdId) }))
    .map((row) => [row.clerkUserId, row.role]),
));

describe("transferring ownership", () => {
  const transfer = (clerkUserId: string, targetClerkUserId: string) =>
    transferHouseholdOwnership({ householdId: "home", clerkUserId, targetClerkUserId });

  it("swaps the two roles and leaves other cooks alone", async () => {
    await addKitchen("home", [["ann", "owner"], ["bob", "member"], ["cat", "member"]]);

    expect(await transfer("ann", "bob")).toMatchObject({ status: "transferred" });
    expect(await rolesIn("home")).toEqual({ ann: "member", bob: "owner", cat: "member" });
  });

  it("changes nothing when it is not allowed", async () => {
    const roles = { ann: "owner", bob: "member", olive: "owner", away: "member" } as const;
    await addKitchen("elsewhere", [["away", "member"], ["stranger", "owner"]]);
    await addKitchen("home", Object.entries(roles));
    await withDb((db) => db.update(householdMembers).set({ joinedAt: "2025-01-01T00:00:00.000Z" })
      .where(eq(householdMembers.householdId, "elsewhere")).run() as Promise<unknown>);

    expect(await transfer("bob", "ann")).toMatchObject({ status: "not_owner" });
    expect(await transfer("stranger", "bob")).toMatchObject({ status: "not_owner" });
    expect(await transfer("ann", "ann")).toMatchObject({ status: "target_is_self" });
    expect(await transfer("ann", "stranger")).toMatchObject({ status: "target_not_member" });
    expect(await transfer("ann", "olive")).toMatchObject({ status: "target_already_owner" });
    expect(await transfer("ann", "away")).toMatchObject({ status: "target_inactive" });
    expect(await rolesIn("home")).toEqual(roles);
  });

  it("ends with one owner when two transfers race", async () => {
    await addKitchen("home", [["ann", "owner"], ["bob", "member"], ["cat", "member"]]);

    const results = await Promise.all([transfer("ann", "bob"), transfer("ann", "cat")]);

    expect(results.map((result) => result.status).sort()).toEqual(["not_owner", "transferred"]);
    expect(Object.values(await rolesIn("home")).filter((role) => role === "owner")).toHaveLength(1);
  });

  it("never hands the kitchen to someone who is leaving", async () => {
    await addKitchen("home", [["ann", "owner"], ["bob", "member"]]);

    const [left, transferred] = await Promise.all([
      leaveHousehold({ householdId: "home", clerkUserId: "bob" }),
      transfer("ann", "bob"),
    ]);

    expect([left.status, transferred.status]).toEqual(["left", "target_not_member"]);
    expect(await rolesIn("home")).toEqual({ ann: "owner" });
  });
});

describe("leaving a kitchen", () => {
  const leave = (clerkUserId: string) => leaveHousehold({ householdId: "home", clerkUserId });

  it("lets members and extra owners leave", async () => {
    await addKitchen("home", [["ann", "owner"], ["olive", "owner"], ["bob", "member"]]);

    expect(await leave("bob")).toMatchObject({ status: "left" });
    expect(await leave("ann")).toMatchObject({ status: "left" });
    expect(await rolesIn("home")).toEqual({ olive: "owner" });
    expect(await leave("bob")).toMatchObject({ status: "not_member" });
  });

  it("explains why a sole owner cannot leave", async () => {
    await addKitchen("home", [["ann", "owner"], ["bob", "member"]]);

    expect(await leave("ann")).toMatchObject({ status: "must_transfer", message: expect.stringContaining("Make another cook the owner") });
    await leave("bob");
    expect(await leave("ann")).toMatchObject({ status: "only_member", message: expect.stringContaining("only person") });
    expect(await rolesIn("home")).toEqual({ ann: "owner" });
  });

  it("keeps one owner when both owners leave at once", async () => {
    await addKitchen("home", [["ann", "owner"], ["olive", "owner"], ["bob", "member"]]);

    const results = await Promise.all([leave("ann"), leave("olive")]);

    expect(results.map((result) => result.status).sort()).toEqual(["left", "must_transfer"]);
    expect(Object.values(await rolesIn("home")).sort()).toEqual(["member", "owner"]);
  });

  it("gives a former owner one new kitchen, not the one they handed over", async () => {
    mockAuth.mockResolvedValue({ userId: "ann" });
    const { householdId: original } = await requireHouseholdContext();
    await withDb((db) => db.insert(householdMembers)
      .values({ householdId: original, clerkUserId: "bob", role: "member", joinedAt: NOW }).run() as Promise<unknown>);
    await transferHouseholdOwnership({ householdId: original, clerkUserId: "ann", targetClerkUserId: "bob" });
    await leaveHousehold({ householdId: original, clerkUserId: "ann" });

    const contexts = await Promise.all([requireHouseholdContext(), requireHouseholdContext()]);

    expect(contexts[0].householdId).toBe(contexts[1].householdId);
    expect(contexts[0]).toMatchObject({ role: "owner" });
    expect(contexts[0].householdId).not.toBe(original);
    expect(await kitchenIds()).toHaveLength(2);
    expect(await rolesIn(original)).toEqual({ bob: "owner" });
  });
});

describe("removing a cook", () => {
  const remove = (clerkUserId: string, targetClerkUserId: string) =>
    removeHouseholdMember({ householdId: "home", clerkUserId, targetClerkUserId });

  it("removes a member, cancels their unused invites and gives them their own kitchen", async () => {
    await addKitchen("home", [["ann", "owner"], ["host", "member"]]);
    await addInvite("theirs", "home");

    expect(await remove("ann", "host")).toMatchObject({ status: "removed" });
    expect(await rolesIn("home")).toEqual({ ann: "owner" });
    expect(await inviteRow("theirs")).toBeUndefined();

    mockAuth.mockResolvedValue({ userId: "host" });
    const next = await requireHouseholdContext();
    expect(next.role).toBe("owner");
    expect(next.householdId).not.toBe("home");
  });

  it("changes nothing when it is not allowed", async () => {
    const roles = { ann: "owner", olive: "owner", bob: "member", cat: "member" } as const;
    await addKitchen("home", Object.entries(roles));
    await addKitchen("elsewhere", [["stranger", "owner"]]);

    expect(await remove("bob", "cat")).toMatchObject({ status: "not_owner" });
    expect(await remove("stranger", "cat")).toMatchObject({ status: "not_owner" });
    expect(await remove("ann", "ann")).toMatchObject({ status: "target_is_self" });
    expect(await remove("ann", "olive")).toMatchObject({ status: "target_is_owner" });
    expect(await remove("ann", "stranger")).toMatchObject({ status: "target_not_member" });
    expect(await rolesIn("home")).toEqual(roles);
    expect(await rolesIn("elsewhere")).toEqual({ stranger: "owner" });
  });

  it("does not remove someone who just became the owner", async () => {
    await addKitchen("home", [["ann", "owner"], ["bob", "member"]]);

    const [transferred, removed] = await Promise.all([
      transferHouseholdOwnership({ householdId: "home", clerkUserId: "ann", targetClerkUserId: "bob" }),
      remove("ann", "bob"),
    ]);

    expect([transferred.status, removed.status]).toEqual(["transferred", "not_owner"]);
    expect(await rolesIn("home")).toEqual({ ann: "member", bob: "owner" });
  });
});
