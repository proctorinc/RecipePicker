import { Star } from "lucide-react";

import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export function RatingPill({ rating, className }: { rating: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`Rated ${rating} out of 5`}
      className={cn(
        "inline-flex h-8 items-center gap-1 rounded-full bg-gold px-3 text-sm font-bold text-gold-foreground dark:bg-[rgb(23_16_12/0.82)] dark:text-gold",
        className,
      )}
    >
      <Icon icon={Star} size="xs" className="fill-current" />
      {rating}
    </span>
  );
}
