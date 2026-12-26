import crypto from "node:crypto";
import { cache } from "react";

import { auth, currentUser } from "@clerk/nextjs/server";
import { and, eq, gt, is, isNull, sql } from "drizzle-orm";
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
 * on one kitchen instead of each creating their own.
 */
async function createHouseholdForNewUser(db: Database, clerkUserId: string) {
  const user = await currentUser();
  const now = new Date().toISOString();
  let householdId = `kitchen_${crypto.createHash("sha256").update(clerkUserId).digest("hex").slice(0, 32)}`;
  const household = {
    name: buildHouseholdName(user?.firstName ?? user?.username ?? null),
    createdAt: now,
    updatedAt: now,
  };

  let created = await db.insert(households)
    .values({ householdId, ...household })
    .onConflictDoNothing()
    .returning();

  if (created.length === 0) {
    const existingMember = await db.query.householdMembers.findFirst({
      where: (table, { and, eq, ne }) => and(eq(table.householdId, householdId), ne(table.clerkUserId, clerkUserId)),
      columns: { membershipId: true },
    });
    if (existingMember) {
      // Their original kitchen now belongs to other cooks, so it must not be handed back.
      householdId = crypto.randomUUID();
      created = await db.insert(households)
        .values({ householdId, ...household })
        .returning();
    }
  }

  await db.insert(householdMembers)
    .values({ householdId, clerkUserId, role: "owner", joinedAt: now })
    .onConflictDoNothing()
    .run();

  if (created.length > 0) {
    logAudit("household.auto_created", { target: { householdId } });
  }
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
    if (await wouldAbandonHousehold(db, membership)) {
      return {
        preview: {
          status: "sole_owner_blocked",
          currentHouseholdName: membership.household.name,
          message: `You're the only owner of ${membership.household.name}, and it still has other cooks, recipes, boards or connections. Joining another kitchen would leave it without an owner.`,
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

/** True when leaving would strand other cooks or saved data in a kitchen nobody owns. */
async function wouldAbandonHousehold(db: Database, membership: { householdId: string; clerkUserId: string; role: string }) {
  const { householdId } = membership;
  const members = await db.query.householdMembers.findMany({
    where: (table, { eq }) => eq(table.householdId, householdId),
    columns: { clerkUserId: true, role: true },
  });
  const others = members.filter((member) => member.clerkUserId !== membership.clerkUserId);
  if (others.some((member) => member.role === "owner")) return false;
  if (others.length > 0) return membership.role === "owner";

  return hasRowsForHousehold(db, householdId, [
    householdRecipes,
    householdBoards,
    boardSyncSubscriptions,
    pinterestAccounts,
    householdAiConnections,
  ]);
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
