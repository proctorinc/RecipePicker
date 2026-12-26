"use client";

import { useEffect, useState, type ReactNode } from "react";

import { RecipeBackButton } from "@/components/recipe-header-back-button";
import { isPinImage, PIN_CROP, RecipeImage } from "@/components/recipe-image";
import { getPendingPhoto, RECIPE_PHOTO_TRANSITION_NAME } from "@/lib/photo-transition";
import { cn } from "@/lib/utils";

/** Solid round buttons that stay readable on any photo. */
export const PHOTO_BUTTON_CLASS =
  "bg-card text-card-foreground hover:bg-secondary hover:text-secondary-foreground";

export type RecipePhoto = {
  imageUrl: string | null;
  previewImageUrl: string | null;
  dominantColor: string | null;
};

/** The full-bleed photo at the top of a recipe. It grows with its title, so long titles never clip. */
export function RecipeHero({
  photo,
  alt,
  showBack = false,
  controls,
  children,
}: {
  photo: RecipePhoto;
  alt: string;
  showBack?: boolean;
  controls?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      data-immersive
      data-recipe-hero
      className="bleed relative isolate flex min-h-[72svh] flex-col justify-end overflow-hidden rounded-b-hero bg-secondary text-white dark:rounded-none md:min-h-[35rem]"
      style={{
        viewTransitionName: RECIPE_PHOTO_TRANSITION_NAME,
        backgroundColor: photo.dominantColor ?? undefined,
      }}
    >
      <div className="drift absolute inset-0 -z-10 overflow-hidden">
        {photo.imageUrl ? <HeroPhoto key={photo.imageUrl} src={photo.imageUrl} previewSrc={photo.previewImageUrl} alt={alt} /> : null}
      </div>
      <div aria-hidden="true" className="scrim scrim-melt absolute inset-0 -z-10" />
      <div aria-hidden="true" className="scrim-top absolute inset-x-0 top-0 -z-10 hidden h-44 md:block" />

      <div className="absolute inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-10 mx-auto flex max-w-[76rem] items-center justify-between px-3 md:top-[calc(var(--shell-top)+0.75rem)] md:px-6 lg:px-8">
        {showBack ? <RecipeBackButton className={cn(PHOTO_BUTTON_CLASS, "md:hidden")} /> : null}
        <div className="ml-auto flex items-center gap-2">{controls}</div>
      </div>

      <div className="mx-auto w-full max-w-[76rem] space-y-3 px-5 pb-12 pt-24 dark:pb-5 md:px-6 md:pb-14 md:pt-44 dark:md:pb-6 lg:px-8">
        {children}
      </div>
    </section>
  );
}

/** Whether each loaded hero photo is a tall pin, by URL. */
const loadedPhotos = new Map<string, boolean>();

/**
 * The page's photo replaces an identical one in the loading state. When that one
 * has loaded, this shows it at once in the same crop, without the blurred preview.
 */
function HeroPhoto({ src, previewSrc, alt }: { src: string; previewSrc: string | null; alt: string }) {
  // Only set after a tap in this tab, so the first render still matches the server's.
  const [wasPin] = useState(() => (getPendingPhoto()?.imageUrl === src ? loadedPhotos.get(src) : undefined));
  const shared = {
    src,
    alt,
    fill: true,
    priority: true,
    sizes: "(min-width: 768px) 100vw, 200vw",
  } as const;

  if (wasPin === undefined) {
    return (
      <RecipeImage
        {...shared}
        previewSrc={previewSrc}
        previewClassName="object-cover"
        className="object-cover"
        onLoad={({ currentTarget }) => {
          loadedPhotos.set(src, isPinImage(currentTarget));
        }}
      />
    );
  }

  return (
    <span className={cn("absolute inset-x-0 top-0", wasPin ? PIN_CROP.frame : "h-full")}>
      <RecipeImage
        {...shared}
        crop="none"
        decoding="sync"
        style={wasPin ? PIN_CROP.image : undefined}
        className="object-cover opacity-100 transition-none"
      />
    </span>
  );
}

/** Real titles run from two words to a whole sentence, so the size steps down as they grow. */
export function recipeTitleClass(title: string) {
  return cn(
    "max-w-5xl whitespace-pre-wrap text-balance break-words font-bold tracking-[-0.02em] text-white",
    title.length <= 24
      ? "text-[clamp(2.5rem,13.5vw,3.5rem)] md:text-[5.5rem]"
      : title.length <= 48
        ? "text-[clamp(2rem,10vw,2.75rem)] md:text-[4rem]"
        : "text-[clamp(1.75rem,8.25vw,2.25rem)] md:text-[3.25rem]",
    "leading-[1.06] md:leading-[1.06]",
  );
}

/** The title on the photo. A dash never starts a line. */
export function RecipeHeroTitle({ children }: { children: string }) {
  return <h1 className={recipeTitleClass(children)}>{children.replace(/ ([–—|-]) /g, "\u00a0$1 ")}</h1>;
}

/** Replaces the photo's controls on phones once the photo has scrolled away. */
export function RecipeStickyBar({
  photo,
  title,
  showBack = false,
}: {
  photo: RecipePhoto;
  title: string;
  showBack?: boolean;
}) {
  const [isShown, setIsShown] = useState(false);

  useEffect(() => {
    const hero = document.querySelector("[data-recipe-hero]");
    if (!hero) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsShown(!entry.isIntersecting),
      { rootMargin: "-64px 0px 0px" },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      inert={!isShown}
      className={cn(
        "fixed inset-x-0 top-0 z-40 bg-background px-3 pt-[env(safe-area-inset-top)] transition duration-300 ease-kitchen md:hidden",
        isShown ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0",
      )}
    >
      <div className="flex h-[3.75rem] items-center gap-2.5">
        {showBack ? <RecipeBackButton className={PHOTO_BUTTON_CLASS} /> : null}
        {photo.imageUrl ? (
          <span
            className="relative size-11 shrink-0 overflow-hidden rounded-full bg-secondary"
            style={{ backgroundColor: photo.dominantColor ?? undefined }}
          >
            <RecipeImage src={photo.imageUrl} alt="" fill sizes="96px" className="object-cover" />
          </span>
        ) : null}
        <p className="min-w-0 flex-1 truncate text-lg font-bold">{title}</p>
      </div>
    </div>
  );
}
