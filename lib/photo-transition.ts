/** The photo that was tapped, so the recipe page can show it before its own data arrives. */
export type PendingPhoto = {
  href: string;
  imageUrl: string | null;
  previewImageUrl: string | null;
  dominantColor: string | null;
  title: string;
};

export const RECIPE_PHOTO_TRANSITION_NAME = "recipe-photo";
/** The page is frozen while it waits, so give up quickly and just navigate. */
const MAX_WAIT_MS = 500;

let pendingPhoto: PendingPhoto | null = null;
let settleNavigation: (() => void) | null = null;

export function getPendingPhoto() {
  return pendingPhoto;
}

/** Called once the new route is on screen. */
export function notifyRouteShown() {
  settleNavigation?.();
  settleNavigation = null;
}

/**
 * Grows the tapped photo into the next page's hero. Returns false when the
 * browser can't animate it, and the caller should navigate normally.
 */
export function navigateWithPhoto(link: HTMLElement, photo: PendingPhoto, navigate: () => void) {
  pendingPhoto = photo;
  const element = link.querySelector<HTMLElement>("[data-photo]");
  if (
    !element ||
    typeof document.startViewTransition !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return false;
  }

  element.style.viewTransitionName = RECIPE_PHOTO_TRANSITION_NAME;
  const transition = document.startViewTransition(async () => {
    const shown = new Promise<void>((resolve) => {
      settleNavigation = resolve;
      window.setTimeout(resolve, MAX_WAIT_MS);
    });
    navigate();
    await shown;
    // The feed can still be on screen after a slow response.
    element.style.viewTransitionName = "";
  });
  // A skipped transition still navigates.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {});
  return true;
}
