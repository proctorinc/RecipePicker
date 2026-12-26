"use client";

import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { isRepeatNavigation, type PendingNavigation } from "@/lib/route-transition";
import { cn } from "@/lib/utils";

type AppRouteTransitionContextValue = {
  isNavigating: boolean;
  pendingHref: string | null;
  shouldShowIndicator: boolean;
  /** Returns false for a repeat click that should be ignored. */
  startNavigation: (href: string) => boolean;
  clearNavigation: () => void;
};

const AppRouteTransitionContext =
  createContext<AppRouteTransitionContextValue | null>(null);

const INDICATOR_DELAY_MS = 120;
/** Hides the progress bar if a navigation fails or redirects back to the same page. */
const NAVIGATION_TIMEOUT_MS = 10_000;
const FALLBACK_CONTEXT: AppRouteTransitionContextValue = {
  isNavigating: false,
  pendingHref: null,
  shouldShowIndicator: false,
  startNavigation: () => true,
  clearNavigation() {},
};

export function AppRouteTransitionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [shouldShowIndicator, setShouldShowIndicator] = useState(false);
  const timersRef = useRef<number[]>([]);
  const pendingRef = useRef<PendingNavigation | null>(null);
  const currentUrl = `${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;

  const clearNavigation = useCallback(() => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
    pendingRef.current = null;
    setPendingHref(null);
    setShouldShowIndicator(false);
  }, []);

  useEffect(() => clearNavigation, [clearNavigation, currentUrl]);

  useEffect(() => {
    window.addEventListener("pageshow", clearNavigation);
    return () => window.removeEventListener("pageshow", clearNavigation);
  }, [clearNavigation]);

  const value = useMemo<AppRouteTransitionContextValue>(
    () => ({
      isNavigating: pendingHref !== null,
      pendingHref,
      shouldShowIndicator,
      startNavigation(href: string) {
        if (isRepeatNavigation(pendingRef.current, href)) return false;
        if (toComparableUrl(href) === toComparableUrl(currentUrl)) return true;

        clearNavigation();
        pendingRef.current = { href, startedAt: Date.now() };
        setPendingHref(href);
        timersRef.current = [
          window.setTimeout(() => setShouldShowIndicator(true), INDICATOR_DELAY_MS),
          window.setTimeout(clearNavigation, NAVIGATION_TIMEOUT_MS),
        ];
        return true;
      },
      clearNavigation,
    }),
    [clearNavigation, currentUrl, pendingHref, shouldShowIndicator],
  );

  return (
    <AppRouteTransitionContext.Provider value={value}>
      {children}
    </AppRouteTransitionContext.Provider>
  );
}

function toComparableUrl(href: string) {
  const url = new URL(href, window.location.href);
  return `${url.origin}${url.pathname}?${url.searchParams.toString()}`;
}

export function useAppRouteTransition() {
  const context = useContext(AppRouteTransitionContext);
  return context ?? FALLBACK_CONTEXT;
}

export function AppShellProgress() {
  const { isNavigating, shouldShowIndicator } = useAppRouteTransition();

  return (
    <>
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-1 overflow-hidden opacity-0 transition-opacity duration-150",
          shouldShowIndicator && "opacity-100",
        )}
      >
        <div
          className={cn(
            "h-full w-1/3 rounded-full bg-primary/85 shadow-[0_0_18px_rgba(73,49,31,0.28)]",
            isNavigating && "animate-[route-progress_1.1s_ease-in-out_infinite]",
          )}
        />
      </div>
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none fixed inset-x-0 top-[4.5rem] z-30 h-3 bg-gradient-to-b from-primary/8 to-transparent opacity-0 transition-opacity duration-200",
          shouldShowIndicator && "opacity-100",
        )}
      />
    </>
  );
}
