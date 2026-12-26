import type { FeedPinsPage } from "@/types/view-models";
import { appendFeedFilters, type FeedFilters } from "@/lib/feed-filters";

type FeedCacheEntry = { page: FeedPinsPage; savedAt: number };
type RestoredFeed = { page: FeedPinsPage; scrollY: number };

const FEED_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_FEEDS = 10;
const FEED_RESTORE_STORAGE_KEY = "food-picker:feed-restore:v2";

const feedCache = new Map<string, FeedCacheEntry>();
const scrollPositions = new Map<string, number>();

export function getFeedCacheKey({ householdId, query, tagId, filters }: {
  householdId: string;
  query: string;
  tagId?: string;
  filters: FeedFilters;
}) {
  const params = new URLSearchParams();
  appendFeedFilters(params, filters);
  return `${householdId}:${tagId ?? "home"}:${query.trim()}:${params.toString()}`;
}

export function cacheFeedPage(key: string, page: FeedPinsPage) {
  feedCache.delete(key);
  feedCache.set(key, { page, savedAt: Date.now() });
  for (const oldKey of feedCache.keys()) {
    if (feedCache.size <= MAX_CACHED_FEEDS) break;
    feedCache.delete(oldKey);
    scrollPositions.delete(oldKey);
  }
}

export function cacheFeedScrollPosition(key: string, scrollY: number) {
  scrollPositions.set(key, scrollY);
}

/** Starts the expiry when the reader leaves, not when the feed last changed. */
export function markFeedLeft(key: string) {
  const entry = feedCache.get(key);
  if (entry) entry.savedAt = Date.now();
}

let poppedHref: string | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    poppedHref = window.location.href;
  });
}

/** Whether Back or Forward led to the current address. Each one counts once. */
export function takeHistoryVisit() {
  const isHistoryVisit = poppedHref === window.location.href;
  poppedHref = null;
  return isHistoryVisit;
}

/** Returns what the reader last saw when they come back to it, and nothing for a new visit. */
export function restoreFeed(key: string, isHistoryVisit: boolean): RestoredFeed | null {
  if (feedCache.size === 0) return takePersistedFeed(key);

  const entry = feedCache.get(key);
  if (!isHistoryVisit || !entry || Date.now() - entry.savedAt >= FEED_CACHE_TTL_MS) return null;
  return { page: entry.page, scrollY: scrollPositions.get(key) ?? 0 };
}

/** Saves the visible feed when the document goes away, for a later browser "back". */
export function persistFeed(key: string) {
  const entry = feedCache.get(key);
  if (!entry) return;

  try {
    window.sessionStorage.setItem(
      FEED_RESTORE_STORAGE_KEY,
      JSON.stringify({ key, page: entry.page, savedAt: Date.now(), scrollY: scrollPositions.get(key) ?? 0 }),
    );
  } catch {
    // Storage can be unavailable or full. The feed then simply starts at the top.
  }
}

function takePersistedFeed(key: string): RestoredFeed | null {
  try {
    const value = window.sessionStorage.getItem(FEED_RESTORE_STORAGE_KEY);
    window.sessionStorage.removeItem(FEED_RESTORE_STORAGE_KEY);
    const [navigation] = window.performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (!value || navigation?.type !== "back_forward" || navigation.name !== window.location.href) return null;

    const saved = JSON.parse(value) as Partial<FeedCacheEntry & RestoredFeed & { key: string }>;
    if (
      saved.key !== key
      || typeof saved.savedAt !== "number"
      || Date.now() - saved.savedAt >= FEED_CACHE_TTL_MS
      || !saved.page
      || !Array.isArray(saved.page.items)
    ) {
      return null;
    }
    return { page: saved.page, scrollY: saved.scrollY ?? 0 };
  } catch {
    return null;
  }
}
