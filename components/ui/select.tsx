import type * as React from "react";
import { ChevronDown } from "lucide-react";

import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/** The browser's own select, drawn to match `Input`. */
export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <span className="relative block w-full">
      <select
        className={cn(
          "h-12 w-full appearance-none truncate rounded-full border border-input bg-background pl-5 pr-11 text-base text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        {...props}
      />
      <Icon icon={ChevronDown} size="sm" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}
