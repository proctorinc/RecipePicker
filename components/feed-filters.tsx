"use client";

import { ChevronDown, ListFilter } from "lucide-react";
import { useEffect, useState } from "react";

import {
  defaultFeedFilters,
  type FeedFilters,
} from "@/lib/feed-filters";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const ratingOptions = Array.from({ length: 11 }, (_, index) => index / 2);

export function FeedFilters({
  filters,
  activeCount,
  onApply,
  open,
  onOpenChange,
}: {
  filters: FeedFilters;
  activeCount: number;
  onApply: (filters: FeedFilters) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [draft, setDraft] = useState(filters);
  const isRangeInvalid = draft.minRating !== null && draft.maxRating !== null && draft.minRating > draft.maxRating;

  useEffect(() => {
    if (!open) setDraft(filters);
  }, [filters, open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        aria-label={activeCount > 0 ? `Open feed filters, ${activeCount} active` : "Open feed filters"}
        className={cn(
          "press relative flex size-[3.25rem] shrink-0 items-center justify-center rounded-full shadow-control outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          activeCount > 0 ? "bg-primary text-primary-foreground" : "bg-card text-foreground",
        )}
      >
        <Icon icon={ListFilter} size="md" />
        {activeCount > 0 ? (
          <span
            key={activeCount}
            className="absolute -right-0.5 -top-0.5 flex size-6 animate-pop items-center justify-center rounded-full bg-gold text-sm font-bold text-gold-foreground dark:bg-foreground dark:text-background"
          >
            {activeCount}
          </span>
        ) : null}
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Filter recipes</DialogTitle>
        </DialogHeader>

        <div className="mt-6 space-y-6">
          <fieldset className="space-y-3">
            <legend className="font-semibold">Ratings</legend>
            <SegmentedControl
              label="Ratings"
              value={draft.rating}
              onChange={(rating) => setDraft((current) => ({
                ...current,
                rating,
                minRating: rating === "unrated" ? null : current.minRating,
                maxRating: rating === "unrated" ? null : current.maxRating,
              }))}
              options={[
                { value: "all", label: "Any" },
                { value: "rated", label: "Rated" },
                { value: "unrated", label: "Unrated" },
              ]}
            />
            {draft.rating !== "unrated" ? (
              <div className="grid grid-cols-2 gap-3">
                <RatingSelect
                  label="Minimum rating"
                  value={draft.minRating}
                  onChange={(minRating) => setDraft((current) => ({
                    ...current,
                    rating: minRating === null ? current.rating : "rated",
                    minRating,
                  }))}
                />
                <RatingSelect
                  label="Maximum rating"
                  value={draft.maxRating}
                  onChange={(maxRating) => setDraft((current) => ({
                    ...current,
                    rating: maxRating === null ? current.rating : "rated",
                    maxRating,
                  }))}
                />
              </div>
            ) : null}
            {isRangeInvalid ? (
              <p role="alert" className="text-sm text-destructive">Minimum rating cannot exceed the maximum.</p>
            ) : null}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="font-semibold">Calendar</legend>
            <SegmentedControl
              label="Calendar"
              value={draft.calendar}
              onChange={(calendar) => setDraft((current) => ({ ...current, calendar }))}
              options={[
                { value: "all", label: "Any" },
                { value: "eaten", label: "Eaten" },
                { value: "not_eaten", label: "Not eaten" },
              ]}
            />
          </fieldset>

          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
            <span className="font-semibold">Ready to cook</span>
            <Switch
              checked={draft.readyOnly}
              onCheckedChange={(readyOnly) => setDraft((current) => ({ ...current, readyOnly }))}
              aria-label="Only show ready to cook recipes"
            />
          </label>
        </div>

        <div className="mt-6 flex gap-3">
          <Button type="button" variant="secondary" size="lg" onClick={() => setDraft(defaultFeedFilters)}>
            Reset
          </Button>
          <Button
            type="button"
            size="lg"
            className="flex-1"
            onClick={() => {
              onApply(draft);
              onOpenChange(false);
            }}
            disabled={isRangeInvalid}
          >
            Show recipes
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RatingSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <label className="space-y-1.5 text-sm font-medium">
      <span>{label}</span>
      <span className="relative block">
        <select
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
          className="h-12 w-full appearance-none rounded-full border border-input bg-background px-5 pr-11 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">Any</option>
          {ratingOptions.map((rating) => <option key={rating} value={rating}>{rating} stars</option>)}
        </select>
        <Icon icon={ChevronDown} size="sm" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2" />
      </span>
    </label>
  );
}
