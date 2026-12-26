import type { Browser, BrowserContext, Page, Response } from "playwright-core";

import { UserFacingError } from "@/lib/server/errors";
import { assertPublicUrl, isPublicIpAddress, safeFetch } from "@/lib/server/safe-fetch";
import type { FetchResult, FetchStrategy } from "@/src/recipe-extraction";

export type FetchFailureKind = "blocked" | "not_found" | "unreachable" | "browser_unavailable" | "not_html";

export type BrowserFetchResult = FetchResult & {
  readerText: string | null;
};

export type PageFetchOptions = {
  /** Overrides the public-address rule. Tests use it to reach a local server. */
  isAllowedAddress?: (address: string) => boolean;
};

export const RECIPE_LINK_LABELS = [
  "jump to recipe",
  "go to recipe",
  "recipe card",
  "skip to recipe",
  "see recipe",
  "print recipe",
];

const CONSENT_LABELS = ["accept", "agree", "allow", "got it", "continue"];
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const NAVIGATION_TIMEOUT_MS = 20_000;

const FAILURE_MESSAGES: Record<FetchFailureKind, string> = {
  blocked: "This site doesn't let apps read its pages. Paste the recipe text instead.",
  not_found: "We couldn't find that page. Check the address, or paste the recipe text instead.",
  unreachable: "We couldn't open that page. Try again later, or paste the recipe text instead.",
  browser_unavailable: "We couldn't load all of that page. Paste the recipe text instead.",
  not_html: "That link isn't a web page. Use a link to a recipe page, or paste the recipe text instead.",
};

export function describeFetchFailure(kind: FetchFailureKind) {
  return FAILURE_MESSAGES[kind];
}

export async function fetchRecipePageWithStrategy(
  url: string,
  fetchStrategy: FetchStrategy,
  signal?: AbortSignal,
  options: PageFetchOptions = {},
): Promise<FetchResult> {
  const fetchedAt = new Date().toISOString();
  const base = { originalUrl: url, finalUrl: null, contentType: null, fetchedAt, html: null, fetchStrategy };
  const headers = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
    "Upgrade-Insecure-Requests": "1",
    "User-Agent": DEFAULT_USER_AGENT,
  };

  for (let attempt = 0; ; attempt += 1) {
    throwIfAborted(signal);
    try {
      const response = await safeFetch(url, {
        maxBytes: MAX_HTML_BYTES,
        timeoutMs: FETCH_TIMEOUT_MS,
        headers,
        signal,
        isAllowedAddress: options.isAllowedAddress,
      });
      const page = { ...base, finalUrl: response.url, contentType: response.contentType || null };
      const html = response.contentType.includes("html") ? decodeHtml(response.body, response.charset) : null;

      if (html !== null && isBotChallengePage(html)) {
        return { ...page, fetchStatus: "fetch_failed", errorMessage: `Bot check page (HTTP ${response.status})`, failureKind: "blocked" };
      }
      if (!response.ok) {
        if (attempt === 0 && response.status >= 500) continue;
        return { ...page, fetchStatus: "fetch_failed", errorMessage: `HTTP ${response.status}`, failureKind: failureKindForStatus(response.status) };
      }
      if (html === null) return { ...page, fetchStatus: "not_html", failureKind: "not_html" };
      return { ...page, fetchStatus: "fetched", html };
    } catch (error: unknown) {
      throwIfAborted(signal);
      // Only network errors carry a cause. A refused address or an oversized
      // page would fail the same way again.
      const retryable = !(error instanceof UserFacingError) || error.cause !== undefined;
      if (attempt === 0 && retryable) continue;
      return { ...base, fetchStatus: "fetch_failed", errorMessage: errorText(error), failureKind: "unreachable" };
    }
  }
}

export async function fetchRecipePageWithBrowser(
  url: string,
  signal?: AbortSignal,
  options: PageFetchOptions & { includePreview?: boolean } = {},
): Promise<BrowserFetchResult> {
  const base = {
    originalUrl: url,
    finalUrl: null,
    contentType: null,
    fetchedAt: new Date().toISOString(),
    html: null,
    readerText: null,
    fetchStrategy: "browser_rendered_html" as const,
  };

  try {
    return await withBrowserPage(url, signal, options, async (page, response) => {
      const status = response?.status() ?? 200;
      const failed = { ...base, finalUrl: page.url() || url, fetchStatus: "fetch_failed" as const };
      if (status >= 400) {
        return { ...failed, errorMessage: `HTTP ${status}`, failureKind: failureKindForStatus(status) };
      }

      await revealRecipe(page);
      const html = await page.content();
      if (isBotChallengePage(html)) {
        return { ...failed, errorMessage: "Bot check page", failureKind: "blocked" };
      }

      return {
        ...base,
        finalUrl: page.url() || url,
        fetchStatus: "fetched",
        contentType: "text/html",
        html,
        readerText: await page.locator("body").innerText().catch(() => null),
        pagePreviewDataUrl: options.includePreview === false ? null : await takePreview(page).catch(() => null),
      };
    });
  } catch (error: unknown) {
    throwIfAborted(signal);
    return {
      ...base,
      fetchStatus: "fetch_failed",
      errorMessage: errorText(error),
      failureKind: error instanceof BrowserUnavailableError ? "browser_unavailable" : "unreachable",
    };
  }
}

export async function capturePagePreviewWithBrowser(url: string, signal?: AbortSignal, options: PageFetchOptions = {}): Promise<string | null> {
  try {
    return await withBrowserPage(url, signal, options, async (page) => {
      await revealRecipe(page);
      return takePreview(page);
    });
  } catch {
    throwIfAborted(signal);
    return null;
  }
}

class BrowserUnavailableError extends Error {}

let serverlessExecutable: Promise<string> | null = null;

async function launchBrowser(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const { default: serverlessChromium } = await import("@sparticuz/chromium");
    serverlessChromium.setGraphicsMode = false;
    // Requests can share one instance. Unpacking once stops a second request
    // from launching a half-written binary.
    serverlessExecutable ??= serverlessChromium.executablePath().catch((error: unknown) => {
      serverlessExecutable = null;
      throw error;
    });
    return chromium.launch({ headless: true, args: serverlessChromium.args, executablePath: await serverlessExecutable });
  }

  try {
    return await chromium.launch({ headless: true });
  } catch (error: unknown) {
    // No Playwright download on this machine: use the installed Chrome.
    return await chromium.launch({ headless: true, channel: "chrome" }).catch(() => { throw error; });
  }
}

async function withBrowserPage<T>(
  url: string,
  signal: AbortSignal | undefined,
  options: PageFetchOptions,
  run: (page: Page, response: Response | null) => Promise<T>,
): Promise<T> {
  throwIfAborted(signal);
  const isAllowed = options.isAllowedAddress ?? isPublicIpAddress;
  await assertPublicUrl(url, isAllowed);

  const browser = await launchBrowser().catch((error: unknown) => {
    throw new BrowserUnavailableError(errorText(error), { cause: error });
  });
  const closeOnAbort = () => void browser.close().catch(() => undefined);
  signal?.addEventListener("abort", closeOnAbort, { once: true });

  try {
    throwIfAborted(signal);
    const context = await openGuardedContext(browser, isAllowed);
    const usedPrivateAddress = watchServerAddresses(context, isAllowed);
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
    const result = await run(page, response);
    if (await usedPrivateAddress()) throw new Error("The page connected to a private address.");
    return result;
  } finally {
    signal?.removeEventListener("abort", closeOnAbort);
    await browser.close().catch(() => undefined);
  }
}

/**
 * Opens a context whose requests can only reach public hosts.
 *
 * Playwright's own `route` skips the later hops of a redirect, so a public page
 * could redirect to a private one. Chrome's Fetch domain pauses every hop, and
 * on the browser-wide session it also covers frames, workers and popups.
 */
async function openGuardedContext(browser: Browser, isAllowed: (address: string) => boolean): Promise<BrowserContext> {
  const allowedHosts = new Map<string, Promise<boolean>>();
  const isAllowedUrl = async (value: string) => {
    const url = new URL(value);
    if (url.protocol === "data:" || url.protocol === "blob:") return true;
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    let allowed = allowedHosts.get(url.hostname);
    if (!allowed) {
      allowed = assertPublicUrl(url.origin, isAllowed).then(() => true, () => false);
      allowedHosts.set(url.hostname, allowed);
    }
    return allowed;
  };

  const session = await browser.newBrowserCDPSession();
  session.on("Fetch.requestPaused", ({ requestId, request }) => {
    void isAllowedUrl(request.url)
      .catch(() => false)
      .then((allowed) => allowed
        ? session.send("Fetch.continueRequest", { requestId })
        : session.send("Fetch.failRequest", { requestId, errorReason: "AccessDenied" }))
      // The request or browser may already be gone. Unanswered requests stay paused.
      .catch(() => undefined);
  });
  await session.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });

  const context = await browser.newContext({ userAgent: DEFAULT_USER_AGENT, serviceWorkers: "block" });
  // WebSockets bypass the Fetch domain, and recipes never need them.
  await context.routeWebSocket(/.*/, (socket) => void socket.close());
  return context;
}

/** Catches a host whose DNS answer changed between our check and Chrome's own lookup. */
function watchServerAddresses(context: BrowserContext, isAllowed: (address: string) => boolean) {
  let found = false;
  const checks: Array<Promise<void>> = [];
  context.on("response", (response) => {
    checks.push(response.serverAddr().then((address) => {
      if (address?.ipAddress && !isAllowed(address.ipAddress.replace(/^\[|\]$/g, ""))) found = true;
    }, () => undefined));
  });
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(checks), new Promise((resolve) => { timer = setTimeout(resolve, 1_000); })]);
    clearTimeout(timer);
    return found;
  };
}

async function revealRecipe(page: Page) {
  await page.waitForTimeout(1500);
  await clickLikelyConsentButtons(page);
  await clickLikelyRecipeLink(page);
  await page.waitForTimeout(1000);
}

async function takePreview(page: Page) {
  const screenshot = await page.screenshot({ fullPage: false, type: "jpeg", quality: 55 });
  return `data:image/jpeg;base64,${screenshot.toString("base64")}`;
}

async function clickLikelyConsentButtons(page: Page) {
  const buttonTexts = await page.locator("button").allInnerTexts().catch(() => []);
  for (const [index, text] of buttonTexts.entries()) {
    const normalized = normalizeText(text);
    if (CONSENT_LABELS.some((label) => normalized.includes(label))) {
      await page.locator("button").nth(index).click({ timeout: 1000 }).catch(() => undefined);
    }
  }
}

async function clickLikelyRecipeLink(page: Page) {
  const linkTexts = await page.locator("a,button").allInnerTexts().catch(() => []);
  for (const [index, text] of linkTexts.entries()) {
    const normalized = normalizeText(text);
    if (RECIPE_LINK_LABELS.some((label) => normalized.includes(label))) {
      await page.locator("a,button").nth(index).click({ timeout: 1500 }).catch(() => undefined);
      return;
    }
  }
}

function failureKindForStatus(status: number): FetchFailureKind {
  if ([401, 402, 403, 429, 451].includes(status)) return "blocked";
  if (status === 404 || status === 410) return "not_found";
  return "unreachable";
}

const CHALLENGE_TITLE =
  /^(?:just a moment|attention required|access (?:to this page has been )?denied|pardon our interruption|one moment, please|please wait|(?:are you a )?robot|verif(?:y|ying) (?:that )?you are (?:a )?human|human verification|security check|bot verification|you have been blocked)/i;
const CHALLENGE_MARKER = /_cf_chl_opt|captcha-delivery\.com|px-captcha|_Incapsula_Resource/;

/** Recognises the near-empty page a site shows instead of its content when it suspects a bot. */
function isBotChallengePage(html: string) {
  const title = html.match(/<title[^>]*>([^<]*)/i)?.[1].trim() ?? "";
  if (!CHALLENGE_TITLE.test(title) && !CHALLENGE_MARKER.test(html)) return false;
  // Ordinary pages can carry the same vendors' scripts, but they also have content.
  if (/application\/ld\+json/i.test(html)) return false;
  const visibleText = html
    .replace(/<(script|style|noscript|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return visibleText.length < 1_500;
}

function decodeHtml(body: Buffer, headerCharset: string | null | undefined) {
  const charset = headerCharset ?? body.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i)?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

function normalizeText(value: string) {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Recipe extraction cancelled.", "AbortError");
}
