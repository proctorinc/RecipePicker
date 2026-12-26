"use client";

import type { ReactNode } from "react";

import { RatingPill } from "@/components/rating-pill";
import { RecipeImage } from "@/components/recipe-image";
import { cn } from "@/lib/utils";

type RecipeImageCardProps = {
  title: string;
  imageUrl: string | null;
  previewImageUrl?: string | null;
  dominantColor?: string | null;
  averageRating?: number | null;
  reviewCount?: number;
  sizes: string;
  priority?: boolean;
  className?: string;
  imageClassName?: string;
  titleClassName?: string;
  /** Extra line under the title. */
  children?: ReactNode;
};

/** A dish photo with its title on top. Shape and size come from `className`. */
export function RecipeImageCard({
  title,
  imageUrl,
  previewImageUrl = null,
  dominantColor = null,
  averageRating = null,
  reviewCount = 0,
  sizes,
  priority = false,
  className,
  imageClassName,
  titleClassName,
  children,
}: RecipeImageCardProps) {
  return (
    <div
      data-photo
      className={cn("relative overflow-hidden rounded-panel bg-secondary text-white", className)}
      style={dominantColor ? { backgroundColor: dominantColor } : undefined}
    >
      {imageUrl ? (
        <RecipeImage
          src={imageUrl}
          previewSrc={previewImageUrl}
          alt={title}
          fill
          priority={priority}
          loading={priority ? undefined : "lazy"}
          sizes={sizes}
          previewClassName="object-cover"
          className={cn("object-cover", imageClassName)}
        />
      ) : null}
      <div aria-hidden="true" className="scrim absolute inset-0" />
      <div className="absolute inset-x-4 bottom-4 z-10 space-y-1">
        <p className={cn("line-clamp-3 text-balance text-[1.1875rem] font-bold leading-[1.16] tracking-[-0.015em]", titleClassName)}>
          {title.trim() || "Untitled recipe"}
        </p>
        {children}
      </div>
      {reviewCount > 0 && averageRating !== null ? (
        <RatingPill rating={averageRating} className="absolute right-3 top-3 z-10" />
      ) : null}
    </div>
  );
}
