"use client";

import {
  Calendar,
  ShoppingCart,
  LayoutDashboard,
  Plus,
  Tag,
} from "lucide-react";
import { usePathname } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";
import { MobileProfileButton } from "@/components/mobile-profile-button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const navItems = [
  {
    href: "/shopping-cart",
    label: "Shopping cart",
    icon: ShoppingCart,
    matches: (pathname: string) => pathname.startsWith("/shopping-cart"),
  },
  {
    href: "/tags",
    label: "Tags",
    icon: Tag,
    matches: (pathname: string) => pathname.startsWith("/tags"),
  },
  {
    href: "/",
    label: "Feed",
    icon: LayoutDashboard,
    matches: (pathname: string) => pathname === "/",
  },
  {
    href: "/recipe/new",
    label: "Add recipes",
    icon: Plus,
    matches: (pathname: string) => pathname === "/recipe/new",
    isPrimaryAction: true,
  },
  {
    href: "/history",
    label: "History",
    icon: Calendar,
    matches: (pathname: string) => pathname.startsWith("/history"),
  },
];

export function MobileNav({
  profileLinksToSettings = false,
}: {
  profileLinksToSettings?: boolean;
}) {
  const pathname = usePathname();

  return (
    <nav className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-40 px-2 min-[360px]:px-4 md:hidden">
      <div className="mx-auto flex w-full max-w-sm items-center justify-between gap-1 rounded-full bg-background/65 p-1.5 shadow-[0_18px_40px_rgba(73,49,31,0.14)] backdrop-blur-sm">
        {navItems.map((item) => {
          const isActive = item.matches(pathname);
          const NavIcon = item.icon;

          return (
            <AppTransitionLink
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              aria-label={item.label}
              title={item.label}
              className={cn(
                "pointer-events-auto flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition min-[360px]:size-12",
                isActive
                  ? "bg-primary/95 text-primary-foreground shadow-sm"
                  : "bg-white/55 hover:bg-secondary/80 hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "flex size-full items-center justify-center rounded-full transition",
                  isActive
                    ? "border-white/20 bg-white/10"
                    : item.isPrimaryAction
                      ? "border-2 border-primary bg-white text-primary"
                      : "border-border/70 bg-white/75",
                )}
              >
                <Icon icon={NavIcon} size="lg" />
              </span>
            </AppTransitionLink>
          );
        })}
        <MobileProfileButton linksToSettings={profileLinksToSettings} />
      </div>
    </nav>
  );
}
