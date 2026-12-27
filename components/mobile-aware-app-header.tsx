"use client";

import { type ReactNode, useEffect } from "react";
import { usePathname } from "next/navigation";

import { RecipeHeaderBackButton } from "@/components/recipe-header-back-button";

const HEADER_CLASS =
  "fixed inset-x-0 top-0 z-40 transition-colors duration-300 immersive:text-white scrolled:bg-background";

export function MobileAwareAppHeader({
  children,
  mobileLogo,
  mobileAction,
}: {
  children: ReactNode;
  mobileLogo: ReactNode;
  mobileAction: ReactNode;
}) {
  useHeaderScrollState();

  return (
    <>
      <header className={`${HEADER_CLASS} hidden md:block`}>{children}</header>
      <header className={`${HEADER_CLASS} flex h-[calc(4rem+env(safe-area-inset-top))] items-center justify-center px-4 pt-[env(safe-area-inset-top)] on-recipe:hidden md:hidden`}>
        <div className="absolute left-2">
          <RecipeHeaderBackButton />
        </div>
        {mobileLogo}
        <div className="absolute right-3">{mobileAction}</div>
      </header>
    </>
  );
}

/** The header stays clear over a full-bleed photo and turns solid once the photo has scrolled past. */
function useHeaderScrollState() {
  const pathname = usePathname();

  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;

    function update() {
      frame = 0;
      const photo = document.querySelector("[data-immersive]");
      const isScrolled = photo ? photo.getBoundingClientRect().bottom < 96 : window.scrollY > 8;
      root.toggleAttribute("data-scrolled", isScrolled);
    }

    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Search results and loaded pages can add or remove the photo without a scroll.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      root.removeAttribute("data-scrolled");
    };
  }, [pathname]);
}
