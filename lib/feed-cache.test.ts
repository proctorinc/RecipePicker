import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultFeedFilters } from "@/lib/feed-filters";
import type { FeedPinsPage } from "@/types/view-models";

const MINUTE = 60_000;
const page: FeedPinsPage = { items: [], nextCursor: null, hasMore: false, generatedAt: 1_000 };
const feed = { householdId: "household_1", query: "pasta", filters: defaultFeedFilters };
let location: { href: string };
let documentVisit: { type: string; name: string };
let goBackTo: (href: string) => void;

describe("feed cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    location = { href: "https://app.test/?q=pasta" };
    documentVisit = { type: "navigate", name: location.href };
    const values = new Map<string, string>();
    const popListeners: Array<() => void> = [];
    goBackTo = (href) => {
      location.href = href;
      popListeners.forEach((listener) => listener());
    };
    vi.stubGlobal("window", {
      location,
      addEventListener: (_type: string, listener: () => void) => popListeners.push(listener),
      performance: { getEntriesByType: () => [documentVisit] },
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("recognizes one visit per Back or Forward, at the address it went to", async () => {
    const cache = await import("@/lib/feed-cache");
    expect(cache.takeHistoryVisit()).toBe(false);

    goBackTo("https://app.test/?q=pasta");
    expect(cache.takeHistoryVisit()).toBe(true);
    expect(cache.takeHistoryVisit()).toBe(false);

    goBackTo("https://app.test/recipe/1");
    location.href = "https://app.test/";
    expect(cache.takeHistoryVisit()).toBe(false);
  });

  it("restores the page and scroll position on Back but starts fresh on a new visit", async () => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);
    cache.cacheFeedScrollPosition(key, 640);

    expect(cache.restoreFeed(key, true)).toEqual({ page, scrollY: 640 });
    expect(cache.restoreFeed(key, false)).toBeNull();
    expect(cache.restoreFeed(cache.getFeedCacheKey({ ...feed, householdId: "household_2" }), true)).toBeNull();
  });

  it("expires five minutes after the reader leaves, however long they stayed", async () => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);
    vi.advanceTimersByTime(30 * MINUTE);
    cache.markFeedLeft(key);

    vi.advanceTimersByTime(4 * MINUTE);
    expect(cache.restoreFeed(key, true)).not.toBeNull();
    vi.advanceTimersByTime(MINUTE);
    expect(cache.restoreFeed(key, true)).toBeNull();
  });

  it.each([
    ["Back", "back_forward", "https://app.test/?q=pasta", { page, scrollY: 640 }],
    ["a reload", "reload", "https://app.test/?q=pasta", null],
    ["Back to another page, then a link", "back_forward", "https://app.test/recipe/1", null],
  ])("handles a new document opened by %s", async (_name, type, name, expected) => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);
    cache.cacheFeedScrollPosition(key, 640);
    vi.advanceTimersByTime(30 * MINUTE);
    cache.persistFeed(key);

    vi.resetModules();
    documentVisit = { type, name };
    const reloadedCache = await import("@/lib/feed-cache");
    expect(reloadedCache.restoreFeed(key, false)).toEqual(expected);
  });
});
