"use client";

import { BookOpen, Carrot, type LucideIcon, Plug, Settings2, ShieldCheck, Sparkles, UserRound, UsersRound } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { useNavPathname } from "@/components/sliding-nav";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; icon: LucideIcon };

const items: NavItem[] = [
  { href: "/settings", label: "General", icon: Settings2 },
  { href: "/settings/profile", label: "My profile", icon: UserRound },
  { href: "/settings/members", label: "Kitchen", icon: UsersRound },
];

const elevatedItems: NavItem[] = [
  { href: "/settings/ingredients", label: "Ingredients", icon: Carrot },
  { href: "/settings/ai", label: "AI", icon: Sparkles },
  { href: "/settings/recipes", label: "Recipes", icon: BookOpen },
  { href: "/settings/pinterest", label: "Integrations", icon: Plug },
];

/** The section list beside every settings page on wide screens. Phones use the /settings page itself. */
export function SettingsNav({
  canManageSettings,
  isAdmin,
}: {
  canManageSettings: boolean;
  isAdmin: boolean;
}) {
  const pathname = useNavPathname();
  const navItems = [
    ...items,
    ...(canManageSettings ? elevatedItems : []),
    ...(isAdmin ? [{ href: "/settings/admin", label: "Admin", icon: ShieldCheck }] : []),
  ];

  return (
    <nav aria-label="Settings" className="flex flex-col gap-1">
      {navItems.map((item) => {
        const isCurrent = item.href === "/settings" ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <AppTransitionLink
            key={item.href}
            href={item.href}
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              "press flex h-12 items-center gap-3 rounded-full px-5 font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring",
              isCurrent ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon icon={item.icon} size="md" />
            {item.label}
          </AppTransitionLink>
        );
      })}
    </nav>
  );
}
