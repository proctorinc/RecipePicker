"use client";

import { AppTransitionLink } from "@/components/app-transition-link";
import { SlidingNav, useNavPathname } from "@/components/sliding-nav";
import { cn } from "@/lib/utils";

export function DesktopNav({ showAiPicker, showSettings }: { showAiPicker: boolean; showSettings: boolean }) {
  const pathname = useNavPathname();
  // Tablets have no room for `wideOnly` links and reach them through the kitchen menu instead.
  const links: Array<{ href: string; label: string; wideOnly?: boolean }> = [
    { href: "/", label: "Recipes" },
    { href: "/tags", label: "Collections" },
    { href: "/history", label: "Calendar" },
    { href: "/shopping-cart", label: "Shopping" },
    ...(showAiPicker ? [{ href: "/picker", label: "AI Picker", wideOnly: true }] : []),
    ...(showSettings ? [{ href: "/settings", label: "Settings", wideOnly: true }] : []),
  ];

  return (
    <nav aria-label="Main">
      <SlidingNav className="h-14 rounded-full bg-card px-1 shadow-control">
        {links.map((link) => {
          const isActive = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return (
            <AppTransitionLink
              key={link.href}
              href={link.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "press relative z-10 flex h-12 items-center rounded-full px-3 text-[0.9375rem] font-semibold outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-ring lg:px-4",
                isActive ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                link.wideOnly && "hidden lg:flex",
              )}
            >
              {link.label}
            </AppTransitionLink>
          );
        })}
      </SlidingNav>
    </nav>
  );
}
