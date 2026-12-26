"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, type LucideIcon, Plus, Settings2, Soup, Sparkles, Star } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { ThemeSwitch } from "@/components/theme";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { HouseholdCookRatingView } from "@/types/view-models";

export function KitchenSummaryMenu({
  householdName,
  householdLogoUrl,
  cooks,
  showAiPicker,
  size,
}: {
  householdName: string;
  householdLogoUrl: string | null;
  cooks: HouseholdCookRatingView[];
  showAiPicker: boolean;
  size: "small" | "large";
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isSmall = size === "small";

  useEffect(() => {
    function closeOnOutsideClick(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  return (
    <div ref={menuRef} className={cn("relative min-w-0", isSmall && "static")}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`Show ${householdName} cooks and ratings`}
        onClick={() => setIsOpen((open) => !open)}
        className="press flex h-11 max-w-full items-center gap-2 rounded-full pl-1 pr-3 text-left text-lg font-bold outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring immersive:hover:bg-white/15 immersive:focus-visible:ring-white"
      >
        <KitchenLogo
          logoUrl={householdLogoUrl}
          size="small"
          className="immersive:bg-primary-foreground immersive:text-primary dark:immersive:bg-primary dark:immersive:text-primary-foreground"
        />
        <span className={cn("truncate", isSmall ? "max-w-52" : "hidden xl:inline")}>{householdName}</span>
        <Icon icon={ChevronDown} size="sm" className={cn("transition-transform duration-200", isOpen && "rotate-180")} />
      </button>

      {isOpen ? (
        <section
          role="dialog"
          aria-label={`${householdName} summary`}
          className={cn(
            "absolute z-50 max-h-[calc(100dvh-6rem)] animate-menu-in overflow-y-auto overscroll-contain rounded-panel border border-border bg-popover p-5 text-popover-foreground",
            isSmall ? "inset-x-3 top-full mx-auto max-w-sm" : "left-0 top-[calc(100%+0.5rem)] w-96",
          )}
        >
          <div className="flex items-center gap-3">
            <KitchenLogo logoUrl={householdLogoUrl} size="large" />
            <h2 className="min-w-0 break-words text-2xl font-bold leading-tight">{householdName}</h2>
          </div>

          <h3 className="sr-only">Cooks</h3>
          <ul className="mt-3">
            {cooks.map((cook) => (
              <li key={cook.clerkUserId} className="flex items-center gap-3 py-2">
                <CookAvatar name={cook.name} imageUrl={cook.imageUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {cook.name}
                    {cook.isCurrentUser ? " (You)" : ""}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {cook.ratingCount} {cook.ratingCount === 1 ? "rating" : "ratings"}
                  </p>
                </div>
                <div className="flex items-center gap-1 font-semibold">
                  <Icon icon={Star} size="sm" className="fill-current text-warning dark:text-gold" />
                  {cook.averageRating ?? "—"}
                </div>
              </li>
            ))}
          </ul>

          {/* The main nav only has room for these on wide screens. */}
          <nav aria-label="More" className="lg:hidden mt-2 border-t border-border pt-2">
            <MenuLink href="/recipe/new" icon={Plus} label="Add a recipe" onSelect={closeMenu} />
            {showAiPicker ? <MenuLink href="/picker" icon={Sparkles} label="AI Picker" onSelect={closeMenu} /> : null}
            <MenuLink href="/settings" icon={Settings2} label="Settings" onSelect={closeMenu} />
          </nav>

          <div className="mt-2 border-t border-border pt-4">
            <p aria-hidden="true" className="mb-2 font-semibold">Appearance</p>
            <ThemeSwitch />
          </div>
        </section>
      ) : null}
    </div>
  );

  function closeMenu() {
    setIsOpen(false);
  }
}

function MenuLink({ href, icon, label, onSelect }: {
  href: string;
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
}) {
  return (
    <AppTransitionLink
      href={href}
      onClick={onSelect}
      className="press flex h-12 items-center gap-3 rounded-tile px-2 font-semibold outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon icon={icon} size="md" />
      {label}
    </AppTransitionLink>
  );
}

function KitchenLogo({ logoUrl, size, className }: {
  logoUrl: string | null;
  size: "small" | "large";
  className?: string;
}) {
  const dimensions = size === "small" ? "size-9" : "size-12";

  if (logoUrl) {
    return (
      // The uploaded image comes from the kitchen's trusted Blob URL.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logoUrl} alt="" className={cn("shrink-0 rounded-full object-cover", dimensions)} />
    );
  }

  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground", dimensions, className)}>
      <Icon icon={Soup} size={size === "small" ? "md" : "lg"} />
    </span>
  );
}

function CookAvatar({ name, imageUrl }: { name: string; imageUrl: string | null }) {
  if (imageUrl) {
    return (
      // Clerk profile images are displayed as the cook's avatar.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
    );
  }

  return (
    <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary font-semibold text-secondary-foreground">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
