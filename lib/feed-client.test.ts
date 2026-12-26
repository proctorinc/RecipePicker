import { describe, expect, it } from "vitest";

import {
  appendFeedPage,
  MAX_REFRESHED_FEED_CARDS,
  refreshFeedCards,
  replaceFeedCards,
  selectCardsToRefresh,
} from "@/lib/feed-client";
import type { FeedPinCard, FeedPinsPage } from "@/types/view-models";

function page(cards: Record<string, string>, options: Partial<FeedPinsPage> = {}): FeedPinsPage {
  const items = Object.entries(cards).map(([recipeId, title]) => ({ recipeId, title }) as FeedPinCard);
  return { items, nextCursor: null, hasMore: false, generatedAt: 1, ...options };
}
const titles = (value: FeedPinsPage) => value.items.map((item) => item.title);

describe("refreshFeedCards", () => {
  it("updates cards in place and keeps the reader's paging", () => {
    const current = page({ a: "A", b: "B", c: "C" }, { hasMore: true, nextCursor: "mine" });
    const fresh = page({ d: "D", c: "C2" }, { hasMore: true, nextCursor: "theirs", generatedAt: 2 });

    const refreshed = refreshFeedCards(current, fresh);

    expect(titles(refreshed)).toEqual(["A", "B", "C2"]);
    expect(refreshed).toMatchObject({ hasMore: true, nextCursor: "mine", generatedAt: 2 });
  });

  it("drops missing cards only when the server sent the whole feed", () => {
    const current = page({ a: "A", b: "B" }, { hasMore: true, nextCursor: "mine" });

    expect(titles(refreshFeedCards(current, page({ b: "B" }, { generatedAt: 2 })))).toEqual(["B"]);
    expect(titles(refreshFeedCards(current, page({ b: "B" }, { generatedAt: 2, hasMore: true })))).toEqual(["A", "B"]);
  });

  it("adds new recipes after the last card once the reader has them all", () => {
    const fresh = page({ new: "New", a: "A" }, { hasMore: true, nextCursor: "theirs", generatedAt: 2 });

    const refreshed = refreshFeedCards(page({ a: "A" }), fresh);

    expect(titles(refreshed)).toEqual(["A", "New"]);
    expect(refreshed).toMatchObject({ hasMore: true, nextCursor: "theirs" });
  });

  it("ignores server data older than the cards", () => {
    const current = page({ a: "A2" }, { generatedAt: 3 });
    expect(refreshFeedCards(current, page({ a: "A" }, { generatedAt: 2 }))).toBe(current);
  });
});

it("appends only unseen cards", () => {
  expect(titles(appendFeedPage(page({ a: "A" }), page({ a: "A", b: "B" })))).toEqual(["A", "B"]);
});

describe("selectCardsToRefresh", () => {
  const cards = Array.from({ length: 200 }, (_, index) => ({ recipeId: `r${index}` }) as FeedPinCard);

  it("asks for a bounded window around the reader", () => {
    const middle = selectCardsToRefresh(cards, new Set(), 0.5);
    expect(middle).toHaveLength(MAX_REFRESHED_FEED_CARDS);
    expect(middle).toContain("r100");
    expect(selectCardsToRefresh(cards, new Set(), 0)[0]).toBe("r0");
    expect(selectCardsToRefresh(cards, new Set(), 1).at(-1)).toBe("r199");
  });

  it("skips cards the server just sent", () => {
    expect(selectCardsToRefresh(cards.slice(0, 3), new Set(["r1"]), 0)).toEqual(["r0", "r2"]);
    expect(selectCardsToRefresh([], new Set(), Number.NaN)).toEqual([]);
  });
});

describe("replaceFeedCards", () => {
  const current = {
    ...page({ a: "A", b: "B", c: "C" }, { hasMore: true, nextCursor: "mine" }),
  };
  current.items = current.items.map((item) => ({ ...item, searchMatches: [{ tier: 1, field: "title", matchedText: "x", relatedText: null }] }));

  it("updates requested cards in place, keeps their search matches, and drops missing ones", () => {
    const refreshed = replaceFeedCards(current, ["b", "c"], [{ recipeId: "b", title: "B2", searchMatches: [] } as unknown as FeedPinCard]);
    expect(titles(refreshed)).toEqual(["A", "B2"]);
    expect(refreshed.items[1].searchMatches).toHaveLength(1);
    expect(refreshed).toMatchObject({ hasMore: true, nextCursor: "mine" });
  });

  it("returns the same page when nothing changed", () => {
    expect(replaceFeedCards(current, ["a"], [{ recipeId: "a", title: "A", searchMatches: [] } as unknown as FeedPinCard])).toBe(current);
  });
});
