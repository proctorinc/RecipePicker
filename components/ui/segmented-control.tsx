"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type SegmentedControlProps<Value extends string | number> = {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: ReadonlyArray<{ value: Value; label: ReactNode; ariaLabel?: string }>;
  size?: "default" | "sm";
  className?: string;
};

/** A row of choices whose highlight slides to the picked one. */
export function SegmentedControl<Value extends string | number>({
  label,
  value,
  onChange,
  options,
  size = "default",
  className,
}: SegmentedControlProps<Value>) {
  const activeIndex = options.findIndex((option) => option.value === value);

  return (
    <div
      role="group"
      aria-label={label}
      className={cn("relative grid rounded-full bg-secondary p-1", className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {activeIndex >= 0 ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-1 left-1 rounded-full bg-card dark:bg-input transition-transform duration-300 ease-kitchen"
          style={{
            width: `calc((100% - 0.5rem) / ${options.length})`,
            transform: `translateX(${activeIndex * 100}%)`,
          }}
        />
      ) : null}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.ariaLabel}
          onClick={() => onChange(option.value)}
          className={cn(
            "relative z-10 flex items-center justify-center gap-1.5 rounded-full px-3 font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            size === "sm" ? "h-10 min-w-11 text-sm" : "h-11 text-[0.9375rem]",
            option.value === value ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
