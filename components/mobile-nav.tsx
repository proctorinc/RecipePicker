"use client";

import type { ReactNode } from "react";
import { CalendarDays, House, type LucideIcon, ShoppingCart, Tag } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { MobileProfileButton } from "@/components/mobile-profile-button";
import { SlidingNav, useNavPathname } from "@/components/sliding-nav";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const navItems: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: "/shopping-cart", label: "Shopping", icon: ShoppingCart },
  { href: "/tags", label: "Collections", icon: Tag },
  { href: "/", label: "Recipes", icon: House },
  { href: "/history", label: "Calendar", icon: CalendarDays },
];

export function MobileNav({
  profileLinksToSettings = false,
}: {
  profileLinksToSettings?: boolean;
}) {
  const pathname = useNavPathname();

  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-32 bg-gradient-to-t from-background from-20% to-transparent md:hidden" />
      <nav aria-label="Main" className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-40 md:hidden">
        <SlidingNav className="mx-auto h-[4.125rem] max-w-md justify-between rounded-full bg-card px-2 shadow-control">
          {navItems.map((item) => {
            const isActive = item.href === "/" ? ["/recipe", "/picker"].some((path) => pathname.startsWith(path)) || pathname === "/" : pathname.startsWith(item.href);
            return (
              <AppTransitionLink
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                aria-label={item.label}
                className={navItemClass(isActive)}
              >
                <Icon icon={item.icon} size="lg" />
                <NavLabel isActive={isActive}>{item.label}</NavLabel>
              </AppTransitionLink>
            );
          })}
          <MobileProfileButton linksToSettings={profileLinksToSettings} isActive={pathname.startsWith("/settings")} />
        </SlidingNav>
      </nav>
    </>
  );
}

export function navItemClass(isActive: boolean) {
  return cn(
    "press relative z-10 flex h-[3.125rem] min-w-11 shrink-0 items-center justify-center rounded-full outline-none transition-[padding,color] duration-300 ease-kitchen focus-visible:ring-2 focus-visible:ring-ring",
    isActive ? "px-4 text-primary-foreground max-[349px]:px-2.5" : "px-2.5 text-muted-foreground",
  );
}

/** The label opens sideways beside its icon. */
export function NavLabel({ isActive, children }: { isActive: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid text-[0.9375rem] font-semibold max-[374px]:text-[0.8125rem] max-[349px]:hidden transition-[grid-template-columns,opacity,margin] duration-300 ease-kitchen",
        isActive ? "ml-2 grid-cols-[1fr] opacity-100" : "ml-0 grid-cols-[0fr] opacity-0",
      )}
    >
      <span className="overflow-hidden whitespace-nowrap">{children}</span>
    </span>
  );
}
