import { appendFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import type { FeedPinsPage } from "@/types/view-models";

export async function fetchFeedPage({ query, filters, tagId, cursor, signal }: {
  query: string;
  filters: FeedFilters;
  tagId?: string;
  cursor?: string | null;
  signal: AbortSignal;
}): Promise<FeedPinsPage> {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (tagId) params.set("tagId", tagId);
  if (cursor) params.set("cursor", cursor);
  appendFeedFilters(params, filters);

  const response = await fetch(`/api/feed?${params.toString()}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Feed request failed with status ${response.status}`);
  return (await response.json()) as FeedPinsPage;
}

/** Keeps the age of the oldest cards, so newer server data still replaces them. */
export function appendFeedPage(current: FeedPinsPage, next: FeedPinsPage): FeedPinsPage {
  const knownIds = new Set(current.items.map((item) => item.recipeId));
  return {
    ...next,
    generatedAt: current.generatedAt,
    items: [...current.items, ...next.items.filter((item) => !knownIds.has(item.recipeId))],
  };
}

/**
 * Brings the cards on screen up to date without moving them. Missing cards are
 * dropped only if the server sent the whole feed. New recipes go last, and only
 * once the reader has reached the end; otherwise paging or a new visit shows them.
 */
export function refreshFeedCards(current: FeedPinsPage, fresh: FeedPinsPage): FeedPinsPage {
  if (fresh.generatedAt < current.generatedAt) return current;

  const freshById = new Map(fresh.items.map((item) => [item.recipeId, item]));
  const items = current.items
    .filter((item) => fresh.hasMore || freshById.has(item.recipeId))
    .map((item) => freshById.get(item.recipeId) ?? item);
  const refreshed = { ...current, items, generatedAt: fresh.generatedAt };
  return current.hasMore ? refreshed : { ...appendFeedPage(refreshed, fresh), generatedAt: fresh.generatedAt };
}
