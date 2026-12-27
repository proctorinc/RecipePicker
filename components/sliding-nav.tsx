"use client";

import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

import { useAppRouteTransition } from "@/components/app-route-transition";
import { cn } from "@/lib/utils";

/** Highlights the tapped destination immediately instead of waiting for the page. */
export function useNavPathname() {
  const pathname = usePathname();
  const { pendingHref } = useAppRouteTransition();
  return pendingHref ? pendingHref.split(/[?#]/)[0] : pathname;
}

/** A nav row with one pill that slides under whichever child has `aria-current="page"`. */
export function SlidingNav({ children, className }: { children: ReactNode; className?: string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  // Runs after every render because the active child can change with any of them.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;

    function measure() {
      const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
      const next = active && active.offsetWidth > 0 ? { left: active.offsetLeft, width: active.offsetWidth } : null;
      setPill((current) => current?.left === next?.left && current?.width === next?.width ? current : next);
    }

    measure();
    // Labels grow and shrink as the active item changes.
    const observer = new ResizeObserver(measure);
    for (const child of row.children) observer.observe(child);
    return () => observer.disconnect();
  });

  return (
    <div ref={rowRef} className={cn("relative flex items-center", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 my-auto h-[3.125rem] rounded-full bg-secondary transition-[transform,width,opacity] duration-300 ease-kitchen",
          pill ? "opacity-100" : "opacity-0",
        )}
        style={{ width: pill?.width ?? 0, transform: `translateX(${pill?.left ?? 0}px)` }}
      />
      {children}
    </div>
  );
}
