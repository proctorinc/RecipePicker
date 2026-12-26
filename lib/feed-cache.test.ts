import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultFeedFilters } from "@/lib/feed-filters";
import type { FeedPinsPage } from "@/types/view-models";

const page: FeedPinsPage = { items: [], nextCursor: null, hasMore: false, generatedAt: 1_000 };
const feed = { householdId: "household_1", query: "pasta", filters: defaultFeedFilters };
let navigationType: string;

describe("feed cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    navigationType = "navigate";
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      performance: { getEntriesByType: () => [{ type: navigationType }] },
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

  it("restores the page and scroll position unless the server has newer data", async () => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);
    cache.cacheFeedScrollPosition(key, 640);

    expect(cache.restoreFeed(key, 1_000)).toEqual({ page, scrollY: 640 });
    expect(cache.restoreFeed(key, 1_001)).toBeNull();
  });

  it("expires entries and keeps kitchens apart", async () => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);

    expect(cache.restoreFeed(cache.getFeedCacheKey({ ...feed, householdId: "household_2" }), 0)).toBeNull();
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(cache.restoreFeed(key, 0)).toBeNull();
  });

  it.each([
    ["back_forward", { page, scrollY: 640 }],
    ["reload", null],
  ])("after a document %s returns %j", async (type, expected) => {
    const cache = await import("@/lib/feed-cache");
    const key = cache.getFeedCacheKey(feed);
    cache.cacheFeedPage(key, page);
    cache.cacheFeedScrollPosition(key, 640);
    cache.persistFeed(key);

    vi.resetModules();
    navigationType = type;
    const reloadedCache = await import("@/lib/feed-cache");
    expect(reloadedCache.restoreFeed(key, 2_000)).toEqual(expected);
  });
});
