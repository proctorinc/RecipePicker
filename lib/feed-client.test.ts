import { describe, expect, it } from "vitest";

import { appendFeedPage, refreshFeedCards } from "@/lib/feed-client";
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
