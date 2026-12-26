import crypto from "node:crypto";
import { cache } from "react";

import { auth, currentUser } from "@clerk/nextjs/server";
import { and, eq, gt, is, isNull, ne, sql } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";

import { openDatabase } from "@/lib/server/database";
import * as schema from "@/src/db/schema";
import {
  boardSyncSubscriptions,
  householdAiConnections,
  householdBoards,
  householdInvites,
  householdMembers,
  householdRecipes,
  households,
  oauthStates,
  pinterestAccounts,
} from "@/src/db/schema";
import {
  AuthenticationError,
  AuthorizationError,
} from "@/lib/server/errors";
import { logAudit, logWarn } from "@/lib/server/logger";
import { updateRequestContext } from "@/lib/server/request-context";

export type HouseholdRole = "owner" | "member";

export type HouseholdContext = {
  householdId: string;
  householdName: string;
  householdLogoUrl: string | null;
  householdTimeZone: string;
  role: HouseholdRole;
  clerkUserId: string;
};

export type HouseholdMembership = {
  householdId: string;
  role: HouseholdRole;
  clerkUserId: string;
};

type Database = Awaited<ReturnType<typeof openDatabase>>["db"];

export type JoinHouseholdResult =
  | { status: "joined"; householdId: string; householdName: string; message: string }
  | { status: "already_member"; householdId: string; householdName: string; message: string }
  | { status: "invalid_invite"; reason: "not_found" | "used" | "expired"; message: string }
  | { status: "sole_owner_blocked"; currentHouseholdName: string; message: string };

export type HouseholdInvitePreview =
  | { status: "ready"; householdId: string; householdName: string; expiresAt: string; currentHouseholdName: string | null }
  | Exclude<JoinHouseholdResult, { status: "joined" }>;

export type TransferOwnershipResult =
  | { status: "transferred"; message: string }
  | { status: "not_owner" | "target_is_self" | "target_not_member" | "target_already_owner" | "target_inactive"; message: string };

export type LeaveHouseholdResult =
  | { status: "left"; message: string }
  | { status: "not_member" | "only_member" | "must_transfer"; message: string };

export type RemoveMemberResult =
  | { status: "removed"; message: string }
  | { status: "not_owner" | "target_is_self" | "target_not_member" | "target_is_owner"; message: string };

export const requireHouseholdContext = cache(async function requireHouseholdContext(): Promise<HouseholdContext> {
  const { userId } = await auth();

  if (!userId) {
    logWarn("auth.authentication_required");
    throw new AuthenticationError();
  }

  updateRequestContext({
    actor: {
      clerkUserId: userId,
    },
  });

  const { db, sqlite } = await openDatabase();

  try {
    let membership = await findActiveMembership(db, userId);

    if (!membership) {
      await createHouseholdForNewUser(db, userId);
      membership = await findActiveMembership(db, userId);
    }

    if (!membership) {
      throw new Error("The new kitchen membership could not be read back.");
    }

    updateRequestContext({
      actor: {
        clerkUserId: userId,
        householdId: membership.householdId,
        householdRole: membership.role,
      },
    });
    return {
      householdId: membership.householdId,
      householdName: membership.household.name,
      householdLogoUrl: membership.household.logoUrl,
      householdTimeZone: membership.household.timeZone,
      role: membership.role as HouseholdRole,
      clerkUserId: userId,
    };
  } finally {
    await sqlite.close();
  }
});

/** The order is fixed so a user with several memberships always gets the same kitchen. */
function findMemberships(db: Database, clerkUserId: string) {
  return db.query.householdMembers.findMany({
    where: (table, { eq }) => eq(table.clerkUserId, clerkUserId),
    orderBy: (table, { asc }) => [asc(table.joinedAt), asc(table.membershipId)],
    with: { household: true },
  });
}

async function findActiveMembership(db: Database, clerkUserId: string) {
  const [membership] = await findMemberships(db, clerkUserId);
  return membership;
}

/**
 * Simultaneous first requests all compute the same kitchen id, so they converge
 * on one kitchen instead of each creating their own. A kitchen that now belongs
 * to other cooks is never handed back: the next id in the sequence is used.
 */
async function createHouseholdForNewUser(db: Database, clerkUserId: string) {
  const user = await currentUser();
  const now = new Date().toISOString();
  const household = {
    name: buildHouseholdName(user?.firstName ?? user?.username ?? null),
    createdAt: now,
    updatedAt: now,
  };

  let householdId: string;
  let wasCreated: boolean;
  for (let attempt = 0; ; attempt += 1) {
    const candidateId = buildHouseholdId(clerkUserId, attempt);
    const created = await db.insert(households)
      .values({ householdId: candidateId, ...household })
      .onConflictDoNothing()
      .returning();
    const otherMember = created.length > 0 ? undefined : await db.query.householdMembers.findFirst({
      where: (table, { and, eq, ne }) => and(eq(table.householdId, candidateId), ne(table.clerkUserId, clerkUserId)),
      columns: { membershipId: true },
    });
    if (!otherMember) {
      householdId = candidateId;
      wasCreated = created.length > 0;
      break;
    }
  }

  await db.insert(householdMembers)
    .values({ householdId, clerkUserId, role: "owner", joinedAt: now })
    .onConflictDoNothing()
    .run();

  if (wasCreated) {
    logAudit("household.auto_created", { target: { householdId } });
  }
}

function buildHouseholdId(clerkUserId: string, attempt: number) {
  const seed = attempt === 0 ? clerkUserId : `${clerkUserId}:${attempt}`;
  return `kitchen_${crypto.createHash("sha256").update(seed).digest("hex").slice(0, 32)}`;
}

/** Shows what joining would do, without changing anything or creating a kitchen. */
export async function getHouseholdInvitePreview(args: {
  inviteToken: string;
  clerkUserId: string;
}): Promise<HouseholdInvitePreview> {
  const { db, sqlite } = await openDatabase();
  try {
    return (await evaluateInvite(db, args)).preview;
  } finally {
    await sqlite.close();
  }
}

export async function joinHouseholdWithInvite(args: {
  inviteToken: string;
  clerkUserId: string;
}): Promise<JoinHouseholdResult> {
  const { sqlite } = await openDatabase();

  try {
    const result = await sqlite.transaction(async (transaction): Promise<JoinHouseholdResult> => {
      const tx = transaction as unknown as Database;
      const { preview, otherHouseholdIds } = await evaluateInvite(tx, args);
      if (preview.status !== "ready") return preview;

      const now = new Date().toISOString();
      const consumed = await tx.update(householdInvites)
        .set({ consumedAt: now, consumedByClerkUserId: args.clerkUserId })
        .where(and(
          eq(householdInvites.inviteToken, args.inviteToken),
          isNull(householdInvites.consumedAt),
          gt(householdInvites.expiresAt, now),
        ))
        .returning();
      if (consumed.length === 0) return invalidInvite("used");

      for (const householdId of otherHouseholdIds) {
        await tx.delete(householdMembers)
          .where(and(eq(householdMembers.householdId, householdId), eq(householdMembers.clerkUserId, args.clerkUserId)))
          .run();
        await cleanUpAbandonedHousehold(tx, householdId);
      }
      await tx.insert(householdMembers)
        .values({ householdId: preview.householdId, clerkUserId: args.clerkUserId, role: "member", joinedAt: now })
        .onConflictDoNothing()
        .run();

      return {
        status: "joined",
        householdId: preview.householdId,
        householdName: preview.householdName,
        message: `You joined ${preview.householdName}.`,
      };
    });

    if (result.status === "joined") {
      logAudit("household.invite_joined", { target: { householdId: result.householdId } });
    }
    return result;
  } finally {
    await sqlite.close();
  }
}

/** Makes another cook the owner. The current owner stays in the kitchen as a member. */
export async function transferHouseholdOwnership(args: {
  householdId: string;
  clerkUserId: string;
  targetClerkUserId: string;
}): Promise<TransferOwnershipResult> {
  const { householdId, clerkUserId, targetClerkUserId } = args;
  if (targetClerkUserId === clerkUserId) {
    return { status: "target_is_self", message: "Choose another cook to make the owner." };
  }

  const { sqlite } = await openDatabase();
  try {
    const result = await sqlite.transaction(async (transaction): Promise<TransferOwnershipResult> => {
      const tx = transaction as unknown as Database;
      if (await findRole(tx, householdId, clerkUserId) !== "owner") {
        return { status: "not_owner", message: "Only an owner can transfer ownership." };
      }
      const targetRole = await findRole(tx, householdId, targetClerkUserId);
      if (!targetRole) return { status: "target_not_member", message: "That person is no longer in this kitchen." };
      if (targetRole === "owner") return { status: "target_already_owner", message: "That cook is already an owner." };
      // Someone in several kitchens only ever sees one, so they could not manage this one.
      if ((await findActiveMembership(tx, targetClerkUserId))?.householdId !== householdId) {
        return { status: "target_inactive", message: "That cook is using a different kitchen, so they can't become the owner of this one." };
      }

      const promoted = await tx.update(householdMembers)
        .set({ role: "owner" })
        .where(and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.clerkUserId, targetClerkUserId),
          ne(householdMembers.role, "owner"),
          otherOwnerExists(householdId, targetClerkUserId, clerkUserId),
        ))
        .returning();
      const demoted = await tx.update(householdMembers)
        .set({ role: "member" })
        .where(and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.clerkUserId, clerkUserId),
          eq(householdMembers.role, "owner"),
          otherOwnerExists(householdId, clerkUserId, targetClerkUserId),
        ))
        .returning();
      // Throwing rolls back both writes.
      if (promoted.length !== 1 || demoted.length !== 1) throw new Error("Ownership changed during the transfer.");
      return { status: "transferred", message: "Ownership transferred. You're now a cook in this kitchen." };
    });

    if (result.status === "transferred") {
      logAudit("household.ownership_transferred", { target: { householdId, clerkUserId: targetClerkUserId } });
    }
    return result;
  } finally {
    await sqlite.close();
  }
}

/** Their next visit opens another kitchen they belong to, or creates a new one. */
export async function leaveHousehold(args: { householdId: string; clerkUserId: string }): Promise<LeaveHouseholdResult> {
  const { householdId, clerkUserId } = args;
  const { sqlite } = await openDatabase();
  try {
    const result = await sqlite.transaction(async (transaction): Promise<LeaveHouseholdResult> => {
      const tx = transaction as unknown as Database;
      const left = await tx.delete(householdMembers)
        .where(and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.clerkUserId, clerkUserId),
          sql`EXISTS (SELECT 1 FROM household_members AS other WHERE other.household_id = ${householdId} AND other.clerk_user_id <> ${clerkUserId})`,
          sql`(${householdMembers.role} <> 'owner' OR ${otherOwnerExists(householdId, clerkUserId)})`,
        ))
        .returning();
      if (left.length > 0) return { status: "left", message: "You left the kitchen." };

      const role = await findRole(tx, householdId, clerkUserId);
      if (!role) return { status: "not_member", message: "You're no longer in this kitchen." };
      const otherMember = await tx.query.householdMembers.findFirst({
        where: (table, { and, eq, ne }) => and(eq(table.householdId, householdId), ne(table.clerkUserId, clerkUserId)),
        columns: { membershipId: true },
      });
      return otherMember
        ? { status: "must_transfer", message: "You're the only owner. Make another cook the owner before you leave." }
        : { status: "only_member", message: "You're the only person in this kitchen, so you can't leave. Nobody would be left to own its recipes and settings." };
    });

    if (result.status === "left") {
      logAudit("household.member_left", { target: { householdId, clerkUserId } });
    }
    return result;
  } finally {
    await sqlite.close();
  }
}

/** Removes access only. The cook's reviews, meals and recipes stay with the kitchen. */
export async function removeHouseholdMember(args: {
  householdId: string;
  clerkUserId: string;
  targetClerkUserId: string;
}): Promise<RemoveMemberResult> {
  const { householdId, clerkUserId, targetClerkUserId } = args;
  if (targetClerkUserId === clerkUserId) {
    return { status: "target_is_self", message: "You can't remove yourself. Leave the kitchen instead." };
  }

  const { sqlite } = await openDatabase();
  try {
    const result = await sqlite.transaction(async (transaction): Promise<RemoveMemberResult> => {
      const tx = transaction as unknown as Database;
      const removed = await tx.delete(householdMembers)
        .where(and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.clerkUserId, targetClerkUserId),
          ne(householdMembers.role, "owner"),
          otherOwnerExists(householdId, targetClerkUserId, clerkUserId),
        ))
        .returning();
      if (removed.length > 0) {
        // A former owner may still hold an unused link, which would let them straight back in.
        await tx.delete(householdInvites)
          .where(and(
            eq(householdInvites.householdId, householdId),
            eq(householdInvites.createdByClerkUserId, targetClerkUserId),
            isNull(householdInvites.consumedAt),
          ))
          .run();
        return { status: "removed", message: "Cook removed from the kitchen." };
      }

      if (await findRole(tx, householdId, clerkUserId) !== "owner") {
        return { status: "not_owner", message: "Only an owner can remove a cook." };
      }
      return await findRole(tx, householdId, targetClerkUserId)
        ? { status: "target_is_owner", message: "An owner can't be removed by another owner." }
        : { status: "target_not_member", message: "That person is no longer in this kitchen." };
    });

    if (result.status === "removed") {
      logAudit("household.member_removed", { target: { householdId, clerkUserId: targetClerkUserId } });
    }
    return result;
  } finally {
    await sqlite.close();
  }
}

async function findRole(db: Database, householdId: string, clerkUserId: string) {
  const membership = await db.query.householdMembers.findFirst({
    where: (table, { and, eq }) => and(eq(table.householdId, householdId), eq(table.clerkUserId, clerkUserId)),
    columns: { role: true },
  });
  return membership?.role ?? null;
}

/** SQL condition: someone else owns the kitchen or, when `ownerId` is given, that person does. */
function otherOwnerExists(householdId: string, clerkUserId: string, ownerId?: string) {
  const isExpectedOwner = ownerId ? sql` AND other.clerk_user_id = ${ownerId}` : sql``;
  return sql`EXISTS (SELECT 1 FROM household_members AS other WHERE other.household_id = ${householdId} AND other.role = 'owner' AND other.clerk_user_id <> ${clerkUserId}${isExpectedOwner})`;
}

async function evaluateInvite(
  db: Database,
  args: { inviteToken: string; clerkUserId: string },
): Promise<{ preview: HouseholdInvitePreview; otherHouseholdIds: string[] }> {
  const invite = await db.query.householdInvites.findFirst({
    where: (table, { eq }) => eq(table.inviteToken, args.inviteToken),
    with: { household: true },
  });
  if (!invite) return { preview: invalidInvite("not_found"), otherHouseholdIds: [] };

  const memberships = await findMemberships(db, args.clerkUserId);
  if (memberships[0]?.householdId === invite.householdId) {
    return {
      preview: {
        status: "already_member",
        householdId: invite.householdId,
        householdName: invite.household.name,
        message: `You're already in ${invite.household.name}.`,
      },
      otherHouseholdIds: [],
    };
  }
  if (invite.consumedAt) return { preview: invalidInvite("used"), otherHouseholdIds: [] };
  if (new Date(invite.expiresAt).getTime() <= Date.now()) {
    return { preview: invalidInvite("expired"), otherHouseholdIds: [] };
  }

  const others = memberships.filter((membership) => membership.householdId !== invite.householdId);
  for (const membership of others) {
    const blocker = await findLeaveBlocker(db, membership);
    if (blocker) {
      const kitchenName = membership.household.name;
      return {
        preview: {
          status: "sole_owner_blocked",
          currentHouseholdName: kitchenName,
          message: blocker === "other_cooks"
            ? `You're the only owner of ${kitchenName}, and it still has other cooks. Transfer ownership to one of them in Settings, under Kitchen, then open this invite again.`
            : `You're the only person in ${kitchenName}, and it still has recipes, boards or connections. Joining another kitchen would leave it without an owner. To join, first invite someone to it and transfer ownership to them in Settings, under Kitchen.`,
        },
        otherHouseholdIds: [],
      };
    }
  }

  return {
    preview: {
      status: "ready",
      householdId: invite.householdId,
      householdName: invite.household.name,
      expiresAt: invite.expiresAt,
      currentHouseholdName: others[0]?.household.name ?? null,
    },
    otherHouseholdIds: others.map((membership) => membership.householdId),
  };
}

function invalidInvite(reason: "not_found" | "used" | "expired"): Extract<JoinHouseholdResult, { status: "invalid_invite" }> {
  const messages = {
    not_found: "This invite link isn't valid.",
    used: "This invite has already been used. Ask for a new link.",
    expired: "This invite has expired. Ask for a new link.",
  };
  return { status: "invalid_invite", reason, message: messages[reason] };
}

/** Says what leaving would strand in a kitchen nobody owns, or null when leaving is safe. */
async function findLeaveBlocker(
  db: Database,
  membership: { householdId: string; clerkUserId: string; role: string },
): Promise<"other_cooks" | "saved_data" | null> {
  const { householdId } = membership;
  const members = await db.query.householdMembers.findMany({
    where: (table, { eq }) => eq(table.householdId, householdId),
    columns: { clerkUserId: true, role: true },
  });
  const others = members.filter((member) => member.clerkUserId !== membership.clerkUserId);
  if (others.some((member) => member.role === "owner")) return null;
  if (others.length > 0) return membership.role === "owner" ? "other_cooks" : null;

  const hasSavedData = await hasRowsForHousehold(db, householdId, [
    householdRecipes,
    householdBoards,
    boardSyncSubscriptions,
    pinterestAccounts,
    householdAiConnections,
  ]);
  return hasSavedData ? "saved_data" : null;
}

/** Deletes a kitchen nobody belongs to, but only when no table still refers to it. */
async function cleanUpAbandonedHousehold(db: Database, householdId: string) {
  if (await hasRowsForHousehold(db, householdId, [householdMembers])) return;

  await db.delete(householdInvites).where(eq(householdInvites.householdId, householdId)).run();
  await db.delete(oauthStates).where(eq(oauthStates.householdId, householdId)).run();

  const householdTables = (Object.values(schema) as unknown[])
    .filter((value): value is SQLiteTable => value !== households && is(value, SQLiteTable))
    .filter((table) => getTableConfig(table).columns.some((column) => column.name === "household_id"));
  if (await hasRowsForHousehold(db, householdId, householdTables)) return;

  await db.delete(households).where(eq(households.householdId, householdId)).run();
}

async function hasRowsForHousehold(db: Database, householdId: string, tables: SQLiteTable[]) {
  const checks = tables.map((table) => sql`EXISTS (SELECT 1 FROM ${table} WHERE household_id = ${householdId})`);
  const rows = await db.all<{ found: number }>(sql`SELECT (${sql.join(checks, sql` OR `)}) AS found`);
  return Boolean(rows[0]?.found);
}

export async function requireHouseholdRole(role: HouseholdRole) {
  const context = await requireHouseholdContext();

  if (context.role !== role) {
    logWarn("auth.household_role_denied", {
      result: {
        requiredRole: role,
        actualRole: context.role,
      },
    });
    throw new AuthorizationError(`This action requires ${role} access.`);
  }

  return context;
}

export async function getHouseholdMembership(args: {
  householdId: string;
  clerkUserId: string;
}): Promise<HouseholdMembership | null> {
  const { db, sqlite } = await openDatabase();

  try {
    const membership = await db.query.householdMembers.findFirst({
      where: (table, { and, eq }) =>
        and(
          eq(table.householdId, args.householdId),
          eq(table.clerkUserId, args.clerkUserId),
        ),
    });

    if (!membership) {
      return null;
    }

    return {
      householdId: membership.householdId,
      role: membership.role as HouseholdRole,
      clerkUserId: membership.clerkUserId,
    };
  } finally {
    await sqlite.close();
  }
}

export async function listHouseholdMembers(householdId: string) {
  const { db, sqlite } = await openDatabase();

  try {
    return await db.query.householdMembers.findMany({
      where: (table, { eq }) => eq(table.householdId, householdId),
      orderBy: (table, { asc }) => [asc(table.joinedAt)],
    });
  } finally {
    await sqlite.close();
  }
}

function buildHouseholdName(firstName: string | null) {
  if (!firstName) {
    return "Shared kitchen";
  }

  return `${firstName}'s kitchen`;
}
