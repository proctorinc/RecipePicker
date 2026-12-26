"use client";

import Image, { type ImageProps } from "next/image";
import { useEffect, useRef, useState } from "react";

import { canOptimizeImage } from "@/lib/image-hosts";
import { cn } from "@/lib/utils";

type RecipeImageProps = Omit<ImageProps, "src" | "alt" | "onLoad" | "onError"> & {
  src: string;
  alt: string;
  previewSrc?: string | null;
  className?: string;
  previewClassName?: string;
  /** Pins print a title across the middle, so tall images show only the food above it. */
  crop?: "food" | "none";
  onLoad?: ImageProps["onLoad"];
  onError?: ImageProps["onError"];
};

const MAX_RETRIES = 2;
/** Pins are at least this much taller than wide. Ordinary photos of a dish are not. */
const PIN_HEIGHT_RATIO = 1.4;
/** At 1 / 0.42 times the frame's height, only the top 42% of a pin is visible. */
export const PIN_CROP = { frame: "h-[238%]", image: { objectPosition: "50% 20%" } } as const;

export function isPinImage(image: HTMLImageElement) {
  return image.naturalWidth > 0 && image.naturalHeight / image.naturalWidth >= PIN_HEIGHT_RATIO;
}


export function RecipeImage({
  src,
  alt,
  previewSrc = null,
  className,
  previewClassName,
  crop = "food",
  onLoad,
  onError,
  ...props
}: RecipeImageProps) {
  const unoptimized = props.unoptimized ?? !canOptimizeImage(src);
  const [isLoaded, setIsLoaded] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [hasFailed, setHasFailed] = useState(false);
  // Only the full image can tell: previews are square whatever the photo's shape.
  const [isPin, setIsPin] = useState(false);
  const isCropped = crop === "food" && isPin && Boolean(props.fill);

  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setIsLoaded(false);
    setRetryAttempt(0);
    setHasFailed(false);

    return () => {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
  }, [src]);

  function retryImage(event: Parameters<NonNullable<ImageProps["onError"]>>[0]) {
    onError?.(event);

    if (retryAttempt >= MAX_RETRIES) {
      setHasFailed(true);
      return;
    }

    if (retryTimer.current) return;

    // Remounting the image triggers a new request without modifying a possibly
    // signed third-party source URL. The delay avoids immediately repeating a
    // transient upstream failure.
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      setRetryAttempt((attempt) => attempt + 1);
    }, 500 * (retryAttempt + 1));
  }

  const imageStyle = isCropped ? { ...props.style, ...PIN_CROP.image } : props.style;
  const content = (
    <>
      {previewSrc ? (
        <Image
          {...props}
          src={previewSrc}
          unoptimized
          referrerPolicy="no-referrer"
          alt=""
          aria-hidden="true"
          className={cn(
            className,
            "scale-[1.06] blur-2xl transition duration-300",
            isLoaded ? "opacity-0" : "opacity-100",
            previewClassName,
          )}
        />
      ) : null}
      <Image
        {...props}
        style={imageStyle}
        key={retryAttempt}
        src={src}
        alt={alt}
        unoptimized={unoptimized}
        referrerPolicy={unoptimized ? "no-referrer" : props.referrerPolicy}
        onLoad={(event) => {
          setIsPin(isPinImage(event.currentTarget));
          setIsLoaded(true);
          onLoad?.(event);
        }}
        onError={retryImage}
        className={cn(
          "transition-opacity duration-500",
          isLoaded
            ? "opacity-100"
            : "opacity-0",
          className,
        )}
      />
      {hasFailed && !previewSrc ? (
        <div
          role="img"
          aria-label={`Image unavailable for ${alt}`}
          className="absolute inset-0 bg-muted"
        />
      ) : null}
    </>
  );

  if (!props.fill) return content;

  return (
    <span className="absolute inset-0 overflow-hidden">
      <span className={cn("absolute inset-x-0 top-0", isCropped ? PIN_CROP.frame : "h-full")}>{content}</span>
    </span>
  );
}
