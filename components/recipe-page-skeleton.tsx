"use client";

import { use, useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";

import { RecipeHero, RecipeHeroTitle } from "@/components/recipe-hero";
import { getPendingPhoto } from "@/lib/photo-transition";
import { cn } from "@/lib/utils";

/** Slightly longer than the photo's growth in globals.css. */
const PHOTO_GROWTH_MS = 500;

let photoGrowth: Promise<void> | null = null;

/**
 * Keeps the loading state up while the tapped photo is still growing into it.
 * Swapping the photo's element mid-growth makes the browser drop the animation.
 */
export function useSettledPhoto() {
  if (photoGrowth) use(photoGrowth);
}

export function RecipePageSkeleton() {
  const isShownRef = useRef(false);
  // The app's loading state can already show this skeleton with the photo growing into it.
  // The recipe's own loading state then waits its turn; one that is on screen never waits for itself.
  if (!isShownRef.current && photoGrowth) use(photoGrowth);

  const pathname = usePathname();
  const pendingPhoto = getPendingPhoto();
  const photo = pendingPhoto?.href.split("?")[0] === pathname ? pendingPhoto : null;

  useLayoutEffect(() => {
    isShownRef.current = true;
    if (!isPhotoGrowing()) return;
    const growth = new Promise<void>((resolve) => window.setTimeout(resolve, PHOTO_GROWTH_MS)).then(() => {
      if (photoGrowth === growth) photoGrowth = null;
    });
    photoGrowth = growth;
  }, []);

  return (
    <div aria-busy="true" className="flex flex-col gap-5 md:gap-7">
      <RecipeHero
        photo={photo ?? { imageUrl: null, previewImageUrl: null, dominantColor: null }}
        alt={photo?.title ?? ""}
        showBack
      >
        {photo ? <RecipeHeroTitle>{photo.title}</RecipeHeroTitle> : null}
      </RecipeHero>
      <div className="relative z-10 -mt-12 space-y-5 rounded-panel bg-card p-5 dark:-mt-2 dark:bg-transparent dark:px-2 dark:py-0 md:-mt-14 md:flex md:items-center md:justify-between md:space-y-0 md:p-6 dark:md:-mt-4 dark:md:p-0">
        <Bone className="h-6 w-56 rounded-full" />
        <Bone className="h-[3.375rem] rounded-full md:h-12 md:w-72" />
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[5fr_7fr]">
        <Bone className="h-96 rounded-panel" />
        <Bone className="hidden h-[32rem] rounded-panel md:block" />
      </div>
      <p role="status" className="sr-only">Loading recipe</p>
    </div>
  );
}

function Bone({ className }: { className: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse bg-secondary", className)} />;
}

function isPhotoGrowing() {
  try {
    return document.documentElement.matches(":active-view-transition");
  } catch {
    // Older browsers don't know the selector.
    return false;
  }
}
