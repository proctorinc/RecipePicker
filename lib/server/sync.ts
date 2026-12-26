import { createId } from "@paralleldrive/cuid2";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";

import { type SubscriptionTier } from "@/lib/server/access";
import { openDatabase } from "@/lib/server/database";
import {
  boardSyncSubscriptions,
  householdBoards,
  householdPins,
  householdRecipeInstructions,
  householdRecipeParseJobItems,
  householdRecipes,
  households,
  pinterestAccounts,
  pinterestSyncJobs,
  pinterestSyncJobSeenRecipes,
  pinterestSyncRecipeChanges,
  pinterestSyncRuns,
  recipeFolderMemberships,
  recipeFolders,
} from "@/lib/server/db";
import { isUserFacingError, UserFacingError } from "@/lib/server/errors";
import { createRecipeParseJob } from "@/lib/server/recipe-parse-jobs";
import { sendPinterestSyncRequestedEvent, sendRecipeParseJobRequestedEvent } from "@/src/inngest/events";
import { logDebug, logError, logInfo, logWarn } from "@/lib/server/logger";
import { getPinImageUrl } from "@/lib/server/media";
import { isPinterestSyncStale, PINTEREST_SYNC_STALE_MS } from "@/lib/pinterest-sync-progress";
import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";
import {
  fetchAllPins,
  fetchPinterestPinsPage,
  getAffectedRows,
  getValidPinterestAccessToken,
  withPinterestAccessToken,
  type PinterestPin,
} from "@/lib/server/pinterest";
import { PINTEREST_PINS_PAGE_SIZE, PinterestApiError } from "@/src/pinterest-api";

export const PINTEREST_SYNC_LEASE_MS = PINTEREST_SYNC_STALE_MS;
/** Longer waits would outlive the lease, so those syncs fail and run again later. */
export const PINTEREST_SYNC_MAX_RETRY_DELAY_MS = 8 * 60 * 1000;
const NIGHTLY_WINDOW_HOURS = 4;
const NIGHTLY_MAX_ATTEMPTS = 3;
const UNPARSED_RECIPE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const WRITE_BATCH_SIZE = 100;
const PINTEREST_FOLDER_SOURCE = "pinterest";

const SYNC_FAILURE_MESSAGES = {
  busy: "Pinterest is limiting requests right now. Try the sync again later.",
  unreachable: "Pinterest could not be reached. Try the sync again later.",
  rejected: "Pinterest rejected the sync request. Try the sync again later.",
  interrupted: "Pinterest sync was interrupted. You can retry it.",
  unexpected: "The sync stopped because of an unexpected error. You can retry it.",
  parseHandoff: "Recipes were imported, but parsing could not be started. The next sync will try again.",
} as const;

type Db = Awaited<ReturnType<typeof openDatabase>>["db"];
type InTransaction = <T>(work: (tx: Db) => Promise<T>) => Promise<T>;
type SyncJob = typeof pinterestSyncJobs.$inferSelect;
type SyncBoardRef = { id: string; name: string | null };

export type PinterestSyncTrigger = "manual" | "auto_feed_load" | "auto_new_pins" | "nightly_full" | "force";
type PinterestSyncType = "new_pins" | "full";

type SyncClaimOptions = {
  householdId: string;
  trigger: PinterestSyncTrigger;
  cooldownMs?: number;
  requireEnabledBoards: boolean;
};

type SyncClaimResult =
  | { status: "claimed"; startedAt: string }
  | { status: "skipped_not_connected" | "skipped_no_boards" | "skipped_cooldown" | "skipped_locked" | "skipped_disabled" };

type PinterestSectionSummary = {
  id: string;
  name: string | null;
  rawJson: string;
};

async function openSyncDatabase(sqlitePath?: string) {
  const { db, sqlite, targetLabel } = await openDatabase(sqlitePath);
  const inTransaction: InTransaction = async (work) => await sqlite.transaction((tx) => work(tx as unknown as Db));
  return { db, sqlite, inTransaction, targetLabel };
}

export class PinterestSyncBusyError extends UserFacingError {
  constructor() {
    super("Pinterest sync is already running.");
  }
}

/** Safe to show to people. Also accepts messages that already went through here. */
export function describePinterestSyncError(error: unknown): string {
  if (isUserFacingError(error)) return error.message;
  if (error instanceof PinterestApiError) {
    if (error.status === 429) return SYNC_FAILURE_MESSAGES.busy;
    if (error.status === null || error.status >= 500) return SYNC_FAILURE_MESSAGES.unreachable;
    return SYNC_FAILURE_MESSAGES.rejected;
  }
  const message = error instanceof Error ? error.message : String(error);
  return (Object.values(SYNC_FAILURE_MESSAGES) as string[]).includes(message)
    ? message
    : SYNC_FAILURE_MESSAGES.unexpected;
}

export function getPinterestAutoSyncCooldownMs(_tier: SubscriptionTier) {
  return 60 * 60 * 1000;
}

export function formatPinterestAutoSyncFrequency(_tier: SubscriptionTier) {
  return "at most every 1h when you open the feed";
}

export function formatPinterestSyncTrigger(trigger: string) {
  if (trigger === "auto_new_pins") return "New pin sync";
  if (trigger === "nightly_full") return "Nightly full sync";
  if (trigger === "auto_feed_load") return "Automatic (legacy)";
  if (trigger === "force") return "Force resync";
  return "Manual";
}

function getPinterestSyncType(trigger: PinterestSyncTrigger): PinterestSyncType {
  return trigger === "auto_new_pins" ? "new_pins" : "full";
}

function getPinterestSyncTriggersForType(type: PinterestSyncType): PinterestSyncTrigger[] {
  return type === "new_pins"
    ? ["auto_new_pins"]
    : ["manual", "auto_feed_load", "nightly_full", "force"];
}

function getPinterestSectionName(pin: PinterestPin) {
  const sectionCandidate = pin.board_section;

  if (sectionCandidate && typeof sectionCandidate === "object" && "name" in sectionCandidate) {
    const name = sectionCandidate.name;
    return typeof name === "string" && name.trim() ? name.trim() : null;
  }

  const fallbackCandidates = [
    pin.board_section_name,
    pin.section_name,
    pin.board_section_title,
  ];

  for (const candidate of fallbackCandidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }

  return null;
}

function collectPinterestSections(pinRecords: PinterestPin[]) {
  const sections = new Map<string, PinterestSectionSummary>();

  for (const pin of pinRecords) {
    const sectionId = pin.board_section_id?.trim();
    if (!sectionId) {
      continue;
    }

    if (sections.has(sectionId)) {
      continue;
    }

    const name = getPinterestSectionName(pin);
    sections.set(sectionId, {
      id: sectionId,
      name: name ?? sectionId,
      rawJson: JSON.stringify({
        id: sectionId,
        name: name ?? sectionId,
      }),
    });
  }

  return [...sections.values()];
}

export function getNextPinterestAutoSyncEligibleAt(args: {
  autoSyncEnabled: boolean;
  lastSyncAttemptAt: string | null | undefined;
  subscriptionTier: SubscriptionTier;
}) {
  if (!args.autoSyncEnabled || !args.lastSyncAttemptAt) {
    return null;
  }

  const lastAttemptMs = new Date(args.lastSyncAttemptAt).getTime();
  if (Number.isNaN(lastAttemptMs)) {
    return null;
  }

  return new Date(
    lastAttemptMs + getPinterestAutoSyncCooldownMs(args.subscriptionTier),
  ).toISOString();
}

export function isPinterestSyncLeaseActive(
  syncInProgressAt: string | null | undefined,
  now = Date.now(),
) {
  if (!syncInProgressAt) {
    return false;
  }

  const startedAt = new Date(syncInProgressAt).getTime();
  if (Number.isNaN(startedAt)) {
    return false;
  }

  return now - startedAt < PINTEREST_SYNC_LEASE_MS;
}

export async function planPinterestAutoSync(args: {
  householdId: string;
  subscriptionTier: SubscriptionTier;
}): Promise<SyncClaimResult> {
  return claimPinterestSyncRun({
    householdId: args.householdId,
    trigger: "auto_new_pins",
    cooldownMs: getPinterestAutoSyncCooldownMs(args.subscriptionTier),
    requireEnabledBoards: true,
  });
}

export function getLocalDateTimeParts(now: Date, timeZone: string | null | undefined) {
  const resolvedTimeZone = timeZone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: resolvedTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
    return { date: `${value("year")}-${value("month")}-${value("day")}`, hour: value("hour"), minute: value("minute") };
  } catch {
    return getLocalDateTimeParts(now, "UTC");
  }
}

/** Called by the global cron. Each due household claims its own lease before a job is queued. */
export async function queueDueNightlyPinterestSyncs(now = new Date()) {
  const { db, sqlite } = await openSyncDatabase();
  const queued: string[] = [];
  let failed = 0;
  try {
    const accounts = await db.select({
      householdId: pinterestAccounts.householdId,
      connectionStatus: pinterestAccounts.connectionStatus,
      lastNightlyFullSyncLocalDate: pinterestAccounts.lastNightlyFullSyncLocalDate,
      syncInProgressAt: pinterestAccounts.syncInProgressAt,
      autoSyncEnabled: pinterestAccounts.autoSyncEnabled,
      timeZone: households.timeZone,
    }).from(pinterestAccounts)
      .innerJoin(households, eq(households.householdId, pinterestAccounts.householdId))
      .where(or(eq(pinterestAccounts.autoSyncEnabled, true), isNotNull(pinterestAccounts.syncInProgressAt)));

    for (const account of accounts) {
      if (account.syncInProgressAt && !isPinterestSyncLeaseActive(account.syncInProgressAt, now.getTime())) {
        try {
          await expireStaleSyncs(account.householdId, account.syncInProgressAt, now);
        } catch (error) {
          logError("pinterest.sync.expire_failed", error, { target: { householdId: account.householdId } });
        }
      }
      if (!account.autoSyncEnabled) continue;
      const local = getLocalDateTimeParts(now, account.timeZone);
      if (Number(local.hour) >= NIGHTLY_WINDOW_HOURS || account.lastNightlyFullSyncLocalDate === local.date) continue;

      try {
        const minutesSinceMidnight = Number(local.hour) * 60 + Number(local.minute) + 1;
        const [attempts] = await db.select({ total: count() }).from(pinterestSyncRuns).where(and(
          eq(pinterestSyncRuns.householdId, account.householdId),
          gte(pinterestSyncRuns.startedAt, new Date(now.getTime() - minutesSinceMidnight * 60_000).toISOString()),
          eq(pinterestSyncRuns.trigger, "nightly_full"),
        ));
        const maxAttempts = account.connectionStatus === "active" ? NIGHTLY_MAX_ATTEMPTS : 1;
        if ((attempts?.total ?? 0) >= maxAttempts) continue;

        const claim = await claimPinterestSyncRun({
          householdId: account.householdId,
          trigger: "nightly_full",
          requireEnabledBoards: true,
        });
        if (claim.status !== "claimed") continue;
        const job = await requestPinterestSync({
          householdId: account.householdId,
          trigger: "nightly_full",
          claimedAt: claim.startedAt,
        });
        queued.push(job.syncRunId);
      } catch (error) {
        failed += 1;
        logError("pinterest.sync.nightly_queue_failed", error, { target: { householdId: account.householdId } });
      }
    }
    return { queued, failed };
  } finally {
    await sqlite.close();
  }
}

/** Ends syncs that stopped responding, so they can be retried and stop holding the lease. */
async function expireStaleSyncs(householdId: string, lease: string, now: Date) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  try {
    const jobs = await db.query.pinterestSyncJobs.findMany({
      where: (table, { and: whereAnd, eq: whereEq, inArray: whereIn, lt: whereLt }) => whereAnd(
        whereEq(table.householdId, householdId),
        whereIn(table.status, ["queued", "running"]),
        whereLt(table.updatedAt, new Date(now.getTime() - PINTEREST_SYNC_STALE_MS).toISOString()),
      ),
      columns: { jobId: true, syncRunId: true, householdId: true, updatedAt: true },
    });
    for (const job of jobs) {
      await failSyncJob(
        inTransaction,
        job,
        SYNC_FAILURE_MESSAGES.interrupted,
      );
    }
    await releaseSyncLease(db, householdId, lease);
  } finally {
    await sqlite.close();
  }
}

/** Command-line import of one board. The app itself syncs through durable jobs. */
export async function syncBoard(
  pinterestBoardId: string,
  options: { householdId: string; sqlitePath?: string; boardName?: string | null },
) {
  const accessToken = await getValidPinterestAccessToken(options.householdId);
  const pins = await fetchAllPins(pinterestBoardId, accessToken);
  const { db, sqlite, inTransaction, targetLabel } = await openSyncDatabase(options.sqlitePath);

  try {
    const newRecipeIds: string[] = [];
    for (const pagePins of chunk(pins, PINTEREST_PINS_PAGE_SIZE)) {
      const plan = await planPinPage(db, {
        householdId: options.householdId,
        board: { id: pinterestBoardId, name: options.boardName ?? null },
        pins: pagePins,
        onlyNew: false,
        syncNow: new Date().toISOString(),
      });
      await inTransaction((tx) => writePinPage(tx, plan));
      newRecipeIds.push(...plan.recipeInserts.map((recipe) => recipe.recipeId));
    }
    return { boardId: pinterestBoardId, syncedPins: pins.length, newRecipeIds, sqlitePath: targetLabel };
  } finally {
    await sqlite.close();
  }
}

type PinValues = typeof householdPins.$inferSelect;

const PIN_TEXT_COLUMNS = [
  "boardId", "pinterestBoardId", "boardSectionId", "title", "description", "link", "sourceUrlKey",
  "altText", "dominantColor", "note", "createdAt", "parentPinId",
] as const satisfies ReadonlyArray<keyof PinValues>;
const PIN_JSON_COLUMNS = [
  "mediaJson", "mediaSourceJson", "creatorJson", "boardOwnerJson", "rawJson",
] as const satisfies ReadonlyArray<keyof PinValues>;
const PIN_UPDATE_COLUMNS = [...PIN_TEXT_COLUMNS, ...PIN_JSON_COLUMNS, "updatedAt"] as const;

type PinPagePlan = {
  householdId: string;
  boardInsert: typeof householdBoards.$inferInsert | null;
  folderInserts: Array<typeof recipeFolders.$inferInsert>;
  pinUpdates: PinValues[];
  releasedUrlKeyPinIds: string[];
  pinInserts: PinValues[];
  recipeInserts: Array<typeof householdRecipes.$inferInsert & { recipeId: string }>;
  membershipUpserts: Array<typeof recipeFolderMemberships.$inferInsert>;
  seenRecipeIds: string[];
  handledPinCount: number;
};

/** Reads only what this page refers to and works out the smallest set of writes. */
async function planPinPage(db: Db, args: {
  householdId: string;
  board: SyncBoardRef;
  pins: PinterestPin[];
  onlyNew: boolean;
  syncNow: string;
}): Promise<PinPagePlan> {
  const { householdId, board, syncNow } = args;
  const boardKey = toBoardKey(householdId, board.id);
  const plan: PinPagePlan = {
    householdId, boardInsert: null, folderInserts: [], pinUpdates: [], releasedUrlKeyPinIds: [],
    pinInserts: [], recipeInserts: [], membershipUpserts: [], seenRecipeIds: [], handledPinCount: 0,
  };
  const pins = [...new Map(args.pins.map((pin) => [pin.id, pin])).values()];
  if (pins.length === 0) return plan;

  const urlKeyByPinterestId = new Map(pins.map((pin) => [pin.id, normalizeRecipeSourceUrl(pin.link)]));
  const urlKeys = [...new Set([...urlKeyByPinterestId.values()].filter((key): key is string => key !== null))];
  const [pagePins, urlOwners] = await Promise.all([
    db.select({ pin: householdPins, recipeId: householdRecipes.recipeId }).from(householdPins)
      .leftJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
      .where(and(
        eq(householdPins.householdId, householdId),
        inArray(householdPins.pinterestPinId, pins.map((pin) => pin.id)),
      )),
    urlKeys.length === 0 ? [] : db.select({
      pinId: householdPins.pinId,
      sourceUrlKey: householdPins.sourceUrlKey,
      recipeId: householdRecipes.recipeId,
    }).from(householdPins)
      .leftJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
      .where(and(eq(householdPins.householdId, householdId), inArray(householdPins.sourceUrlKey, urlKeys))),
  ]);

  const storedByPinterestId = new Map(pagePins.map((row) => [row.pin.pinterestPinId, row]));
  const urlKeyOwners = new Map(urlOwners.map((row) => [row.sourceUrlKey!, row]));

  // Recipes people added by link own their URL too, so a Pin of the same page adds nothing.
  const addedByLink = urlKeys.length === 0 ? [] : await db.select({
    recipeId: householdRecipes.recipeId, sourceUrlKey: householdRecipes.sourceUrlKey,
  }).from(householdRecipes).where(and(
    eq(householdRecipes.householdId, householdId),
    inArray(householdRecipes.sourceUrlKey, urlKeys),
    isNull(householdRecipes.removedAt),
  ));
  const recipeIdByAddedUrl = new Map(addedByLink.map((row) => [row.sourceUrlKey!, row.recipeId]));

  // Older pins have no key. They only matter when this page brings an unknown URL.
  const unkeyedRecipes = new Map<string, string>();
  const hasUnknownUrl = pins.some((pin) => {
    const key = urlKeyByPinterestId.get(pin.id);
    return key && !storedByPinterestId.get(pin.id)?.recipeId && !urlKeyOwners.has(key) && !recipeIdByAddedUrl.has(key);
  });
  if (hasUnknownUrl) {
    const rows = await db.select({ link: householdPins.link, recipeId: householdRecipes.recipeId }).from(householdPins)
      .innerJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
      .where(and(
        eq(householdPins.householdId, householdId),
        isNull(householdPins.sourceUrlKey),
        sql`${householdPins.link} IS NOT NULL`,
      ));
    for (const row of rows) {
      const key = normalizeRecipeSourceUrl(row.link);
      if (key) unkeyedRecipes.set(key, row.recipeId);
    }
  }

  const seen = new Set<string>();
  const existing: Array<{ pin: PinterestPin; stored: PinValues; recipeId: string }> = [];
  const created: Array<{ pin: PinterestPin; stored: PinValues | null }> = [];
  for (const pin of pins) {
    const stored = storedByPinterestId.get(pin.id);
    if (stored?.recipeId) {
      if (args.onlyNew) continue;
      existing.push({ pin, stored: stored.pin, recipeId: stored.recipeId });
      seen.add(stored.recipeId);
      continue;
    }

    // A different Pin can point at the same recipe URL. Keep the original
    // recipe and its user-managed metadata unchanged.
    const key = urlKeyByPinterestId.get(pin.id);
    const sameUrlRecipeId = key ? urlKeyOwners.get(key)?.recipeId ?? recipeIdByAddedUrl.get(key) ?? unkeyedRecipes.get(key) : undefined;
    if (sameUrlRecipeId) {
      if (!args.onlyNew) seen.add(sameUrlRecipeId);
      continue;
    }

    created.push({ pin, stored: stored?.pin ?? null });
    if (key && !urlKeyOwners.has(key)) {
      urlKeyOwners.set(key, { pinId: stored?.pin.pinId ?? toPinKey(householdId, pin.id), sourceUrlKey: key, recipeId: "pending" });
    } else if (key) {
      urlKeyOwners.get(key)!.recipeId = "pending";
    }
  }
  seen.delete("pending");
  plan.handledPinCount = args.onlyNew ? created.length : pins.length;
  plan.seenRecipeIds = [...seen];
  if (existing.length + created.length === 0) return plan;

  const folderIdFor = await planFolders(db, plan, {
    board, boardKey, syncNow, pins: [...existing, ...created].map((entry) => entry.pin),
  });
  const memberships = existing.length === 0 ? [] : await db.select({
    recipeId: recipeFolderMemberships.recipeId,
    folderId: recipeFolderMemberships.folderId,
  }).from(recipeFolderMemberships).where(and(
    eq(recipeFolderMemberships.householdId, householdId),
    eq(recipeFolderMemberships.source, PINTEREST_FOLDER_SOURCE),
    inArray(recipeFolderMemberships.recipeId, existing.map((entry) => entry.recipeId)),
  ));
  const folderIdByRecipeId = new Map(memberships.map((row) => [row.recipeId, row.folderId]));

  const toValues = (pin: PinterestPin, stored: PinValues | null): PinValues => {
    const pinId = stored?.pinId ?? toPinKey(householdId, pin.id);
    const key = urlKeyByPinterestId.get(pin.id) ?? null;
    const previousKey = stored?.sourceUrlKey;
    if (previousKey && previousKey !== key && urlKeyOwners.get(previousKey)?.pinId === pinId) urlKeyOwners.delete(previousKey);
    const owner = key ? urlKeyOwners.get(key) : undefined;
    // The key is unique per kitchen. A pin that shares a URL goes without one.
    const ownsKey = key !== null && (!owner || owner.pinId === pinId);
    if (ownsKey && !owner) urlKeyOwners.set(key, { pinId, sourceUrlKey: key, recipeId: null });
    return {
      pinId, householdId, pinterestPinId: pin.id,
      boardId: boardKey, pinterestBoardId: board.id, boardSectionId: pin.board_section_id ?? null,
      title: pin.title ?? null, description: pin.description ?? null, link: pin.link ?? null,
      sourceUrlKey: ownsKey ? key : null,
      altText: pin.alt_text ?? null, dominantColor: pin.dominant_color ?? null,
      note: pin.note ?? null, createdAt: pin.created_at ?? null, parentPinId: pin.parent_pin_id ?? null,
      mediaJson: pin.media ? JSON.stringify(pin.media) : null,
      mediaSourceJson: pin.media_source ? JSON.stringify(pin.media_source) : null,
      creatorJson: pin.creator ? JSON.stringify(pin.creator) : null,
      boardOwnerJson: pin.board_owner ? JSON.stringify(pin.board_owner) : null,
      rawJson: JSON.stringify(pin), updatedAt: syncNow,
    };
  };
  const planUpdate = (stored: PinValues, values: PinValues) => {
    if (!hasPinChanged(stored, values)) return;
    plan.pinUpdates.push(values);
    if (stored.sourceUrlKey && stored.sourceUrlKey !== values.sourceUrlKey) plan.releasedUrlKeyPinIds.push(stored.pinId);
  };
  const planMembership = (recipeId: string, folderId: string) => plan.membershipUpserts.push({
    householdId, recipeId, folderId, source: PINTEREST_FOLDER_SOURCE, createdAt: syncNow, updatedAt: syncNow,
  });

  for (const { pin, stored, recipeId } of existing) {
    planUpdate(stored, toValues(pin, stored));
    const folderId = folderIdFor(pin);
    if (folderIdByRecipeId.get(recipeId) !== folderId) planMembership(recipeId, folderId);
  }
  for (const { pin, stored } of created) {
    const values = toValues(pin, stored);
    if (stored) planUpdate(stored, values);
    else plan.pinInserts.push(values);
    const recipeId = createId();
    plan.recipeInserts.push({
      recipeId, householdId, pinId: values.pinId,
      title: values.title, description: values.description,
      imageUrl: getPinImageUrl(values.mediaJson, values.rawJson),
      removedAt: null, createdAt: syncNow, updatedAt: syncNow,
    });
    plan.seenRecipeIds.push(recipeId);
    planMembership(recipeId, folderIdFor(pin));
  }
  return plan;
}

async function planFolders(db: Db, plan: PinPagePlan, args: {
  board: SyncBoardRef;
  boardKey: string;
  pins: PinterestPin[];
  syncNow: string;
}) {
  const { householdId } = plan;
  const { board, boardKey, syncNow } = args;
  const sections = collectPinterestSections(args.pins);
  const [storedBoard, storedFolders] = await Promise.all([
    db.query.householdBoards.findFirst({
      where: (table, { eq: whereEq }) => whereEq(table.boardId, boardKey),
      columns: { boardId: true },
    }),
    db.select({
      folderId: recipeFolders.folderId,
      sourceType: recipeFolders.sourceType,
      pinterestSectionId: recipeFolders.pinterestSectionId,
    }).from(recipeFolders).where(and(
      eq(recipeFolders.householdId, householdId),
      eq(recipeFolders.source, PINTEREST_FOLDER_SOURCE),
      or(
        and(eq(recipeFolders.sourceType, "board"), eq(recipeFolders.pinterestBoardId, board.id)),
        sections.length === 0 ? undefined : and(
          eq(recipeFolders.sourceType, "section"),
          inArray(recipeFolders.pinterestSectionId, sections.map((section) => section.id)),
        ),
      ),
    )),
  ]);

  const boardJson = JSON.stringify({ id: board.id, name: board.name });
  if (!storedBoard) {
    plan.boardInsert = {
      boardId: boardKey, householdId, pinterestBoardId: board.id, name: board.name,
      description: null, privacy: null, ownerJson: null, rawJson: boardJson, syncEnabled: true, lastSyncedAt: syncNow,
    };
  }

  const addFolder = (values: Pick<typeof recipeFolders.$inferInsert, "parentFolderId" | "sourceType" | "pinterestSectionId" | "name" | "rawJson">) => {
    const folderId = createId();
    plan.folderInserts.push({
      ...values, folderId, householdId, source: PINTEREST_FOLDER_SOURCE, pinterestBoardId: board.id,
      lastSyncedAt: syncNow, createdAt: syncNow, updatedAt: syncNow,
    });
    return folderId;
  };
  const boardFolderId = storedFolders.find((folder) => folder.sourceType === "board")?.folderId
    ?? addFolder({ parentFolderId: null, sourceType: "board", pinterestSectionId: null, name: board.name, rawJson: boardJson });
  const sectionFolderIds = new Map(storedFolders.flatMap((folder) =>
    folder.sourceType === "section" && folder.pinterestSectionId ? [[folder.pinterestSectionId, folder.folderId] as const] : []));
  for (const section of sections) {
    if (sectionFolderIds.has(section.id)) continue;
    sectionFolderIds.set(section.id, addFolder({
      parentFolderId: boardFolderId, sourceType: "section", pinterestSectionId: section.id,
      name: section.name, rawJson: section.rawJson,
    }));
  }

  return (pin: PinterestPin) => sectionFolderIds.get(pin.board_section_id?.trim() ?? "") ?? boardFolderId;
}

function hasPinChanged(stored: PinValues, next: PinValues) {
  return PIN_TEXT_COLUMNS.some((column) => stored[column] !== next[column])
    || PIN_JSON_COLUMNS.some((column) => stored[column] !== next[column]
      && comparablePinJson(stored[column]) !== comparablePinJson(next[column]));
}

/** Ignores key order and view counters, which change without the pin changing. */
function comparablePinJson(value: string | null) {
  if (value === null) return null;
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (!entry || typeof entry !== "object") return entry;
    return Object.fromEntries(Object.entries(entry)
      .filter(([key]) => key !== "pin_metrics")
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, nested]) => [key, normalize(nested)]));
  };
  try {
    return JSON.stringify(normalize(JSON.parse(value)));
  } catch {
    return value;
  }
}

async function writePinPage(tx: Db, plan: PinPagePlan) {
  if (plan.boardInsert) await tx.insert(householdBoards).values(plan.boardInsert).onConflictDoNothing().run();
  if (plan.folderInserts.length > 0) await tx.insert(recipeFolders).values(plan.folderInserts).run();

  // Free every key that is changing hands before any new one is assigned.
  for (const pinIds of chunk(plan.releasedUrlKeyPinIds, WRITE_BATCH_SIZE)) {
    await tx.update(householdPins).set({ sourceUrlKey: null }).where(inArray(householdPins.pinId, pinIds)).run();
  }
  for (const pins of chunk(plan.pinUpdates, WRITE_BATCH_SIZE)) {
    const assignments = PIN_UPDATE_COLUMNS.map((column) =>
      sql`${sql.identifier(householdPins[column].name)} = json_extract(changed.value, ${`$.${column}`})`);
    await tx.run(sql`
      UPDATE household_pins SET ${sql.join(assignments, sql`, `)}
      FROM json_each(${JSON.stringify(pins)}) AS changed
      WHERE household_pins.pin_id = json_extract(changed.value, '$.pinId')
    `);
  }
  for (const pins of chunk(plan.pinInserts, WRITE_BATCH_SIZE)) await tx.insert(householdPins).values(pins).run();
  for (const recipes of chunk(plan.recipeInserts, WRITE_BATCH_SIZE)) await tx.insert(householdRecipes).values(recipes).run();
  for (const memberships of chunk(plan.membershipUpserts, WRITE_BATCH_SIZE)) {
    await tx.insert(recipeFolderMemberships).values(memberships).onConflictDoUpdate({
      target: [
        recipeFolderMemberships.householdId,
        recipeFolderMemberships.recipeId,
        recipeFolderMemberships.source,
      ],
      set: { folderId: sql`excluded.folder_id`, updatedAt: sql`excluded.updated_at` },
    }).run();
  }
}

async function recordRecipeChanges(
  tx: Db,
  syncRunId: string,
  recipeIds: string[],
  changeType: "created" | "removed" | "restored",
  createdAt: string,
) {
  for (const ids of chunk(recipeIds, WRITE_BATCH_SIZE)) {
    await tx.insert(pinterestSyncRecipeChanges)
      .values(ids.map((recipeId) => ({ syncRunId, recipeId, changeType, createdAt })))
      .onConflictDoNothing()
      .run();
  }
}

async function claimPinterestSyncRun(options: SyncClaimOptions): Promise<SyncClaimResult> {
  const { db, sqlite } = await openSyncDatabase();
  const now = new Date();
  const nowIso = now.toISOString();
  const skip = (status: Exclude<SyncClaimResult["status"], "claimed">) => {
    logDebug("pinterest.sync.claim_skipped", {
      target: { householdId: options.householdId },
      result: { status },
    });
    return { status } as const;
  };

  try {
    const connection = await db.query.pinterestAccounts.findFirst({
      where: (table, { and: whereAnd, eq: whereEq }) => whereAnd(
        whereEq(table.householdId, options.householdId),
        whereEq(table.provider, "pinterest"),
      ),
      columns: {
        pinterestAccountId: true, autoSyncEnabled: true, syncInProgressAt: true,
        lastSyncAttemptAt: true, lastNewPinSyncAttemptAt: true,
      },
    });
    if (!connection) return skip("skipped_not_connected");

    const automatic = options.trigger !== "manual" && options.trigger !== "force";
    if (options.requireEnabledBoards && automatic && !connection.autoSyncEnabled) return skip("skipped_disabled");
    if (isPinterestSyncLeaseActive(connection.syncInProgressAt, now.getTime())) return skip("skipped_locked");

    const cooldownStart = options.trigger === "auto_new_pins"
      ? connection.lastNewPinSyncAttemptAt ?? connection.lastSyncAttemptAt
      : connection.lastSyncAttemptAt;
    if (options.cooldownMs && isWithinCooldown(cooldownStart, options.cooldownMs, now.getTime())) {
      return skip("skipped_cooldown");
    }

    if (options.requireEnabledBoards) {
      const enabledBoard = await db.query.boardSyncSubscriptions.findFirst({
        where: (table, { and: whereAnd, eq: whereEq }) => whereAnd(
          whereEq(table.householdId, options.householdId),
          whereEq(table.syncEnabled, true),
        ),
        columns: { subscriptionId: true },
      });
      if (!enabledBoard) return skip("skipped_no_boards");
    }

    const result = await db.update(pinterestAccounts).set({
      lastSyncAttemptAt: nowIso,
      ...(options.trigger === "auto_new_pins" ? { lastNewPinSyncAttemptAt: nowIso } : {}),
      lastSyncTrigger: options.trigger,
      syncInProgressAt: nowIso,
      updatedAt: nowIso,
    }).where(and(
      eq(pinterestAccounts.pinterestAccountId, connection.pinterestAccountId),
      connection.syncInProgressAt
        ? eq(pinterestAccounts.syncInProgressAt, connection.syncInProgressAt)
        : isNull(pinterestAccounts.syncInProgressAt),
    )).run();
    if (getAffectedRows(result) === 0) return skip("skipped_locked");

    logInfo("pinterest.sync.claimed", {
      target: { householdId: options.householdId },
      result: { trigger: options.trigger, startedAt: nowIso },
    });
    return { status: "claimed", startedAt: nowIso };
  } finally {
    await sqlite.close();
  }
}

/**
 * The lease value doubles as its owner: a job stores the same timestamp in
 * `lastHeartbeatAt`, so it can only release a lease it still holds.
 */
async function releaseSyncLease(tx: Db, householdId: string, lease: string | null) {
  if (!lease) return;
  await tx.update(pinterestAccounts).set({ syncInProgressAt: null, updatedAt: new Date().toISOString() })
    .where(and(
      eq(pinterestAccounts.householdId, householdId),
      eq(pinterestAccounts.provider, "pinterest"),
      eq(pinterestAccounts.syncInProgressAt, lease),
    )).run();
}

async function renewSyncLease(tx: Db, job: SyncJob, now: string) {
  await tx.update(pinterestAccounts).set({ syncInProgressAt: now }).where(and(
    eq(pinterestAccounts.householdId, job.householdId),
    eq(pinterestAccounts.provider, "pinterest"),
    or(
      isNull(pinterestAccounts.syncInProgressAt),
      job.lastHeartbeatAt ? eq(pinterestAccounts.syncInProgressAt, job.lastHeartbeatAt) : undefined,
      lt(pinterestAccounts.syncInProgressAt, new Date(new Date(now).getTime() - PINTEREST_SYNC_LEASE_MS).toISOString()),
    ),
  )).run();
}

async function recordSyncResult(tx: Db, args: {
  householdId: string;
  lease: string | null;
  now: string;
  errorMessage: string | null;
  nightlyLocalDate?: string;
}) {
  await tx.update(pinterestAccounts).set({
    lastSyncAt: args.now,
    lastSyncStatus: args.errorMessage === null ? "success" : "error",
    lastSyncError: args.errorMessage,
    ...(args.errorMessage === null ? { connectionStatus: "active" } : {}),
    ...(args.nightlyLocalDate ? { lastNightlyFullSyncLocalDate: args.nightlyLocalDate } : {}),
    updatedAt: args.now,
  }).where(and(
    eq(pinterestAccounts.householdId, args.householdId),
    eq(pinterestAccounts.provider, "pinterest"),
  )).run();
  await releaseSyncLease(tx, args.householdId, args.lease);
}

export function createPinterestSyncScopeKey(boardIds: Iterable<string>) {
  return [...new Set(boardIds)]
    .sort((left, right) => left.localeCompare(right))
    .join(",");
}

export type QueuedPinterestSync = { jobId: string; syncRunId: string };

/**
 * Saves the job before sending its event, so a lost request is visible and
 * retryable. Pass `claimedAt` when the caller already holds the lease.
 */
export async function requestPinterestSync(args: {
  householdId: string;
  trigger: PinterestSyncTrigger;
  requestedByClerkUserId?: string | null;
  boardId?: string | null;
  boardName?: string | null;
  claimedAt?: string;
}): Promise<QueuedPinterestSync> {
  let lease = args.claimedAt;
  if (!lease) {
    const claim = await claimPinterestSyncRun({
      householdId: args.householdId,
      trigger: args.trigger,
      requireEnabledBoards: !args.boardId,
    });
    if (claim.status !== "claimed") throw toSyncClaimError(claim.status);
    lease = claim.startedAt;
  }

  let queued: QueuedPinterestSync;
  try {
    queued = await createSyncJob({ ...args, lease });
  } catch (error) {
    const { db, sqlite } = await openSyncDatabase();
    try {
      await recordSyncResult(db, {
        householdId: args.householdId,
        lease,
        now: new Date().toISOString(),
        errorMessage: describePinterestSyncError(error),
      });
    } finally {
      await sqlite.close();
    }
    throw error;
  }

  await sendSyncEvent(queued.jobId, args.householdId);
  return queued;
}

async function sendSyncEvent(jobId: string, householdId: string) {
  try {
    await sendPinterestSyncRequestedEvent({ jobId, householdId });
  } catch (error) {
    await markPinterestSyncJobFailure(jobId, error);
    throw error;
  }
}

async function createSyncJob(args: Parameters<typeof requestPinterestSync>[0] & { lease: string }) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  try {
    const now = new Date().toISOString();
    const boards: SyncBoardRef[] = args.boardId
      ? [{ id: args.boardId, name: args.boardName ?? null }]
      : await db.select({ id: boardSyncSubscriptions.pinterestBoardId, name: boardSyncSubscriptions.boardName })
        .from(boardSyncSubscriptions)
        .where(and(
          eq(boardSyncSubscriptions.householdId, args.householdId),
          eq(boardSyncSubscriptions.syncEnabled, true),
        ));
    const syncType = getPinterestSyncType(args.trigger);
    const previousRun = syncType === "new_pins" ? null : await db.query.pinterestSyncRuns.findFirst({
      where: (table, { and: whereAnd, eq: whereEq, inArray: whereIn }) => whereAnd(
        whereEq(table.householdId, args.householdId),
        whereEq(table.status, "success"),
        whereIn(table.trigger, getPinterestSyncTriggersForType(syncType)),
      ),
      orderBy: (table) => [desc(table.startedAt)],
      columns: { pinCount: true },
    });

    return await inTransaction(async (tx) => {
      // Holding the lease means any other unfinished sync stopped responding.
      const abandoned = SYNC_FAILURE_MESSAGES.interrupted;
      await tx.update(pinterestSyncJobs).set({ status: "error", lastError: abandoned, completedAt: now, updatedAt: now })
        .where(and(eq(pinterestSyncJobs.householdId, args.householdId), inArray(pinterestSyncJobs.status, ["queued", "running"]))).run();
      await tx.update(pinterestSyncRuns).set({ status: "error", message: abandoned, completedAt: now })
        .where(and(eq(pinterestSyncRuns.householdId, args.householdId), eq(pinterestSyncRuns.status, "running"))).run();

      const run = await tx.insert(pinterestSyncRuns).values({
        householdId: args.householdId,
        trigger: args.trigger,
        status: "running",
        startedAt: now,
        syncScopeKey: createPinterestSyncScopeKey(boards.map((board) => board.id)),
        // New-pin syncs only need a bounded estimate. Full syncs learn from the
        // last successful full sync, never from an incremental sync.
        expectedPinCount: syncType === "new_pins" ? PINTEREST_PINS_PAGE_SIZE : previousRun?.pinCount ?? null,
      }).returning({ syncRunId: pinterestSyncRuns.syncRunId }).get();
      const job = await tx.insert(pinterestSyncJobs).values({
        syncRunId: run!.syncRunId,
        householdId: args.householdId,
        requestedByClerkUserId: args.requestedByClerkUserId ?? null,
        trigger: args.trigger,
        status: "queued",
        selectedBoardIdsJson: JSON.stringify(boards),
        lastHeartbeatAt: args.lease,
        parseNewRecipes: true,
        createdAt: now,
        updatedAt: now,
      }).returning({ jobId: pinterestSyncJobs.jobId }).get();
      return { jobId: job!.jobId, syncRunId: run!.syncRunId };
    });
  } finally {
    await sqlite.close();
  }
}

/** Resumes the most recent failed sync from its last saved page. */
export async function retryPinterestSync(args: { householdId: string; syncRunId: string }) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  let jobId: string;
  try {
    const job = await db.query.pinterestSyncJobs.findFirst({
      where: (table, { and: whereAnd, eq: whereEq }) => whereAnd(
        whereEq(table.syncRunId, args.syncRunId),
        whereEq(table.householdId, args.householdId),
      ),
    });
    if (!job) throw new UserFacingError("This sync cannot be retried.");
    const latestRun = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { eq: whereEq }) => whereEq(table.householdId, args.householdId),
      orderBy: (table) => [desc(table.startedAt)],
      columns: { syncRunId: true, status: true, startedAt: true },
    });
    if (latestRun?.syncRunId !== args.syncRunId) {
      throw new UserFacingError("Only the most recent failed sync can be retried.");
    }
    const stopped = (job.status === "queued" || job.status === "running") && isPinterestSyncStale({
      runStatus: latestRun.status,
      runStartedAt: latestRun.startedAt,
      jobUpdatedAt: job.updatedAt,
      jobLastHeartbeatAt: job.lastHeartbeatAt,
    });
    if (job.status !== "error" && !stopped) throw new UserFacingError("This sync cannot be retried.");

    const claim = await claimPinterestSyncRun({
      householdId: args.householdId,
      trigger: job.trigger as PinterestSyncTrigger,
      requireEnabledBoards: false,
    });
    if (claim.status !== "claimed") throw toSyncClaimError(claim.status);

    try {
      const now = new Date().toISOString();
      const restarted = await inTransaction(async (tx) => {
        const result = await tx.update(pinterestSyncJobs).set({
          status: "queued", lastHeartbeatAt: claim.startedAt, lastError: null, completedAt: null, updatedAt: now,
        }).where(and(
          eq(pinterestSyncJobs.jobId, job.jobId),
          eq(pinterestSyncJobs.status, job.status),
          eq(pinterestSyncJobs.updatedAt, job.updatedAt),
        )).run();
        if (getAffectedRows(result) === 0) return false;
        await tx.update(pinterestSyncRuns).set({ status: "running", completedAt: null, message: null })
          .where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
        return true;
      });
      if (!restarted) throw new UserFacingError("This sync cannot be retried.");
    } catch (error) {
      await releaseSyncLease(db, args.householdId, claim.startedAt);
      throw error;
    }
    jobId = job.jobId;
  } finally {
    await sqlite.close();
  }
  await sendSyncEvent(jobId, args.householdId);
}

/** Returns false when the sync had already finished. */
export async function cancelPinterestSync(args: { householdId: string; syncRunId: string }) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  try {
    const job = await db.query.pinterestSyncJobs.findFirst({
      where: (table, { and: whereAnd, eq: whereEq }) => whereAnd(
        whereEq(table.syncRunId, args.syncRunId),
        whereEq(table.householdId, args.householdId),
      ),
      columns: { jobId: true },
    });
    if (!job) return false;

    return await inTransaction(async (tx) => {
      const now = new Date().toISOString();
      const [cancelled] = await tx.update(pinterestSyncJobs)
        .set({ status: "cancelled", completedAt: now, lastError: null, updatedAt: now })
        .where(and(eq(pinterestSyncJobs.jobId, job.jobId), inArray(pinterestSyncJobs.status, ["queued", "running"])))
        .returning({ lease: pinterestSyncJobs.lastHeartbeatAt });
      if (!cancelled) return false;
      await tx.update(pinterestSyncRuns)
        .set({ status: "cancelled", completedAt: now, message: "Pinterest sync cancelled by an owner." })
        .where(eq(pinterestSyncRuns.syncRunId, args.syncRunId)).run();
      await releaseSyncLease(tx, args.householdId, cancelled.lease);
      await tx.delete(pinterestSyncJobSeenRecipes).where(eq(pinterestSyncJobSeenRecipes.jobId, job.jobId)).run();
      return true;
    });
  } finally {
    await sqlite.close();
  }
}

/**
 * Hand new recipes to one parse job after a sync succeeds. The parse job ID is
 * saved before its event is sent, so an Inngest retry can finish a failed
 * handoff without creating a duplicate.
 */
async function queuePinterestSyncRecipeParseJob(db: Db, job: SyncJob) {
  if (!job.parseNewRecipes || job.recipeParseJobQueuedAt) return;

  let parseJobId = job.recipeParseJobId;
  if (!parseJobId) {
    const recipeIds = await findUnparsedSyncedRecipeIds(db, job);
    if (recipeIds.length === 0) return;

    const requester = job.requestedByClerkUserId ?? (await db.query.pinterestAccounts.findFirst({
      where: (table, { and: whereAnd, eq: whereEq }) => whereAnd(
        whereEq(table.householdId, job.householdId),
        whereEq(table.provider, "pinterest"),
      ),
      columns: { connectedByClerkUserId: true },
    }))?.connectedByClerkUserId;
    if (!requester) throw new Error("Pinterest sync completed without a user available to request recipe parsing.");

    const parseJob = await createRecipeParseJob({
      householdId: job.householdId,
      requestedByClerkUserId: requester,
      recipeIds,
      rerun: false,
      mode: "pinterest_sync",
    });
    if (!parseJob.ok && parseJob.reason === "no_new_recipes") return;
    if (!parseJob.ok) throw new Error(`Unable to create the Pinterest recipe parse job: ${parseJob.message}`);

    parseJobId = parseJob.jobId;
    await db.update(pinterestSyncJobs)
      .set({ recipeParseJobId: parseJobId, updatedAt: new Date().toISOString() })
      .where(eq(pinterestSyncJobs.jobId, job.jobId))
      .run();
  }

  await sendRecipeParseJobRequestedEvent({ jobId: parseJobId, householdId: job.householdId, trigger: "create" });
  const now = new Date().toISOString();
  await db.update(pinterestSyncJobs)
    .set({ recipeParseJobQueuedAt: now, updatedAt: now })
    .where(eq(pinterestSyncJobs.jobId, job.jobId))
    .run();
}

/**
 * Recipes this run created, plus those left behind by earlier runs that were
 * meant to parse but failed, were cancelled, or could not hand their recipes over.
 */
async function findUnparsedSyncedRecipeIds(db: Db, job: SyncJob) {
  const earlierStatuses = job.trigger === "auto_new_pins" ? ["error", "cancelled"] : ["error", "cancelled", "success"];
  const cutoff = new Date(Date.now() - UNPARSED_RECIPE_LOOKBACK_MS).toISOString();
  const runs = await db.select({ syncRunId: pinterestSyncRuns.syncRunId }).from(pinterestSyncRuns)
    .innerJoin(pinterestSyncJobs, eq(pinterestSyncJobs.syncRunId, pinterestSyncRuns.syncRunId))
    .where(and(
      eq(pinterestSyncRuns.householdId, job.householdId),
      inArray(pinterestSyncRuns.status, earlierStatuses),
      gte(pinterestSyncRuns.startedAt, cutoff),
      eq(pinterestSyncJobs.parseNewRecipes, true),
      isNull(pinterestSyncJobs.recipeParseJobQueuedAt),
      or(ne(pinterestSyncRuns.status, "success"), sql`${pinterestSyncRuns.createdRecipeCount} > 0`),
    ));
  const runIds = [...new Set([job.syncRunId, ...runs.map((run) => run.syncRunId)])];
  const recipeIds = new Set<string>();
  for (const ids of chunk(runIds, WRITE_BATCH_SIZE)) {
    const rows = await db.selectDistinct({ recipeId: householdRecipes.recipeId })
      .from(pinterestSyncRecipeChanges)
      .innerJoin(householdRecipes, eq(householdRecipes.recipeId, pinterestSyncRecipeChanges.recipeId))
      .where(and(
        inArray(pinterestSyncRecipeChanges.syncRunId, ids),
        eq(pinterestSyncRecipeChanges.changeType, "created"),
        isNull(householdRecipes.removedAt),
        notExists(db.select({ one: sql`1` }).from(householdRecipeParseJobItems)
          .where(eq(householdRecipeParseJobItems.recipeId, householdRecipes.recipeId))),
        notExists(db.select({ one: sql`1` }).from(householdRecipeInstructions)
          .where(eq(householdRecipeInstructions.recipeId, householdRecipes.recipeId))),
      ));
    for (const row of rows) recipeIds.add(row.recipeId);
  }
  return [...recipeIds];
}

/** Moves an active job forward, unless it was cancelled or advanced since it was read. */
async function advanceSyncJob(tx: Db, job: SyncJob, values: Partial<typeof pinterestSyncJobs.$inferInsert>, now: string) {
  const result = await tx.update(pinterestSyncJobs).set({ ...values, lastHeartbeatAt: now, updatedAt: now })
    .where(and(
      eq(pinterestSyncJobs.jobId, job.jobId),
      eq(pinterestSyncJobs.status, job.status),
      eq(pinterestSyncJobs.updatedAt, job.updatedAt),
    )).run();
  if (getAffectedRows(result) === 0) return false;
  await renewSyncLease(tx, job, now);
  return true;
}

export async function processPinterestSyncJobPage(jobId: string) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  try {
    const job = await db.query.pinterestSyncJobs.findFirst({
      where: (table, { eq: whereEq }) => whereEq(table.jobId, jobId),
    });
    if (!job) return { status: "not_found" as const };
    if (job.status === "success") {
      await queuePinterestSyncRecipeParseJob(db, job);
      return { status: "finished" as const };
    }
    if (job.status !== "queued" && job.status !== "running") return { status: "finished" as const };
    const run = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { eq: whereEq }) => whereEq(table.syncRunId, job.syncRunId),
    });
    if (!run) return { status: "not_found" as const };

    const continued = { status: "continued" as const, syncRunId: job.syncRunId };
    const boards = JSON.parse(job.selectedBoardIdsJson) as SyncBoardRef[];
    const board = boards.find((item) => item.id === job.currentBoardId) ?? boards[0];
    if (!board) {
      const completed = await completeSyncJob(db, inTransaction, job, run);
      if (completed === "stale") return continued;
      if (completed === "failed") return { status: "finished" as const };
      await cleanUpSeenRecipes(db, job);
      await queuePinterestSyncRecipeParseJob(db, job);
      return { status: "completed" as const, syncRunId: job.syncRunId };
    }

    const remainingBoards = JSON.stringify(boards.filter((item) => item.id !== board.id));
    let page: Awaited<ReturnType<typeof fetchPinterestPinsPage>>;
    try {
      page = await withPinterestAccessToken(job.householdId, (token) =>
        fetchPinterestPinsPage(board.id, token, board.id === job.currentBoardId ? job.nextBookmark : null));
    } catch (error) {
      if (!(error instanceof PinterestApiError)) throw error;
      if (error.status === 403 || error.status === 404) {
        logWarn("pinterest.sync.board_skipped", {
          target: { householdId: job.householdId, boardId: board.id },
          result: { httpStatus: error.status },
        });
        const warning = `Skipped "${board.name ?? board.id}" because Pinterest could not find it or would not share it. Its recipes were kept.`;
        await inTransaction(async (tx) => {
          const now = new Date().toISOString();
          if (!await advanceSyncJob(tx, job, {
            status: "running", selectedBoardIdsJson: remainingBoards, currentBoardId: null, nextBookmark: null,
          }, now)) return;
          // Only boards left in the scope are reconciled for removals.
          await tx.update(pinterestSyncRuns).set({
            syncScopeKey: createPinterestSyncScopeKey(parseScopeKey(run.syncScopeKey).filter((id) => id !== board.id)),
            message: run.message ? `${run.message} ${warning}` : warning,
          }).where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
        });
        return continued;
      }
      if (error.retryAfterMs !== null && error.retryAfterMs <= PINTEREST_SYNC_MAX_RETRY_DELAY_MS) {
        // Keep the job looking alive while Inngest waits out the limit.
        await inTransaction((tx) => advanceSyncJob(tx, job, {}, new Date().toISOString()));
      }
      throw error;
    }

    const isIncremental = job.trigger === "auto_new_pins";
    const now = new Date().toISOString();
    const plan = await planPinPage(db, {
      householdId: job.householdId, board, pins: page.items ?? [], onlyNew: isIncremental, syncNow: now,
    });
    // Pinterest returns newest first, so a page without new pins ends an incremental board.
    const continuesBoard = Boolean(page.bookmark) && (!isIncremental || plan.recipeInserts.length > 0);
    const processedPinCount = run.processedPinCount + plan.handledPinCount;
    const createdRecipeIds = plan.recipeInserts.map((recipe) => recipe.recipeId);

    await inTransaction(async (tx) => {
      const advanced = await advanceSyncJob(tx, job, {
        status: "running",
        selectedBoardIdsJson: continuesBoard ? job.selectedBoardIdsJson : remainingBoards,
        currentBoardId: continuesBoard ? board.id : null,
        nextBookmark: continuesBoard ? page.bookmark : null,
      }, now);
      if (!advanced) return;

      await writePinPage(tx, plan);
      await recordRecipeChanges(tx, job.syncRunId, createdRecipeIds, "created", now);
      if (!isIncremental) {
        for (const recipeIds of chunk(plan.seenRecipeIds, WRITE_BATCH_SIZE)) {
          await tx.insert(pinterestSyncJobSeenRecipes)
            .values(recipeIds.map((recipeId) => ({ jobId, recipeId, boardId: board.id, createdAt: now })))
            .onConflictDoNothing().run();
        }
      }
      if (!continuesBoard) {
        await tx.update(householdBoards).set({ lastSyncedAt: now })
          .where(eq(householdBoards.boardId, toBoardKey(job.householdId, board.id))).run();
      }
      await tx.update(pinterestSyncRuns).set({
        processedPinCount,
        createdRecipeCount: run.createdRecipeCount + createdRecipeIds.length,
        ...(isIncremental ? {
          expectedPinCount: Math.max(1, Math.ceil(processedPinCount / PINTEREST_PINS_PAGE_SIZE)) * PINTEREST_PINS_PAGE_SIZE,
        } : {}),
      }).where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
    });
    return continued;
  } finally {
    await sqlite.close();
  }
}

async function completeSyncJob(
  db: Db,
  inTransaction: InTransaction,
  job: SyncJob,
  run: typeof pinterestSyncRuns.$inferSelect,
): Promise<"completed" | "failed" | "stale"> {
  const scopeBoardIds = parseScopeKey(run.syncScopeKey);
  if (scopeBoardIds.length === 0 && run.message) {
    await failSyncJob(inTransaction, job, run.message);
    return "failed";
  }

  const removed: string[] = [];
  const restored: string[] = [];
  if (job.trigger !== "auto_new_pins" && scopeBoardIds.length > 0) {
    const seenRows = await db.query.pinterestSyncJobSeenRecipes.findMany({
      where: (table, { eq: whereEq }) => whereEq(table.jobId, job.jobId),
      columns: { recipeId: true },
    });
    const seen = new Set(seenRows.map((row) => row.recipeId));
    const recipes = await db.select({
      recipeId: householdRecipes.recipeId,
      removedAt: householdRecipes.removedAt,
      addedVia: householdRecipes.addedVia,
      pinUpdatedAt: householdPins.updatedAt,
    }).from(householdRecipes)
      .innerJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
      .where(and(
        eq(householdRecipes.householdId, job.householdId),
        inArray(householdPins.pinterestBoardId, scopeBoardIds),
      ));
    for (const recipe of recipes) {
      if (seen.has(recipe.recipeId)) {
        if (recipe.removedAt) restored.push(recipe.recipeId);
      } else if (!recipe.removedAt && !recipe.addedVia && recipe.pinUpdatedAt < run.startedAt) {
        // Recipes someone added themselves stay, even after they are unpinned.
        // Pins published from the app during this run may postdate the pages it read.
        removed.push(recipe.recipeId);
      }
    }
  }

  const household = job.trigger !== "nightly_full" ? null : await db.query.households.findFirst({
    where: (table, { eq: whereEq }) => whereEq(table.householdId, job.householdId),
    columns: { timeZone: true },
  });

  return inTransaction(async (tx) => {
    const now = new Date().toISOString();
    if (!await advanceSyncJob(tx, job, { status: "success", completedAt: now }, now)) return "stale";

    for (const [recipeIds, changeType] of [[removed, "removed"], [restored, "restored"]] as const) {
      for (const ids of chunk(recipeIds, WRITE_BATCH_SIZE)) {
        await tx.update(householdRecipes)
          .set({ removedAt: changeType === "removed" ? now : null, updatedAt: now })
          .where(inArray(householdRecipes.recipeId, ids)).run();
      }
      await recordRecipeChanges(tx, job.syncRunId, recipeIds, changeType, now);
    }
    await tx.update(pinterestSyncRuns).set({
      status: "success",
      completedAt: now,
      boardCount: scopeBoardIds.length,
      pinCount: run.processedPinCount,
      removedRecipeCount: removed.length,
      restoredRecipeCount: restored.length,
    }).where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
    await recordSyncResult(tx, {
      householdId: job.householdId,
      lease: now,
      now,
      errorMessage: null,
      nightlyLocalDate: household ? getLocalDateTimeParts(new Date(run.startedAt), household.timeZone).date : undefined,
    });
    return "completed";
  });
}

/** Finished jobs no longer need their bookkeeping, and only the latest failed job can be retried. */
async function cleanUpSeenRecipes(db: Db, job: SyncJob) {
  try {
    const finishedStatuses = job.trigger === "auto_new_pins"
      ? ["error", "cancelled"]
      : ["error", "cancelled", "success"];
    await db.delete(pinterestSyncJobSeenRecipes).where(or(
      eq(pinterestSyncJobSeenRecipes.jobId, job.jobId),
      inArray(pinterestSyncJobSeenRecipes.jobId, db.select({ jobId: pinterestSyncJobs.jobId }).from(pinterestSyncJobs).where(and(
        eq(pinterestSyncJobs.householdId, job.householdId),
        inArray(pinterestSyncJobs.status, finishedStatuses),
      ))),
    )).run();
  } catch (error) {
    logError("pinterest.sync.cleanup_failed", error, { target: { householdId: job.householdId, jobId: job.jobId } });
  }
}

async function failSyncJob(
  inTransaction: InTransaction,
  job: Pick<SyncJob, "jobId" | "syncRunId" | "householdId" | "updatedAt">,
  message: string,
) {
  await inTransaction(async (tx) => {
    const now = new Date().toISOString();
    const [failed] = await tx.update(pinterestSyncJobs)
      .set({ status: "error", lastError: message, completedAt: now, updatedAt: now })
      .where(and(
        eq(pinterestSyncJobs.jobId, job.jobId),
        eq(pinterestSyncJobs.updatedAt, job.updatedAt),
        inArray(pinterestSyncJobs.status, ["queued", "running"]),
      ))
      .returning({ lease: pinterestSyncJobs.lastHeartbeatAt });
    if (!failed) return;
    await tx.update(pinterestSyncRuns).set({ status: "error", completedAt: now, message })
      .where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
    await recordSyncResult(tx, { householdId: job.householdId, lease: failed.lease, now, errorMessage: message });
  });
}

/** Called once Inngest gives up. Finished and cancelled jobs keep their result. */
export async function markPinterestSyncJobFailure(jobId: string, error: unknown) {
  const { db, sqlite, inTransaction } = await openSyncDatabase();
  try {
    const job = await db.query.pinterestSyncJobs.findFirst({
      where: (table, { eq: whereEq }) => whereEq(table.jobId, jobId),
    });
    if (!job) return;
    if (job.status === "success") {
      if (job.recipeParseJobQueuedAt) return;
      logError("pinterest.sync.parse_handoff_failed", error, { target: { householdId: job.householdId, jobId } });
      await db.update(pinterestSyncRuns).set({ message: SYNC_FAILURE_MESSAGES.parseHandoff })
        .where(eq(pinterestSyncRuns.syncRunId, job.syncRunId)).run();
      return;
    }
    await failSyncJob(
      inTransaction,
      job,
      describePinterestSyncError(error),
    );
  } finally {
    await sqlite.close();
  }
}

function parseScopeKey(scopeKey: string | null) {
  return (scopeKey ?? "").split(",").filter(Boolean);
}

function chunk<T>(items: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function isWithinCooldown(
  lastSyncAttemptAt: string | null | undefined,
  cooldownMs: number,
  nowMs: number,
) {
  if (!lastSyncAttemptAt) {
    return false;
  }

  const attemptMs = new Date(lastSyncAttemptAt).getTime();
  if (Number.isNaN(attemptMs)) {
    return false;
  }

  return nowMs - attemptMs < cooldownMs;
}

function toSyncClaimError(status: SyncClaimResult["status"]) {
  switch (status) {
    case "skipped_locked":
    case "claimed":
      return new PinterestSyncBusyError();
    case "skipped_not_connected":
      return new UserFacingError("Pinterest is not connected for this kitchen.");
    case "skipped_no_boards":
      return new UserFacingError("No boards are selected for sync yet.");
    case "skipped_cooldown":
      return new UserFacingError("Pinterest sync is cooling down.");
    case "skipped_disabled":
      return new UserFacingError("Pinterest auto-sync is disabled.");
  }
}

export function toBoardKey(householdId: string, pinterestBoardId: string) {
  return `${householdId}:${pinterestBoardId}`;
}

export function toPinKey(householdId: string, pinterestPinId: string) {
  return `${householdId}:${pinterestPinId}`;
}
