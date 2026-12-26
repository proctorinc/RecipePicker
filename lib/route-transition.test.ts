import { expect, it } from "vitest";

import { isRepeatNavigation } from "@/lib/route-transition";

it("blocks only quick repeat clicks on the same link", () => {
  const pending = { href: "/tags", startedAt: 1_000 };

  expect(isRepeatNavigation(null, "/tags", 1_100)).toBe(false);
  expect(isRepeatNavigation(pending, "/tags", 2_499)).toBe(true);
  expect(isRepeatNavigation(pending, "/tags", 2_500)).toBe(false);
  expect(isRepeatNavigation(pending, "/history", 1_100)).toBe(false);
});
