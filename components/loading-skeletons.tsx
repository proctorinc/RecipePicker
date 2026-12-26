import { Soup } from "lucide-react";
import type { CSSProperties } from "react";

import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import {
  FEED_LEAD_CLASS,
  getFeedCardAspectClassFromVariant,
  type FeedCardAspectVariant,
} from "@/lib/feed-layout";
import { cn } from "@/lib/utils";

/** Shape and size come from `className`. */
export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return <div style={style} className={cn("animate-pulse bg-secondary", className)} />;
}

export function FeedPageSkeleton() {
  return (
    <div className="flex flex-col">
      {/* Same place and size as the search in HomeFeedShell. */}
      <div className="z-10 mx-auto -mb-[3.25rem] flex h-[3.25rem] w-full max-w-[35rem] gap-2">
        <div className="flex-1 rounded-full bg-card shadow-control" />
        <div className="w-[3.25rem] rounded-full bg-card shadow-control" />
      </div>
      <FeedLeadSkeleton />
      <div className="mt-2.5 md:mt-5">
        <FeedCardsSkeleton />
      </div>
    </div>
  );
}

export function FeedLeadSkeleton() {
  return (
    <div className="bleed">
      <div className={cn(FEED_LEAD_CLASS, "relative")}>
        <Skeleton className="absolute inset-0" />
        <div className="scrim-melt absolute inset-0" />
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-[76rem] space-y-3 px-5 pb-6 md:px-6 md:pb-10 lg:px-8">
          <div className="h-11 w-3/4 max-w-md rounded-full bg-background/70 dark:bg-secondary" />
          <div className="h-11 w-1/2 max-w-xs rounded-full bg-background/70 dark:bg-secondary" />
        </div>
      </div>
    </div>
  );
}

export function FeedCardsSkeleton() {
  return (
    <div className="animate-fade">
      <div className="md:hidden">{renderFeedSkeletonColumns(2)}</div>
      <div className="hidden md:block lg:hidden">
        {renderFeedSkeletonColumns(3)}
      </div>
      <div className="hidden lg:block">{renderFeedSkeletonColumns(4)}</div>
    </div>
  );
}

export function AppLoadingScreen() {
  return (
    <div role="status" className="flex min-h-[80svh] animate-fade flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="flex size-16 animate-pulse items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Icon icon={Soup} size="xl" />
      </span>
      <p className="text-muted-foreground">Loading…</p>
    </div>
  );
}

export function FeedCardSkeleton({
  aspectVariant,
  animationDelayMs = 0,
}: {
  aspectVariant: FeedCardAspectVariant;
  animationDelayMs?: number;
}) {
  return (
    <Skeleton
      style={{ animationDelay: `${animationDelayMs}ms` }}
      className={cn("w-full rounded-panel", getFeedCardAspectClassFromVariant(aspectVariant))}
    />
  );
}

function renderFeedSkeletonColumns(columnCount: number) {
  return (
    <div
      className="grid items-start gap-2.5 pb-10 md:gap-5"
      style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: columnCount }, (_unused, columnIndex) => (
        <FeedSkeletonColumn
          key={columnIndex}
          columnIndex={columnIndex}
          columnCount={columnCount}
        />
      ))}
    </div>
  );
}

function FeedSkeletonColumn({
  columnIndex,
  columnCount,
}: {
  columnIndex: number;
  columnCount: number;
}) {
  const cards: FeedCardAspectVariant[] = [
    columnIndex % 3 === 0 ? "taller" : "tall",
    columnIndex % 2 === 0 ? "square" : "taller",
    columnIndex % 2 === 0 ? "tall" : "square",
    columnIndex % 3 === 1 ? "taller" : "tall",
    "square",
  ];

  return (
    <div className="flex flex-col gap-2.5 md:gap-5">
      {cards.map((aspectVariant, rowIndex) => (
        <FeedCardSkeleton
          key={`${aspectVariant}-${rowIndex}`}
          aspectVariant={aspectVariant}
          animationDelayMs={(rowIndex * columnCount + columnIndex) * 120}
        />
      ))}
    </div>
  );
}

export function HistoryPageSkeleton() {
  return (
    <div className="flex flex-col gap-2.5 md:gap-5">
      <Card className="p-4 md:p-6">
        <div className="mb-5 flex items-center justify-between gap-3 px-1">
          <Skeleton className="h-9 w-44 rounded-full" />
          <div className="flex gap-1.5">
            <Skeleton className="size-11 rounded-full" />
            <Skeleton className="size-11 rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1 md:gap-2">
          {Array.from({ length: 35 }, (_unused, index) => (
            <Skeleton key={index} className="aspect-[9/10] rounded-tile md:aspect-square" />
          ))}
        </div>
      </Card>
      <Skeleton className="h-[6.75rem] rounded-panel" />
      <Skeleton className="h-[6.75rem] rounded-panel" />
    </div>
  );
}

export function SettingsPageSkeleton() {
  return (
    <div className="space-y-2.5 md:space-y-5">
      <Skeleton className="h-52 rounded-panel" />
      <Skeleton className="h-72 rounded-panel" />
    </div>
  );
}
