"use client";

import { ChevronLeft } from "lucide-react";
import { usePathname } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

function getParent(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "settings" || segments.length < 2) return null;
  if (segments[1] === "recipes" && segments.length > 2) return { href: "/settings/recipes", label: "Recipes" };
  if (segments[1] === "pinterest" && segments.length > 3) return { href: "/settings/pinterest/syncs", label: "Sync history" };
  if (segments[1] === "pinterest" && segments.length > 2) return { href: "/settings/pinterest", label: "Integrations" };
  return { href: "/settings", label: "Settings" };
}

export function SettingsBackLink() {
  const parent = getParent(usePathname());
  if (!parent) return null;

  return (
    <nav
      aria-label="Back"
      // The section list beside the page already leads back to Settings on wide screens.
      className={cn("-mb-2.5 md:-mb-4", parent.href === "/settings" && "lg:hidden")}
    >
      <AppTransitionLink
        href={parent.href}
        className="press inline-flex min-h-11 items-center gap-1 rounded-full pl-0.5 pr-3 font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        pendingClassName="opacity-60"
      >
        <Icon icon={ChevronLeft} size="md" />
        {parent.label}
      </AppTransitionLink>
    </nav>
  );
}
