"use client";

import { UserButton, useUser } from "@clerk/nextjs";

import { AppTransitionLink } from "@/components/app-transition-link";
import { navItemClass, NavLabel } from "@/components/mobile-nav";

export function MobileProfileButton({
  linksToSettings,
  isActive = false,
}: {
  linksToSettings: boolean;
  isActive?: boolean;
}) {
  const { isLoaded, user } = useUser();

  if (!linksToSettings) {
    return (
      <div className="flex size-[3.125rem] items-center justify-center">
        <UserButton appearance={{ elements: { userButtonAvatarBox: "h-8 w-8" } }} />
      </div>
    );
  }

  return (
    <AppTransitionLink
      href="/settings"
      aria-label="Settings and profile"
      aria-current={isActive ? "page" : undefined}
      className={navItemClass(isActive)}
    >
      {isLoaded && user ? (
        <img src={user.imageUrl} alt="" className="size-7 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="size-7 shrink-0 animate-pulse rounded-full bg-secondary" />
      )}
      <NavLabel isActive={isActive}>Me</NavLabel>
    </AppTransitionLink>
  );
}
