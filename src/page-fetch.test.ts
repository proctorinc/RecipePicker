import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  launch: vi.fn(),
  executablePath: vi.fn(),
}));

vi.mock("playwright-core", () => ({ chromium: { launch: mocks.launch } }));
vi.mock("@sparticuz/chromium", () => ({ default: { args: ["--serverless-flag"], executablePath: mocks.executablePath } }));

import { isPublicIpAddress } from "@/lib/server/safe-fetch";
import { capturePagePreviewWithBrowser, fetchRecipePageWithBrowser, fetchRecipePageWithStrategy } from "@/src/page-fetch";

const isAllowedAddress = (address: string) => address === "127.0.0.1" || isPublicIpAddress(address);
const RECIPE_HTML = "<html><head><title>Soup</title></head><body><h1>Soup</h1></body></html>";
const CHALLENGE_HTML = "<html><head><title>Just a moment...</title></head><body><noscript>Enable JavaScript</noscript></body></html>";

let server: http.Server;
let base: string;
const hits = new Map<string, number>();

beforeAll(async () => {
  server = http.createServer((request, response) => {
    const path = request.url ?? "/";
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const status = path.match(/^\/status\/(\d+)/);
    if (status) return response.writeHead(Number(status[1]), { "content-type": "text/html" }).end("no");
    if (path === "/private") return response.writeHead(302, { location: "http://10.0.0.1/admin" }).end();
    if (path === "/challenge") return response.writeHead(200, { "content-type": "text/html" }).end(CHALLENGE_HTML);
    if (path === "/challenge-503") return response.writeHead(503, { "content-type": "text/html" }).end(CHALLENGE_HTML);
    if (path === "/vendor-script") {
      return response.writeHead(200, { "content-type": "text/html" })
        .end(`<script src="https://geo.captcha-delivery.com/x.js"></script><p>${"Real article text. ".repeat(200)}</p>`);
    }
    if (path === "/pdf") return response.writeHead(200, { "content-type": "application/pdf" }).end("%PDF");
    if (path === "/latin1") return response.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" }).end(Buffer.from("cr\xe8me", "latin1"));
    if (path === "/meta") return response.writeHead(200, { "content-type": "text/html" }).end(Buffer.from('<meta charset="windows-1252">cr\xe8me', "latin1"));
    if (path === "/gzip") return response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(RECIPE_HTML));
    if (path === "/bomb") return response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(6 * 1024 * 1024)));
    if (path === "/hang") return;
    if (path === "/flaky" && hits.get(path) === 1) return response.writeHead(502, { "content-type": "text/html" }).end();
    return response.writeHead(200, { "content-type": "text/html" }).end(RECIPE_HTML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  hits.clear();
  mocks.executablePath.mockResolvedValue("/tmp/chromium");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", "");
});

afterEach(() => vi.unstubAllEnvs());

const direct = (path: string, signal?: AbortSignal) =>
  fetchRecipePageWithStrategy(`${base}${path}`, "direct_http_html", signal, { isAllowedAddress });

describe("direct fetch", () => {
  it.each([
    [401, "blocked"], [402, "blocked"], [403, "blocked"], [429, "blocked"], [451, "blocked"],
    [404, "not_found"], [410, "not_found"], [500, "unreachable"],
  ])("maps HTTP %i to %s", async (status, failureKind) => {
    expect(await direct(`/status/${status}`)).toMatchObject({ fetchStatus: "fetch_failed", failureKind, html: null });
  });

  it("treats bot checks as blocked, without retrying them", async () => {
    expect(await direct("/challenge")).toMatchObject({ fetchStatus: "fetch_failed", failureKind: "blocked" });
    expect(await direct("/challenge-503")).toMatchObject({ failureKind: "blocked" });
    expect(hits.get("/challenge-503")).toBe(1);
    expect(await direct("/vendor-script")).toMatchObject({ fetchStatus: "fetched" });
  });

  it("reports content that is not HTML", async () => {
    expect(await direct("/pdf")).toMatchObject({ fetchStatus: "not_html", failureKind: "not_html" });
  });

  it("retries a server error once", async () => {
    expect(await direct("/flaky")).toMatchObject({ fetchStatus: "fetched", html: RECIPE_HTML });
    expect(hits.get("/flaky")).toBe(2);
  });

  it("refuses private addresses, including after a redirect", async () => {
    expect(await fetchRecipePageWithStrategy(`${base}/ok`, "direct_http_html")).toMatchObject({ failureKind: "unreachable" });
    expect(hits.size).toBe(0);
    expect(await direct("/private")).toMatchObject({ failureKind: "unreachable", errorMessage: expect.stringContaining("can't be used") });
    expect(hits.get("/private")).toBe(1);
  });

  it("decodes charsets and compression, and caps the expanded size", async () => {
    expect((await direct("/latin1")).html).toBe("crème");
    expect((await direct("/meta")).html).toContain("crème");
    expect((await direct("/gzip")).html).toBe(RECIPE_HTML);
    expect(await direct("/bomb")).toMatchObject({ failureKind: "unreachable", errorMessage: expect.stringContaining("too large") });
  });

  it("throws when the caller aborts", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    await expect(direct("/hang", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});

type PausedListener = (event: { requestId: string; request: { url: string } }) => void;

function fakeBrowser(options: { status?: number; html?: string; serverAddress?: string } = {}) {
  let onPaused: PausedListener = () => undefined;
  let onResponse: (response: unknown) => void = () => undefined;
  const send = vi.fn().mockResolvedValue({});
  const page = {
    goto: vi.fn(async () => {
      onResponse({ serverAddr: async () => ({ ipAddress: options.serverAddress ?? "127.0.0.1", port: 80 }) });
      return { status: () => options.status ?? 200 };
    }),
    url: () => `${base}/ok`,
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    content: vi.fn(async () => options.html ?? RECIPE_HTML),
    screenshot: vi.fn().mockResolvedValue(Buffer.from("preview")),
    locator: () => ({ allInnerTexts: async () => [], innerText: async () => "Soup", nth: () => ({ click: vi.fn() }) }),
  };
  const browser = {
    newBrowserCDPSession: async () => ({ on: (_: string, listener: PausedListener) => { onPaused = listener; }, send }),
    newContext: async () => ({
      routeWebSocket: vi.fn(),
      on: (_: string, listener: typeof onResponse) => { onResponse = listener; },
      newPage: async () => page,
    }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  mocks.launch.mockResolvedValue(browser);
  return { browser, page, send, pause: (url: string) => onPaused({ requestId: url, request: { url } }) };
}

const withBrowser = (options = {}) => fetchRecipePageWithBrowser(`${base}/ok`, undefined, { isAllowedAddress, ...options });

describe("browser fetch", () => {
  it("uses the local browser off serverless", async () => {
    const { browser } = fakeBrowser();
    expect(await withBrowser()).toMatchObject({ fetchStatus: "fetched", readerText: "Soup", pagePreviewDataUrl: expect.stringContaining("base64") });
    expect(mocks.launch).toHaveBeenCalledWith({ headless: true });
    expect(browser.close).toHaveBeenCalled();
  });

  it("falls back to installed Chrome when Playwright's browser is missing", async () => {
    mocks.launch.mockRejectedValue(new Error("missing"));
    expect(await withBrowser()).toMatchObject({ failureKind: "browser_unavailable", errorMessage: "missing" });
    expect(mocks.launch).toHaveBeenLastCalledWith({ headless: true, channel: "chrome" });
  });

  it.each(["VERCEL", "AWS_LAMBDA_FUNCTION_NAME"])("uses the bundled browser when %s is set, and recovers from a failed unpack", async (name) => {
    vi.stubEnv(name, "1");
    fakeBrowser();
    if (name === "VERCEL") {
      mocks.executablePath.mockRejectedValueOnce(new Error("no space"));
      expect(await withBrowser()).toMatchObject({ failureKind: "browser_unavailable" });
    }
    expect(await withBrowser()).toMatchObject({ fetchStatus: "fetched" });
    expect(mocks.launch).toHaveBeenCalledWith({ headless: true, args: ["--serverless-flag"], executablePath: "/tmp/chromium" });
  });

  it("does not open a browser for a private address", async () => {
    expect(await fetchRecipePageWithBrowser(`${base}/ok`)).toMatchObject({ failureKind: "unreachable" });
    expect(await capturePagePreviewWithBrowser("http://169.254.169.254/")).toBeNull();
    expect(mocks.launch).not.toHaveBeenCalled();
  });

  it("aborts every paused request that is not to a public host", async () => {
    const { send, pause } = fakeBrowser();
    await withBrowser();
    expect(send).toHaveBeenCalledWith("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    const denied = ["http://10.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd"];
    const allowed = [`${base}/image.png`, "https://8.8.8.8/", "data:text/plain,hi"];
    [...denied, ...allowed].forEach(pause);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1 + denied.length + allowed.length));
    for (const requestId of denied) expect(send).toHaveBeenCalledWith("Fetch.failRequest", { requestId, errorReason: "AccessDenied" });
    for (const requestId of allowed) expect(send).toHaveBeenCalledWith("Fetch.continueRequest", { requestId });
  });

  it("discards the page if Chrome connected to a private address", async () => {
    fakeBrowser({ serverAddress: "10.0.0.1" });
    expect(await withBrowser()).toMatchObject({ failureKind: "unreachable", html: null });
  });

  it("recognises blocked and missing pages", async () => {
    fakeBrowser({ status: 403 });
    expect(await withBrowser()).toMatchObject({ failureKind: "blocked" });
    fakeBrowser({ status: 404 });
    expect(await withBrowser()).toMatchObject({ failureKind: "not_found" });
    fakeBrowser({ html: CHALLENGE_HTML });
    expect(await withBrowser()).toMatchObject({ failureKind: "blocked" });
  });

  it("skips the screenshot when no preview is wanted", async () => {
    const { page } = fakeBrowser();
    expect(await withBrowser({ includePreview: false })).toMatchObject({ fetchStatus: "fetched", pagePreviewDataUrl: null });
    expect(page.screenshot).not.toHaveBeenCalled();
  });
});
