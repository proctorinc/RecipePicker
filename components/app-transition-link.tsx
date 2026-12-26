"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useAppRouteTransition } from "@/components/app-route-transition";
import { navigateWithPhoto, type PendingPhoto } from "@/lib/photo-transition";
import { cn } from "@/lib/utils";

type AppTransitionLinkProps = ComponentProps<typeof Link> & {
  pendingClassName?: string;
  disableWhilePending?: boolean;
  /** Grows this photo into the recipe page. The link must contain a `data-photo` element. */
  photo?: Omit<PendingPhoto, "href">;
};

export function AppTransitionLink({
  href,
  className,
  onClick,
  prefetch,
  pendingClassName,
  disableWhilePending = true,
  photo,
  onPointerEnter,
  onTouchStart,
  "aria-disabled": ariaDisabled,
  ...props
}: AppTransitionLinkProps) {
  const router = useRouter();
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
      aria-disabled={isDisabled || undefined}
      className={cn(className, isPending && pendingClassName)}
      // The loading state is ready by the time a photo is tapped, so it can start growing at once.
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (photo) router.prefetch(hrefString);
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        if (photo) router.prefetch(hrefString);
      }}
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

        const isNewNavigation = startNavigation(hrefString);
        if (!isNewNavigation) {
          if (disableWhilePending) event.preventDefault();
          return;
        }
        if (photo && navigateWithPhoto(event.currentTarget, { ...photo, href: hrefString }, () => router.push(hrefString))) {
          event.preventDefault();
        }
      }}
    />
  );
}
