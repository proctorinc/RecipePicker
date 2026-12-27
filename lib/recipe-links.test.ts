import { describe, expect, it } from "vitest";

import { splitRecipeLinks } from "@/lib/recipe-links";

describe("splitRecipeLinks", () => {
  it("splits on new lines, spaces and commas", () => {
    expect(splitRecipeLinks("https://a.com/1\nhttps://b.com/2 https://c.com/3,https://d.com/4, www.e.com/5")).toEqual([
      "https://a.com/1", "https://b.com/2", "https://c.com/3", "https://d.com/4", "https://www.e.com/5",
    ]);
  });

  it("finds links inside other text and drops trailing punctuation", () => {
    expect(splitRecipeLinks("Try this:https://a.com/soup. Or (https://b.com/stew)! Is https://c.com/pie?")).toEqual([
      "https://a.com/soup", "https://b.com/stew", "https://c.com/pie",
    ]);
    expect(splitRecipeLinks('[Soup](https://a.com/soup), <https://b.com/stew>, "https://c.com/pie"')).toEqual([
      "https://a.com/soup", "https://b.com/stew", "https://c.com/pie",
    ]);
  });

  it("keeps punctuation that belongs to the link", () => {
    const links = ["https://a.com/Pie_(food)", "https://a.com/x,y?q=1&u=https://b.com/z", "https://web.archive.org/web/2020/https://b.com/"];
    expect(splitRecipeLinks(links.join("\n"))).toEqual(links);
  });

  it("adds a scheme when it is missing", () => {
    expect(splitRecipeLinks("www.example.com, example.com/soup (example.co.uk/stew)")).toEqual([
      "https://www.example.com", "https://example.com/soup", "https://example.co.uk/stew",
    ]);
  });

  it("removes repeats, ignoring tracking and fragments", () => {
    expect(splitRecipeLinks("https://a.com/soup https://a.com/soup/?utm_source=x a.com/soup#recipe")).toEqual(["https://a.com/soup"]);
  });

  it("ignores text that is not a link", () => {
    expect(splitRecipeLinks("Stir well.Then add 1.5/2 cups, or ask me@example.com. https:// www.")).toEqual([]);
    expect(splitRecipeLinks("")).toEqual([]);
  });
});
