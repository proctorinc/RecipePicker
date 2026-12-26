import { describe, expect, it } from "vitest";

import { readFeedFilters } from "@/lib/feed-filters";

describe("readFeedFilters", () => {
  it.each([["0", 0], ["0.5", 0.5], ["4.5", 4.5], ["5", 5], ["5.5", null], ["0.7", null]])(
    "reads a minimum rating of %s as %s",
    (minRating, expected) => {
      expect(readFeedFilters({ minRating }).minRating).toBe(expected);
    },
  );
});
