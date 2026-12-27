"use client";

import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { FeedLead } from "@/components/feed-lead";
import { FeedLoadError } from "@/components/feed-load-error";
import {
  FeedCardSkeleton,
  FeedCardsSkeleton,
  FeedLeadSkeleton,
} from "@/components/loading-skeletons";
import { PinCard } from "@/components/pin-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { appendFeedPage, fetchFeedPage } from "@/lib/feed-client";
import { hasActiveFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import {
  buildFeedColumns,
  buildFeedLoadingSkeletons,
  getFeedColumnCount,
  getFeedPrefetchTriggerIndex,
  splitFeedLead,
} from "@/lib/feed-layout";
import { cn } from "@/lib/utils";
import type { FeedPinsPage } from "@/types/view-models";

const GRID_BELOW_LEAD_CLASS = "mt-2.5 md:mt-5";
const PHONE_COLUMN_COUNT = 2;
const FIRST_SCREEN_CARDS = 8;

type HomeFeedProps = {
  page: FeedPinsPage;
  query: string;
  filters: FeedFilters;
  tagId?: string;
  isSearching?: boolean;
  /** Shows the first recipe as a full-width photo above the grid. */
  hasLead?: boolean;
  onClearSearch: () => void;
  onPageChange: (page: FeedPinsPage) => void;
  canConnectPinterest: boolean;
};

export function HomeFeed({
  page,
  query,
  filters,
  tagId,
  isSearching = false,
  hasLead = false,
  onClearSearch,
  onPageChange,
  canConnectPinterest,
}: HomeFeedProps) {
  const { items, hasMore } = page;
  const measuredColumnCount = useSyncExternalStore(subscribeToResize, getColumnCount, getServerColumnCount);
  const columnCount = measuredColumnCount ?? PHONE_COLUMN_COUNT;
  const { lead, gridItems } = useMemo(() => splitFeedLead(items, hasLead), [hasLead, items]);
  const columns = useMemo(() => buildFeedColumns(gridItems, columnCount), [columnCount, gridItems]);
  const cardIndexes = useMemo(() => new Map(gridItems.map((item, index) => [item.recipeId, index])), [gridItems]);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [lastBatchSize, setLastBatchSize] = useState(items.length);
  const prefetchSentinelRef = useRef<HTMLDivElement | null>(null);
  const endSentinelRef = useRef<HTMLDivElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const loadingSkeletons = buildFeedLoadingSkeletons(columnCount);

  // Once the shown page changes, a pending "load more" belongs to another feed.
  useEffect(() => {
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
      setIsLoadingMore(false);
      setHasLoadError(false);
    };
  }, [isSearching, page]);

  const loadMore = useCallback(async () => {
    if (requestRef.current || isSearching || !page.hasMore) return;

    const controller = new AbortController();
    requestRef.current = controller;
    setIsLoadingMore(true);
    setHasLoadError(false);

    try {
      const nextPage = await fetchFeedPage({
        query,
        filters,
        tagId,
        cursor: page.nextCursor,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setLastBatchSize(nextPage.items.length);
      onPageChange(appendFeedPage(page, nextPage));
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Unable to load more recipes.", error);
      setHasLoadError(true);
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setIsLoadingMore(false);
      }
    }
  }, [filters, isSearching, onPageChange, page, query, tagId]);

  useEffect(() => {
    if (!hasMore || hasLoadError || isSearching) return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    });
    for (const sentinel of [prefetchSentinelRef.current, endSentinelRef.current]) {
      if (sentinel) observer.observe(sentinel);
    }

    return () => observer.disconnect();
  }, [columnCount, hasLoadError, hasMore, isSearching, loadMore]);

  if (isSearching) {
    return (
      <>
        {hasLead ? <FeedLeadSkeleton /> : null}
        <div className={hasLead ? GRID_BELOW_LEAD_CLASS : undefined}>
          <FeedCardsSkeleton />
        </div>
      </>
    );
  }

  if (items.length === 0) {
    return (
      <FeedEmptyState
        isFiltered={query !== "" || hasActiveFeedFilters(filters)}
        isCollection={tagId !== undefined}
        canConnectPinterest={canConnectPinterest}
        onClearSearch={onClearSearch}
      />
    );
  }

  return (
    <>
      {lead ? <FeedLead key={lead.recipeId} card={lead} /> : null}
      {/* Wider screens wait for their real column count, then the cards rise in together. */}
      <section
        key={columnCount}
        className={cn(
          "grid grid-cols-2 items-start gap-2.5 pb-10 md:grid-cols-3 md:gap-5 lg:grid-cols-4",
          lead && GRID_BELOW_LEAD_CLASS,
          measuredColumnCount === null && "md:invisible",
        )}
      >
        {columns.map((column, columnIndex) => (
          <div key={columnIndex} className="flex min-w-0 flex-col gap-2.5 md:gap-5">
            {column.items.map((card, index) => (
              <div
                key={card.recipeId}
                ref={getCardPrefetchRef(card.recipeId)}
                {...getEntrance(cardIndexes.get(card.recipeId) ?? 0)}
              >
                <PinCard
                  card={card}
                  priority={columnIndex < 2 && index < (lead ? 1 : 2)}
                />
              </div>
            ))}
            {isLoadingMore
              ? loadingSkeletons[columnIndex]?.map((skeleton) => (
                  <FeedCardSkeleton
                    key={skeleton.id}
                    aspectVariant={skeleton.aspectVariant}
                    animationDelayMs={columnIndex * 120}
                  />
                ))
              : null}
          </div>
        ))}
      </section>

      {hasLoadError ? (
        <div className="pb-10">
          <FeedLoadError message="Couldn't load more recipes." onRetry={() => void loadMore()} />
        </div>
      ) : null}

      {hasMore ? <div ref={endSentinelRef} className="h-px w-full" /> : null}

      {!hasMore ? (
        <p className="pb-10 text-center text-muted-foreground">
          You&apos;re all caught up.
        </p>
      ) : null}
    </>
  );

  function getCardPrefetchRef(recipeId: string) {
    if (!hasMore) {
      return undefined;
    }

    const triggerIndex = getFeedPrefetchTriggerIndex(gridItems.length, lastBatchSize);
    const triggerRecipeId = gridItems[triggerIndex]?.recipeId;

    return triggerRecipeId === recipeId ? prefetchSentinelRef : undefined;
  }
}

/** Only the first screen rises in; cards loaded further down are simply there. */
function getEntrance(index: number) {
  return index < FIRST_SCREEN_CARDS
    ? { className: "animate-rise stagger", style: { "--i": index } as CSSProperties }
    : {};
}

function FeedEmptyState({ isFiltered, isCollection, canConnectPinterest, onClearSearch }: {
  isFiltered: boolean;
  isCollection: boolean;
  canConnectPinterest: boolean;
  onClearSearch: () => void;
}) {
  if (isFiltered) {
    return (
      <EmptyCard title="No recipes found" text="Try another search or clear the filters.">
        <Button type="button" onClick={onClearSearch}>Show all recipes</Button>
      </EmptyCard>
    );
  }

  if (isCollection) {
    return <EmptyCard title="Nothing here yet" text="Add this collection to a recipe to see it here." />;
  }

  return (
    <EmptyCard title="Welcome to your kitchen" text="Paste links to recipes you like and we'll save them here.">
      <Button asChild>
        <AppTransitionLink href="/recipe/new">Add recipes</AppTransitionLink>
      </Button>
      {canConnectPinterest ? (
        <AppTransitionLink
          href="/settings/pinterest"
          className="mt-2 flex min-h-11 items-center rounded-full px-4 text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          or connect Pinterest
        </AppTransitionLink>
      ) : null}
    </EmptyCard>
  );
}

function EmptyCard({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <Card className="flex animate-rise flex-col items-center px-6 py-12 text-center">
      <h2 className="text-2xl font-bold">{title}</h2>
      <p className="mt-1.5 text-muted-foreground">{text}</p>
      {children ? <div className="mt-5 flex flex-col items-center">{children}</div> : null}
    </Card>
  );
}

function subscribeToResize(onResize: () => void) {
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}

function getColumnCount(): number | null {
  return getFeedColumnCount(window.innerWidth);
}

function getServerColumnCount() {
  return null;
}
