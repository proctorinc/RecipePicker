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

/** Updates the cards already on screen without moving, adding, or removing any. */
export function refreshFeedCards(current: FeedPinsPage, fresh: FeedPinsPage): FeedPinsPage {
  const freshById = new Map(fresh.items.map((item) => [item.recipeId, item]));
  return { ...current, items: current.items.map((item) => freshById.get(item.recipeId) ?? item) };
}
