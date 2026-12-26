"use client";

import type { ComponentProps } from "react";
import Link from "next/link";

import { useAppRouteTransition } from "@/components/app-route-transition";
import { cn } from "@/lib/utils";

type AppTransitionLinkProps = ComponentProps<typeof Link> & {
  pendingClassName?: string;
  disableWhilePending?: boolean;
};

export function AppTransitionLink({
  href,
  className,
  onClick,
  prefetch,
  pendingClassName,
  disableWhilePending = true,
  "aria-disabled": ariaDisabled,
  ...props
}: AppTransitionLinkProps) {
  const { pendingHref, startNavigation } = useAppRouteTransition();
  const hrefString = typeof href === "string" ? href : href.toString();
  const isPending = pendingHref === hrefString;
  const isDisabled = ariaDisabled === true || ariaDisabled === "true";

  return (
    <Link
      {...props}
      href={href}
      // Every page is dynamic, so a full prefetch would render it on the server
      // for each visible link. Automatic prefetching stops at the loading state.
      prefetch={prefetch === false ? false : null}
      aria-disabled={isDisabled || (disableWhilePending && isPending) ? true : undefined}
      className={cn(
        className,
        isPending && disableWhilePending && "pointer-events-none",
        isPending && pendingClassName,
      )}
      onClick={(event) => {
        if (isDisabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);

        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          (props.target && props.target !== "_self")
        ) {
          return;
        }

        if (isPending && disableWhilePending) {
          event.preventDefault();
          return;
        }

        startNavigation(hrefString);
      }}
    />
  );
}
