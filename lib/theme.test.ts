import { describe, expect, it } from "vitest";

import { readThemePreference, resolveTheme } from "@/lib/theme";

describe("theme preference", () => {
  it("falls back to the system setting for missing or unknown values", () => {
    expect(readThemePreference(null)).toBe("system");
    expect(readThemePreference("sepia")).toBe("system");
    expect(readThemePreference("dark")).toBe("dark");
  });

  it("only follows the system when asked to", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});
