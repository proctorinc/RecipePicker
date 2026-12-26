import { describe, expect, it } from "vitest";

import { getComboboxKeyResult } from "@/lib/combobox";

const open = { activeIndex: -1, optionCount: 3, isOpen: true };

describe("getComboboxKeyResult", () => {
  it("moves through the options and wraps around", () => {
    expect(getComboboxKeyResult("ArrowDown", open)).toEqual({ type: "move", index: 0 });
    expect(getComboboxKeyResult("ArrowDown", { ...open, activeIndex: 2 })).toEqual({ type: "move", index: 0 });
    expect(getComboboxKeyResult("ArrowUp", open)).toEqual({ type: "move", index: 2 });
    expect(getComboboxKeyResult("ArrowUp", { ...open, activeIndex: 2 })).toEqual({ type: "move", index: 1 });
    expect(getComboboxKeyResult("ArrowDown", { ...open, isOpen: false })).toEqual({ type: "move", index: 0 });
  });

  it("selects only a highlighted option, so Enter can still submit typed text", () => {
    expect(getComboboxKeyResult("Enter", { ...open, activeIndex: 1 })).toEqual({ type: "select", index: 1 });
    expect(getComboboxKeyResult("Enter", open)).toBeNull();
    expect(getComboboxKeyResult("Enter", { ...open, activeIndex: 1, isOpen: false })).toBeNull();
  });

  it("closes on Escape only when something is open", () => {
    expect(getComboboxKeyResult("Escape", open)).toEqual({ type: "close" });
    expect(getComboboxKeyResult("Escape", { ...open, isOpen: false })).toBeNull();
  });

  it("leaves arrows and typing alone without options", () => {
    expect(getComboboxKeyResult("ArrowDown", { ...open, optionCount: 0 })).toBeNull();
    expect(getComboboxKeyResult("a", open)).toBeNull();
  });
});
