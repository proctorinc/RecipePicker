"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

export function RecipeDescription({ description }: { description: string }) {
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const descriptionId = useId();
  const [isExpanded, setIsExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);

  useLayoutEffect(() => {
    if (isExpanded) return;

    const element = descriptionRef.current;
    if (!element) return;

    const updateCanExpand = () => {
      setCanExpand(element.scrollHeight > element.clientHeight + 1);
    };

    updateCanExpand();
    const observer = new ResizeObserver(updateCanExpand);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description, isExpanded]);

  useEffect(() => {
    setIsExpanded(false);
  }, [description]);

  return (
    <div>
      <p
        ref={descriptionRef}
        id={descriptionId}
        className={cn(
          "whitespace-pre-wrap leading-relaxed text-muted-foreground",
          !isExpanded && "line-clamp-4",
        )}
      >
        {description}
      </p>
      {canExpand ? (
        <button
          type="button"
          aria-controls={descriptionId}
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((expanded) => !expanded)}
          className="-mb-2 flex min-h-11 items-center rounded-full font-semibold underline underline-offset-4 outline-none transition-colors hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isExpanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
