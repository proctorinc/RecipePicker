export type ComboboxKeyResult =
  | { type: "move"; index: number }
  | { type: "select"; index: number }
  | { type: "close" };

/** What a key does in a combobox, or null when the browser should handle it. */
export function getComboboxKeyResult(key: string, { activeIndex, optionCount, isOpen }: {
  /** -1 when no option is highlighted. */
  activeIndex: number;
  optionCount: number;
  isOpen: boolean;
}): ComboboxKeyResult | null {
  if (key === "Escape") return isOpen ? { type: "close" } : null;
  if (optionCount === 0) return null;
  if (key === "ArrowDown") {
    return { type: "move", index: isOpen && activeIndex >= 0 ? (activeIndex + 1) % optionCount : 0 };
  }
  if (key === "ArrowUp") {
    return { type: "move", index: isOpen && activeIndex > 0 ? activeIndex - 1 : optionCount - 1 };
  }
  // Without a highlighted option, Enter submits the form with what was typed.
  if (key === "Enter" && isOpen && activeIndex >= 0) return { type: "select", index: activeIndex };
  return null;
}
