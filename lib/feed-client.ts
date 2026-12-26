import { appendFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import type { FeedPinCard, FeedPinsPage } from "@/types/view-models";

/** One request, about a screenful each way of where the reader was. */
export const MAX_REFRESHED_FEED_CARDS = 48;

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

export async function fetchFeedCards(recipeIds: string[], signal: AbortSignal): Promise<FeedPinCard[]> {
  const params = new URLSearchParams({ recipeIds: recipeIds.join(",") });
  const response = await fetch(`/api/feed?${params.toString()}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Feed card request failed with status ${response.status}`);
  return ((await response.json()) as { items: FeedPinCard[] }).items;
}

/**
 * The cards nearest to where the reader was, given as a fraction of the feed,
 * without those the server just sent. The recipe they opened is among them.
 */
export function selectCardsToRefresh(items: FeedPinCard[], freshIds: ReadonlySet<string>, position: number) {
  const center = Math.round(Math.min(Math.max(position, 0), 1) * items.length);
  const start = Math.max(0, Math.min(center - MAX_REFRESHED_FEED_CARDS / 2, items.length - MAX_REFRESHED_FEED_CARDS));
  return items
    .slice(start, start + MAX_REFRESHED_FEED_CARDS)
    .map((item) => item.recipeId)
    .filter((recipeId) => !freshIds.has(recipeId));
}

/** Updates the requested cards in place and drops those that no longer exist. */
export function replaceFeedCards(page: FeedPinsPage, requestedIds: string[], cards: FeedPinCard[]): FeedPinsPage {
  const requested = new Set(requestedIds);
  const cardById = new Map(cards.map((card) => [card.recipeId, card]));
  let hasChanges = false;
  const items = page.items.flatMap((item) => {
    if (!requested.has(item.recipeId)) return [item];
    const card = cardById.get(item.recipeId);
    // Cards fetched by id do not know which search found them.
    const next = card && { ...card, searchMatches: item.searchMatches };
    if (next && JSON.stringify(next) === JSON.stringify(item)) return [item];
    hasChanges = true;
    return next ? [next] : [];
  });
  return hasChanges ? { ...page, items } : page;
}
