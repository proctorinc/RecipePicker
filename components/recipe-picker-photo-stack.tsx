"use client";

import { useState } from "react";

import { PageGlow } from "@/components/page-glow";
import { RecipeImage } from "@/components/recipe-image";
import { cn } from "@/lib/utils";

export type PickerPhoto = { imageUrl: string | null; previewImageUrl: string | null };

/** The size shared by the pile of photos and the results, so one takes the other's place. */
export const PICKER_CARD_WIDTH = "[--card-width:min(78vw,20rem)] md:[--card-width:23rem]";
export const PICKER_CARD_ASPECT = "aspect-[10/11] md:aspect-[4/5]";

/** A pile of photos. Each `step` sends the front one to the back. */
export function RecipePickerPhotoStack({ photos, step }: { photos: PickerPhoto[]; step: number }) {
  return (
    <div aria-hidden="true" className={cn("relative mx-auto w-[var(--card-width)] animate-rise", PICKER_CARD_WIDTH, PICKER_CARD_ASPECT)}>
      {photos.map((photo, index) => {
        const place = (index - (step % photos.length) + photos.length) % photos.length;
        return (
          <div
            key={index}
            className={cn(
              "absolute inset-0 overflow-hidden rounded-panel bg-secondary transition duration-[900ms] ease-kitchen",
              place === 0 && "z-30",
              place === 1 && "z-20 translate-x-[22%] scale-[0.84]",
              place > 1 && place === photos.length - 1 && "z-10 -translate-x-[22%] scale-[0.84]",
              place > 1 && place < photos.length - 1 && "z-0 scale-75 opacity-0",
            )}
          >
            {photo.imageUrl ? (
              <RecipeImage src={photo.imageUrl} previewSrc={photo.previewImageUrl} alt="" fill sizes="(min-width: 768px) 44rem, 156vw" className="object-cover" />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A page glow that fades from one photo to the next. */
export function CrossfadeGlow({ imageUrl }: { imageUrl: string | null }) {
  const [layers, setLayers] = useState([imageUrl]);

  if (layers.at(-1) !== imageUrl) {
    setLayers([...layers.filter((layer) => layer !== imageUrl).slice(-2), imageUrl]);
  }

  return layers.map((layer) => (
    <div
      key={layer ?? "none"}
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem] transition-opacity duration-700",
        layer === imageUrl ? "opacity-100" : "opacity-0",
      )}
    >
      <PageGlow imageUrl={layer} />
    </div>
  ));
}
