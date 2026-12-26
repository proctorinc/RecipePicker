import { loadAppEnvironment } from "@/src/env";

loadAppEnvironment();

export const PINTEREST_PINS_PAGE_SIZE = 250;

export type PinterestBoard = {
  id: string;
  name?: string | null;
  description?: string | null;
  privacy?: string | null;
  owner?: unknown;
  created_at?: string | null;
  [key: string]: unknown;
};

export type PinterestPin = {
  id: string;
  board_id?: string | null;
  board_section_id?: string | null;
  board_section?: { id?: string | null; name?: string | null } | null;
  board_section_name?: string | null;
  board_section_title?: string | null;
  section_name?: string | null;
  title?: string | null;
  description?: string | null;
  link?: string | null;
  alt_text?: string | null;
  dominant_color?: string | null;
  note?: string | null;
  created_at?: string | null;
  media?: unknown;
  media_source?: unknown;
  parent_pin_id?: string | null;
  creator?: unknown;
  board_owner?: unknown;
  [key: string]: unknown;
};

export type CreatePinterestPinInput = {
  boardId: string;
  title: string;
  description?: string | null;
  link?: string | null;
  altText?: string | null;
  imageBase64: string;
  contentType: string;
};

export type PinterestPage<T> = {
  items?: T[];
  bookmark?: string | null;
  code?: number;
  message?: string;
};

const PINTEREST_REQUEST_TIMEOUT_MS = 15_000;
const PINTEREST_UPLOAD_TIMEOUT_MS = 45_000;
const DEFAULT_RATE_LIMIT_DELAY_MS = 60_000;

/** `status` is null when Pinterest could not be reached at all. */
export class PinterestApiError extends Error {
  readonly status: number | null;
  readonly retryAfterMs: number | null;

  constructor(message: string, options: { status: number | null; retryAfterMs?: number | null; cause?: unknown }) {
    super(message, { cause: options.cause });
    this.name = "PinterestApiError";
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

export function parseRetryAfterMs(value: string | null, now = Date.now()) {
  if (!value?.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = new Date(value).getTime();
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export async function pinterestFetch(
  url: string | URL,
  init: RequestInit,
  options: { action: string; timeoutMs?: number },
): Promise<Response> {
  let response: Response;
  let errorBody = "";
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(options.timeoutMs ?? PINTEREST_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) errorBody = await response.text();
  } catch (error) {
    throw new PinterestApiError(`${options.action} failed: Pinterest did not respond.`, { status: null, cause: error });
  }

  if (!response.ok) {
    throw new PinterestApiError(
      `${options.action} failed (${response.status} ${response.statusText}): ${errorBody.slice(0, 500)}`,
      {
        status: response.status,
        retryAfterMs: response.status === 429
          ? parseRetryAfterMs(response.headers.get("retry-after")) ?? DEFAULT_RATE_LIMIT_DELAY_MS
          : null,
      },
    );
  }

  return response;
}

async function readJson<T>(response: Response, action: string): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new PinterestApiError(`${action} failed: Pinterest sent an unreadable response.`, { status: null, cause: error });
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function getApiBaseUrl(): string {
  return process.env.PINTEREST_API_BASE_URL?.trim() || "https://api.pinterest.com/v5";
}

export async function fetchPinterestPage<T>(pathname: string, accessToken: string, bookmark?: string): Promise<PinterestPage<T>> {
  const url = new URL(`${getApiBaseUrl().replace(/\/$/, "")}${pathname}`);
  url.searchParams.set("page_size", String(PINTEREST_PINS_PAGE_SIZE));

  if (bookmark) {
    url.searchParams.set("bookmark", bookmark);
  }

  const action = "Pinterest API request";
  const response = await pinterestFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  }, { action });
  const page = await readJson<PinterestPage<T>>(response, action);

  // An incomplete page must never look like an empty board.
  if (!Array.isArray(page?.items)) {
    throw new PinterestApiError(`${action} failed: Pinterest sent a page without items.`, { status: null });
  }
  if (page.bookmark && page.bookmark === bookmark) {
    throw new PinterestApiError(`${action} failed: Pinterest repeated the same page.`, { status: null });
  }

  return page;
}

export async function fetchAllBoards(accessToken: string): Promise<PinterestBoard[]> {
  const boards: PinterestBoard[] = [];
  let bookmark: string | null | undefined = undefined;

  do {
    const page: PinterestPage<PinterestBoard> = await fetchPinterestPage<PinterestBoard>(
      "/boards",
      accessToken,
      bookmark ?? undefined,
    );
    boards.push(...(page.items ?? []));
    bookmark = page.bookmark ?? null;
  } while (bookmark);

  return boards;
}

export async function fetchAllPins(boardId: string, accessToken: string): Promise<PinterestPin[]> {
  const pins: PinterestPin[] = [];
  let bookmark: string | null | undefined = undefined;

  do {
    const page: PinterestPage<PinterestPin> = await fetchPinterestPage<PinterestPin>(
      `/boards/${encodeURIComponent(boardId)}/pins`,
      accessToken,
      bookmark ?? undefined,
    );
    pins.push(...(page.items ?? []));
    bookmark = page.bookmark ?? null;
  } while (bookmark);

  return pins;
}

/** Fetch one bounded Pinterest page. Durable workers persist `bookmark` after it succeeds. */
export async function fetchPinterestPinsPage(boardId: string, accessToken: string, bookmark?: string | null) {
  return fetchPinterestPage<PinterestPin>(
    `/boards/${encodeURIComponent(boardId)}/pins`,
    accessToken,
    bookmark ?? undefined,
  );
}

export async function createPinterestPin(
  input: CreatePinterestPinInput,
  accessToken: string,
): Promise<PinterestPin> {
  const action = "Pinterest publishing";
  const response = await pinterestFetch(`${getApiBaseUrl().replace(/\/$/, "")}/pins`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      board_id: input.boardId,
      title: input.title,
      description: input.description || undefined,
      link: input.link || undefined,
      alt_text: input.altText || input.title,
      media_source: {
        source_type: "image_base64",
        content_type: input.contentType,
        data: input.imageBase64,
      },
    }),
  }, { action, timeoutMs: PINTEREST_UPLOAD_TIMEOUT_MS });

  return readJson<PinterestPin>(response, action);
}
