"use client";

import { useEffect, useId, useState, type KeyboardEvent, type MouseEvent } from "react";

import { getComboboxKeyResult } from "@/lib/combobox";

/**
 * Keyboard and screen reader behaviour for a text input with a list of options.
 * Focus stays in the input. Spread the returned props onto the input, the list
 * and each option.
 */
export function useCombobox<Option>({ options, getOptionId, onSelect, label, closeOnBlur = true, hasEmptyMessage = false }: {
  options: Option[];
  getOptionId: (option: Option) => string;
  onSelect: (option: Option) => void;
  /** Accessible name of the list. */
  label: string;
  /** Turn off for lists in the page flow, where closing would move the button being clicked. */
  closeOnBlur?: boolean;
  /** Whether something is shown while open even without options. */
  hasEmptyMessage?: boolean;
}) {
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // Kept by id, so a changed list never moves the highlight to another option.
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const isExpanded = isOpen && options.length > 0;
  const canDismiss = isExpanded || (isOpen && hasEmptyMessage);
  const activeIndex = isExpanded && activeOptionId !== null
    ? options.findIndex((option) => getOptionId(option) === activeOptionId)
    : -1;
  const toElementId = (index: number) => `${listId}-option-${index}`;
  const activeElementId = activeIndex >= 0 ? toElementId(activeIndex) : undefined;

  useEffect(() => {
    if (activeElementId) document.getElementById(activeElementId)?.scrollIntoView({ block: "nearest" });
  }, [activeElementId]);

  function open() {
    setIsOpen(true);
  }

  function close() {
    setIsOpen(false);
    setActiveOptionId(null);
  }

  function select(option: Option) {
    close();
    onSelect(option);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const result = getComboboxKeyResult(event.key, { activeIndex, optionCount: options.length, isOpen: canDismiss });
    if (!result) return;

    event.preventDefault();
    if (result.type === "close") {
      close();
    } else if (result.type === "select") {
      select(options[result.index]!);
    } else {
      open();
      setActiveOptionId(getOptionId(options[result.index]!));
    }
  }

  return {
    isOpen,
    open,
    inputProps: {
      role: "combobox",
      autoComplete: "off",
      "aria-autocomplete": "list",
      "aria-expanded": isExpanded,
      "aria-controls": isExpanded ? listId : undefined,
      "aria-activedescendant": activeElementId,
      // Tells a surrounding dialog that Escape closes the list first.
      "data-escape-closes-list": canDismiss ? "" : undefined,
      onFocus: open,
      onBlur: closeOnBlur ? close : undefined,
      onInput: () => {
        open();
        setActiveOptionId(null);
      },
      onKeyDown: handleKeyDown,
    } as const,
    listProps: {
      ...(isExpanded ? { id: listId, role: "listbox", "aria-label": label } : {}),
      onMouseDown: keepInputFocused,
    },
    getOptionProps: (index: number) => ({
      id: toElementId(index),
      role: "option",
      "aria-selected": index === activeIndex,
      tabIndex: -1,
      onClick: () => select(options[index]!),
    }),
    activeIndex,
  };
}

function keepInputFocused(event: MouseEvent) {
  event.preventDefault();
}
