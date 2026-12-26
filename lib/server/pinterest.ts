import crypto from "node:crypto";

import { and, eq, lt } from "drizzle-orm";

import { requireOwnerOrAdminIntegrationAccess } from "@/lib/server/access";
import { openDatabase } from "@/lib/server/database";
import {
  boardSyncSubscriptions,
  oauthStates,
  pinterestAccounts,
  type pinterestAccounts as pinterestAccountsTable,
} from "@/lib/server/db";
import { AuthorizationError, UserFacingError } from "@/lib/server/errors";
import { logError } from "@/lib/server/logger";
import { decryptSecret, encryptSecret } from "@/lib/server/security";
import {
  fetchAllBoards,
  fetchAllPins,
  fetchPinterestPinsPage,
  createPinterestPin,
  getApiBaseUrl,
  pinterestFetch,
  PinterestApiError,
  requireEnv,
  type PinterestBoard,
  type PinterestPin,
} from "@/src/pinterest-api";

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
};

const PINTEREST_OAUTH_FAILURE_MESSAGE =
  "Pinterest could not complete the connection. Please try again.";
const PINTEREST_RECONNECT_MESSAGE = "Pinterest needs to be reconnected.";
const PINTEREST_NOT_CONNECTED_MESSAGE = "Pinterest is not connected for this kitchen.";
const REMOTE_BOARDS_CACHE_MS = 10 * 60 * 1000;
const REMOTE_BOARDS_FAILURE_CACHE_MS = 30 * 1000;

/** Pinterest rejected the stored credentials; only the owner can fix it. */
export class PinterestReauthorizationError extends UserFacingError {
  constructor() {
    super(PINTEREST_RECONNECT_MESSAGE);
  }
}

type ConnectionRow = typeof pinterestAccountsTable.$inferSelect;

export type PinterestConnectionStatus =
  | "not_connected"
  | "active"
  | "expiring_soon"
  | "expired"
  | "reauthorization_required"
  | "revoked";

export type PinterestConnectionSummary = {
  status: PinterestConnectionStatus;
  accountLabel: string | null;
  scope: string[];
  autoSyncEnabled: boolean;
  lastSyncAttemptAt: string | null;
  lastNewPinSyncAttemptAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastSyncTrigger: string | null;
  syncInProgressAt: string | null;
  accessTokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  connectedByClerkUserId: string | null;
};

export { fetchAllBoards, fetchAllPins, fetchPinterestPinsPage, createPinterestPin, getApiBaseUrl, requireEnv, type PinterestBoard, type PinterestPin };

export function parsePinterestScopes(scope: string | null | undefined): Set<string> {
  return new Set((scope ?? "").split(/[\s,]+/).filter(Boolean));
}

export function getPinterestOauthScopes() {
  return process.env.PINTEREST_OAUTH_SCOPES?.trim() || "boards:read,boards:write,pins:read,pins:write";
}

export function buildPinterestAuthorizeUrl(state: string) {
  const clientId = requireEnv("PINTEREST_APP_ID");
  const redirectUri = requireEnv("PINTEREST_REDIRECT_URI");
  const url = new URL("https://www.pinterest.com/oauth/");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", getPinterestOauthScopes());
  url.searchParams.set("state", state);
  return url.toString();
}

export async function createPinterestOauthState(args: {
  householdId: string;
  clerkUserId: string;
  returnTo?: string;
}) {
  const { db, sqlite } = await openDatabase();

  try {
    const state = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    await db.delete(oauthStates).where(lt(oauthStates.expiresAt, now.toISOString())).run();
    await db.insert(oauthStates)
      .values({
        state,
        provider: "pinterest",
        householdId: args.householdId,
        clerkUserId: args.clerkUserId,
        returnTo: args.returnTo ?? "/settings",
        createdAt: now.toISOString(),
        expiresAt,
      })
      .run();

    return state;
  } finally {
    await sqlite.close();
  }
}

export async function consumePinterestOauthState(state: string) {
  const { db, sqlite } = await openDatabase();

  try {
    const record = await db.query.oauthStates.findFirst({
      where: (table, { eq }) => eq(table.state, state),
    });

    if (!record) {
      throw new Error("OAuth state was not found.");
    }

    await db.delete(oauthStates).where(eq(oauthStates.state, state)).run();

    if (record.provider !== "pinterest") {
      throw new Error("OAuth state provider mismatch.");
    }

    if (new Date(record.expiresAt).getTime() < Date.now()) {
      throw new Error("OAuth state expired. Please try connecting Pinterest again.");
    }

    return record;
  } finally {
    await sqlite.close();
  }
}

export async function exchangePinterestCode(code: string) {
  const clientId = requireEnv("PINTEREST_APP_ID");
  const clientSecret = requireEnv("PINTEREST_APP_SECRET");
  const redirectUri = requireEnv("PINTEREST_REDIRECT_URI");
  const params = new URLSearchParams();
  params.set("grant_type", "authorization_code");
  params.set("code", code);
  params.set("redirect_uri", redirectUri);

  try {
    const response = await pinterestFetch(`${getApiBaseUrl().replace(/\/$/, "")}/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: buildBasicAuthHeader(clientId, clientSecret),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    }, { action: "Pinterest token exchange" });
    return (await response.json()) as TokenResponse;
  } catch (error) {
    logError("pinterest.oauth.exchange_failed", error);
    throw new UserFacingError(PINTEREST_OAUTH_FAILURE_MESSAGE);
  }
}

export async function upsertPinterestConnection(args: {
  householdId: string;
  connectedByClerkUserId: string;
  token: TokenResponse;
}) {
  remoteBoardsCache.delete(args.householdId);
  const { db, sqlite } = await openDatabase();

  try {
    const now = new Date();
    const boards = await fetchAllBoards(args.token.access_token).catch(() => [] as PinterestBoard[]);
    const accountLabel = deriveAccountLabel(boards);

    const values = {
      pinterestAccountId: `pinterest:${args.householdId}`,
      householdId: args.householdId,
      provider: "pinterest",
      connectedByClerkUserId: args.connectedByClerkUserId,
      pinterestUserId: null,
      accountLabel,
      accessTokenEncrypted: encryptSecret(args.token.access_token),
      refreshTokenEncrypted: args.token.refresh_token ? encryptSecret(args.token.refresh_token) : null,
      scope: args.token.scope ?? getPinterestOauthScopes(),
      accessTokenExpiresAt: expiresAtFromSeconds(args.token.expires_in),
      refreshTokenExpiresAt: expiresAtFromSeconds(args.token.refresh_token_expires_in),
      lastRefreshAttemptAt: null,
      lastRefreshSucceededAt: null,
      lastSyncAttemptAt: null,
      lastNewPinSyncAttemptAt: null,
      lastNightlyFullSyncLocalDate: null,
      lastSyncTrigger: null,
      lastSyncAt: null,
      lastSyncStatus: null,
      lastSyncError: null,
      autoSyncEnabled: true,
      syncInProgressAt: null,
      connectionStatus: "active",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    } satisfies ConnectionRow;

    await db.insert(pinterestAccounts)
      .values(values)
      .onConflictDoUpdate({
        target: [pinterestAccounts.householdId, pinterestAccounts.provider],
        set: {
          connectedByClerkUserId: values.connectedByClerkUserId,
          accountLabel: values.accountLabel,
          accessTokenEncrypted: values.accessTokenEncrypted,
          refreshTokenEncrypted: values.refreshTokenEncrypted,
          scope: values.scope,
          accessTokenExpiresAt: values.accessTokenExpiresAt,
          refreshTokenExpiresAt: values.refreshTokenExpiresAt,
          connectionStatus: "active",
          lastSyncStatus: null,
          lastSyncError: null,
          syncInProgressAt: null,
          updatedAt: values.updatedAt,
        },
      })
      .run();

    if (boards.length > 0) {
      await ensureBoardSubscriptions(args.householdId, boards);
    }
  } finally {
    await sqlite.close();
  }
}

export async function disconnectPinterestConnection(householdId: string) {
  remoteBoardsCache.delete(householdId);
  const { db, sqlite } = await openDatabase();

  try {
    await db.delete(pinterestAccounts)
      .where(and(eq(pinterestAccounts.householdId, householdId), eq(pinterestAccounts.provider, "pinterest")))
      .run();
  } finally {
    await sqlite.close();
  }
}

export async function getPinterestConnectionSummary(householdId: string): Promise<PinterestConnectionSummary> {
  const { household, access } = await requireOwnerOrAdminIntegrationAccess();

  if (household.householdId !== householdId && !access.isActualAdmin) {
    throw new AuthorizationError(
      "You do not have permission to view this integration.",
    );
  }

  const { db, sqlite } = await openDatabase();

  try {
    const connection = await db.query.pinterestAccounts.findFirst({
      where: (table, { and, eq }) => and(eq(table.householdId, householdId), eq(table.provider, "pinterest")),
    });

    if (!connection) {
      return {
        status: "not_connected",
        accountLabel: null,
        scope: [],
        autoSyncEnabled: false,
        lastSyncAttemptAt: null,
        lastNewPinSyncAttemptAt: null,
        lastSyncAt: null,
        lastSyncStatus: null,
        lastSyncError: null,
        lastSyncTrigger: null,
        syncInProgressAt: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        connectedByClerkUserId: null,
      };
    }

    return {
      status: deriveConnectionStatus(connection),
      accountLabel: connection.accountLabel,
      scope: [...parsePinterestScopes(connection.scope)],
      autoSyncEnabled: connection.autoSyncEnabled,
      lastSyncAttemptAt: connection.lastSyncAttemptAt,
      lastNewPinSyncAttemptAt: connection.lastNewPinSyncAttemptAt,
      lastSyncAt: connection.lastSyncAt,
      lastSyncStatus: connection.lastSyncStatus,
      lastSyncError: connection.lastSyncError,
      lastSyncTrigger: connection.lastSyncTrigger,
      syncInProgressAt: connection.syncInProgressAt,
      accessTokenExpiresAt: connection.accessTokenExpiresAt,
      refreshTokenExpiresAt: connection.refreshTokenExpiresAt,
      connectedByClerkUserId: connection.connectedByClerkUserId,
    };
  } finally {
    await sqlite.close();
  }
}

const remoteBoardsCache = new Map<string, { expiresAt: number; boards: Promise<PinterestBoard[]> }>();

/** Cached per server instance so settings pages do not call Pinterest on every render. */
export function listRemotePinterestBoards(householdId: string): Promise<PinterestBoard[]> {
  const cached = remoteBoardsCache.get(householdId);
  if (cached && cached.expiresAt > Date.now()) return cached.boards;

  const boards = withPinterestAccessToken(householdId, fetchAllBoards).then(async (result) => {
    await ensureBoardSubscriptions(householdId, result);
    return result;
  });
  const entry = { expiresAt: Date.now() + REMOTE_BOARDS_CACHE_MS, boards };
  remoteBoardsCache.set(householdId, entry);
  boards.catch(() => {
    entry.expiresAt = Date.now() + REMOTE_BOARDS_FAILURE_CACHE_MS;
  });
  return boards;
}

export async function ensureBoardSubscriptions(householdId: string, boards: PinterestBoard[]) {
  const { db, sqlite } = await openDatabase();

  try {
    const existing = await db.query.boardSyncSubscriptions.findMany({
      where: (table, { eq }) => eq(table.householdId, householdId),
      columns: { pinterestBoardId: true },
    });
    const knownIds = new Set(existing.map((row) => row.pinterestBoardId));
    const missing = boards.filter((board) => !knownIds.has(board.id));
    if (missing.length === 0) return;

    const now = new Date().toISOString();
    await db.insert(boardSyncSubscriptions)
      .values(missing.map((board) => ({
        householdId,
        pinterestBoardId: board.id,
        boardName: board.name ?? null,
        syncEnabled: false,
        createdAt: now,
        updatedAt: now,
      })))
      .onConflictDoNothing()
      .run();
  } finally {
    await sqlite.close();
  }
}

export async function setPinterestConnectionAutoSyncEnabled(args: {
  householdId: string;
  enabled: boolean;
}) {
  const { db, sqlite } = await openDatabase();

  try {
    const now = new Date().toISOString();
    const result = await db.update(pinterestAccounts)
      .set({
        autoSyncEnabled: args.enabled,
        updatedAt: now,
      })
      .where(and(eq(pinterestAccounts.householdId, args.householdId), eq(pinterestAccounts.provider, "pinterest")))
      .run();

    if (getAffectedRows(result) === 0) {
      throw new UserFacingError(PINTEREST_NOT_CONNECTED_MESSAGE);
    }
  } finally {
    await sqlite.close();
  }
}

/** Row count for either driver's write result. */
export function getAffectedRows(result: unknown) {
  const { changes, rowsAffected } = result as { changes?: number; rowsAffected?: number };
  return changes ?? rowsAffected ?? 0;
}

async function findConnection(householdId: string) {
  const { db, sqlite } = await openDatabase();
  try {
    const connection = await db.query.pinterestAccounts.findFirst({
      where: (table, { and, eq }) => and(eq(table.householdId, householdId), eq(table.provider, "pinterest")),
    });
    if (!connection) throw new UserFacingError(PINTEREST_NOT_CONNECTED_MESSAGE);
    return connection;
  } finally {
    await sqlite.close();
  }
}

export async function getValidPinterestAccessToken(householdId: string) {
  const connection = await findConnection(householdId);
  // Without a refresh token the API itself decides whether the access token still works.
  return shouldRefreshConnection(connection) && connection.refreshTokenEncrypted
    ? refreshConnection(connection)
    : decryptSecret(connection.accessTokenEncrypted);
}

/**
 * Runs `request` with a valid token. A 401 gets one refresh and one retry; the
 * connection needs reauthorization only when the refreshed token is rejected too.
 */
export async function withPinterestAccessToken<T>(
  householdId: string,
  request: (accessToken: string) => Promise<T>,
): Promise<T> {
  const token = await getValidPinterestAccessToken(householdId);
  try {
    return await request(token);
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }

  const connection = await findConnection(householdId);
  const storedToken = decryptSecret(connection.accessTokenEncrypted);
  if (storedToken === token && !connection.refreshTokenEncrypted) {
    await markReauthorizationRequired(connection);
    throw new PinterestReauthorizationError();
  }
  const nextToken = storedToken === token ? await refreshConnection(connection) : storedToken;

  try {
    return await request(nextToken);
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
    await markReauthorizationRequired(await findConnection(householdId));
    throw new PinterestReauthorizationError();
  }
}

function isUnauthorized(error: unknown) {
  return error instanceof PinterestApiError && error.status === 401;
}

async function refreshConnection(connection: ConnectionRow): Promise<string> {
  const { householdId, refreshTokenEncrypted } = connection;
  if (!refreshTokenEncrypted || hasPassed(connection.refreshTokenExpiresAt)) {
    await markReauthorizationRequired(connection);
    throw new PinterestReauthorizationError();
  }

  let refreshed: TokenResponse;
  try {
    refreshed = await refreshPinterestToken(decryptSecret(refreshTokenEncrypted));
  } catch (error) {
    // Another request may have rotated the token while this one was in flight.
    const current = await findConnection(householdId);
    if (current.refreshTokenEncrypted !== refreshTokenEncrypted) {
      return decryptSecret(current.accessTokenEncrypted);
    }
    logError("pinterest.oauth.refresh_failed", error, { target: { householdId } });
    if (!isRefreshTokenRejected(error)) throw error;
    await markReauthorizationRequired(connection);
    throw new PinterestReauthorizationError();
  }

  const { db, sqlite } = await openDatabase();
  try {
    const now = new Date().toISOString();
    const result = await db.update(pinterestAccounts)
      .set({
        accessTokenEncrypted: encryptSecret(refreshed.access_token),
        refreshTokenEncrypted: refreshed.refresh_token
          ? encryptSecret(refreshed.refresh_token)
          : refreshTokenEncrypted,
        scope: refreshed.scope ?? connection.scope,
        accessTokenExpiresAt: expiresAtFromSeconds(refreshed.expires_in),
        refreshTokenExpiresAt: refreshed.refresh_token_expires_in
          ? expiresAtFromSeconds(refreshed.refresh_token_expires_in)
          : connection.refreshTokenExpiresAt,
        lastRefreshAttemptAt: now,
        lastRefreshSucceededAt: now,
        connectionStatus: "active",
        updatedAt: now,
      })
      .where(and(
        eq(pinterestAccounts.pinterestAccountId, connection.pinterestAccountId),
        eq(pinterestAccounts.refreshTokenEncrypted, refreshTokenEncrypted),
      ))
      .run();
    if (getAffectedRows(result) > 0) return refreshed.access_token;
  } finally {
    await sqlite.close();
  }

  return decryptSecret((await findConnection(householdId)).accessTokenEncrypted);
}

/** A rejected refresh means a dead token, unless Pinterest rejected the app's own credentials. */
function isRefreshTokenRejected(error: unknown) {
  return error instanceof PinterestApiError
    && (error.status === 400 || error.status === 401)
    && !/(invalid|unauthorized)[\s_-]*client|(client|consumer|app|application)[\s_-]*(id|secret|key|credentials?|authentication)\b/i.test(error.message);
}

function hasPassed(value: string | null) {
  return value !== null && new Date(value).getTime() <= Date.now();
}

async function refreshPinterestToken(refreshToken: string) {
  const clientId = requireEnv("PINTEREST_APP_ID");
  const clientSecret = requireEnv("PINTEREST_APP_SECRET");
  const params = new URLSearchParams();
  params.set("grant_type", "refresh_token");
  params.set("refresh_token", refreshToken);

  const response = await pinterestFetch(`${getApiBaseUrl().replace(/\/$/, "")}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: buildBasicAuthHeader(clientId, clientSecret),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  }, { action: "Pinterest token refresh" });

  return (await response.json()) as TokenResponse;
}

/** Only applies while the rejected tokens are still the stored ones. */
async function markReauthorizationRequired(connection: ConnectionRow) {
  const { db, sqlite } = await openDatabase();
  try {
    await db.update(pinterestAccounts)
      .set({
        connectionStatus: "reauthorization_required",
        lastSyncError: PINTEREST_RECONNECT_MESSAGE,
        updatedAt: new Date().toISOString(),
      })
      .where(and(
        eq(pinterestAccounts.pinterestAccountId, connection.pinterestAccountId),
        eq(pinterestAccounts.accessTokenEncrypted, connection.accessTokenEncrypted),
      ))
      .run();
  } finally {
    await sqlite.close();
  }
}

function deriveAccountLabel(boards: PinterestBoard[]) {
  for (const board of boards) {
    const owner = typeof board.owner === "object" && board.owner ? (board.owner as Record<string, unknown>) : null;

    if (owner) {
      const username = asString(owner.username);
      const fullName = asString(owner.full_name);
      return fullName ?? username ?? null;
    }
  }

  return null;
}

function deriveConnectionStatus(connection: ConnectionRow): PinterestConnectionStatus {
  if (connection.connectionStatus === "reauthorization_required") {
    return "reauthorization_required";
  }

  if (connection.connectionStatus === "revoked") {
    return "revoked";
  }

  // An expired access token is routine while the refresh token still works.
  const expiresAt = connection.refreshTokenEncrypted
    ? connection.refreshTokenExpiresAt
    : connection.accessTokenExpiresAt;
  if (!expiresAt) {
    return "active";
  }

  const expirationMs = new Date(expiresAt).getTime();

  if (Number.isNaN(expirationMs)) {
    return "active";
  }

  if (expirationMs <= Date.now()) {
    return "expired";
  }

  if (expirationMs - Date.now() <= 15 * 60 * 1000) {
    return "expiring_soon";
  }

  return "active";
}

function shouldRefreshConnection(connection: ConnectionRow) {
  if (!connection.accessTokenExpiresAt) {
    return false;
  }

  const expirationMs = new Date(connection.accessTokenExpiresAt).getTime();

  if (Number.isNaN(expirationMs)) {
    return false;
  }

  return expirationMs - Date.now() <= 5 * 60 * 1000;
}

function expiresAtFromSeconds(seconds: number | undefined) {
  if (!seconds) {
    return null;
  }

  return new Date(Date.now() + seconds * 1000).toISOString();
}

function buildBasicAuthHeader(clientId: string, clientSecret: string) {
  const encoded = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  return `Basic ${encoded}`;
}

function asString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}
