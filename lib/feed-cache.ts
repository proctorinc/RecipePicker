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

/**
 * Returns what the reader last saw, unless the server has sent newer data
 * since. Going back reuses the page from the earlier visit, while a new visit,
 * a reload, or a change to the kitchen's recipes produces a newer one.
 */
export function restoreFeed(key: string, serverGeneratedAt: number): RestoredFeed | null {
  if (feedCache.size === 0) return takePersistedFeed(key);

  const entry = feedCache.get(key);
  const isUsable = entry
    && Date.now() - entry.savedAt < FEED_CACHE_TTL_MS
    && entry.page.generatedAt >= serverGeneratedAt;
  return isUsable ? { page: entry.page, scrollY: scrollPositions.get(key) ?? 0 } : null;
}

/** Saves the visible feed when the document goes away, for a later browser "back". */
export function persistFeed(key: string) {
  const entry = feedCache.get(key);
  if (!entry) return;

  try {
    window.sessionStorage.setItem(
      FEED_RESTORE_STORAGE_KEY,
      JSON.stringify({ key, ...entry, scrollY: scrollPositions.get(key) ?? 0 }),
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
    if (!value || navigation?.type !== "back_forward") return null;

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
