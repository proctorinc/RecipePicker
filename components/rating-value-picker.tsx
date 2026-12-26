"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { Star } from "@/components/star-rating";
import { cn } from "@/lib/utils";

type RatingValuePickerProps = {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
};

const ratingOptions = Array.from({ length: 51 }, (_, index) => index / 10);
const fieldClass =
  "h-12 w-16 shrink-0 appearance-none rounded-full bg-secondary text-center text-lg font-bold tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Tap or drag the stars for halves; the field beside them takes tenths. */
export function RatingValuePicker({
  value,
  onChange,
  disabled = false,
}: RatingValuePickerProps) {
  const valueString = value.toFixed(1);
  const [typedValue, setTypedValue] = useState<string | null>(null);
  const [hasPicked, setHasPicked] = useState(false);
  const isDragging = useRef(false);
  const lastFilledStar = Math.ceil(value) - 1;

  function pick(nextValue: number) {
    const bounded = Math.max(0, Math.min(5, nextValue));
    if (disabled || bounded === value) return;
    setHasPicked(true);
    onChange(bounded);
  }

  function pickFromPointer(event: PointerEvent<HTMLDivElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    pick(Math.max(0.5, Math.ceil(((event.clientX - left) / width) * 10) / 2));
  }

  function pickFromKey(event: KeyboardEvent<HTMLDivElement>) {
    const nextValue = {
      ArrowRight: Math.floor(value * 2 + 1) / 2,
      ArrowUp: Math.floor(value * 2 + 1) / 2,
      ArrowLeft: Math.ceil(value * 2 - 1) / 2,
      ArrowDown: Math.ceil(value * 2 - 1) / 2,
      PageUp: value + 1,
      PageDown: value - 1,
      Home: 0,
      End: 5,
    }[event.key];
    if (nextValue === undefined) return;
    event.preventDefault();
    pick(nextValue);
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Rating"
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={value}
        aria-valuetext={`${valueString} out of 5 stars`}
        aria-disabled={disabled || undefined}
        className={cn(
          "flex max-w-[17.5rem] flex-1 cursor-pointer touch-pan-y select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          disabled && "pointer-events-none opacity-50",
        )}
        onKeyDown={pickFromKey}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          isDragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          pickFromPointer(event);
        }}
        onPointerMove={(event) => {
          if (isDragging.current) pickFromPointer(event);
        }}
        onPointerUp={() => { isDragging.current = false; }}
        onPointerCancel={() => { isDragging.current = false; }}
      >
        {Array.from({ length: 5 }, (_, index) => (
          <span key={index} className="flex h-14 flex-1 items-center justify-center text-[2.375rem]">
            <Star
              // A new key replays the pop on the star that was just reached.
              key={index === lastFilledStar ? value : "still"}
              fill={value - index}
              className={hasPicked && index === lastFilledStar ? "animate-pop" : undefined}
            />
          </span>
        ))}
      </div>
      <select
        aria-label="Exact rating"
        className={cn(fieldClass, "[text-align-last:center] sm:hidden")}
        value={valueString}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {ratingOptions.map((option) => (
          <option key={option} value={option.toFixed(1)}>
            {option.toFixed(1)}
          </option>
        ))}
      </select>
      <input
        aria-label="Exact rating"
        className={cn(fieldClass, "hidden [appearance:textfield] sm:block [&::-webkit-inner-spin-button]:appearance-none")}
        type="number"
        inputMode="decimal"
        min="0"
        max="5"
        step="0.1"
        value={typedValue ?? valueString}
        disabled={disabled}
        onBlur={() => setTypedValue(null)}
        onChange={(event) => {
          setTypedValue(event.target.value);
          if (!event.target.value) return;
          const nextValue = Number(event.target.value);
          if (Number.isFinite(nextValue) && nextValue >= 0 && nextValue <= 5) {
            onChange(Math.round(nextValue * 10) / 10);
          }
        }}
      />
    </div>
  );
}
