"use client";

import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export function FeedSearch({
  value,
  onChange,
  isSearching = false,
}: {
  value: string;
  onChange: (nextValue: string) => void;
  isSearching?: boolean;
}) {
  return (
    <div className="relative text-foreground">
      <Icon icon={Search} size="md" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search recipes or ingredients"
        aria-label="Search recipes or ingredients"
        enterKeyHint="search"
        className={cn("h-[3.25rem] text-ellipsis border-transparent bg-card pl-12 shadow-control", value ? "pr-12" : "pr-4")}
        aria-busy={isSearching}
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="press absolute inset-y-1 right-1 flex w-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon icon={X} size="md" />
          <span className="sr-only">Clear search</span>
        </button>
      ) : null}
    </div>
  );
}
