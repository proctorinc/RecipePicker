"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Plus } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { FeedLoadError } from "@/components/feed-load-error";
import {
  FeedCardSkeleton,
  FeedCardsSkeleton,
} from "@/components/loading-skeletons";
import { PinCard } from "@/components/pin-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { appendFeedPage, fetchFeedPage } from "@/lib/feed-client";
import { hasActiveFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import {
  buildFeedColumns,
  buildFeedLoadingSkeletons,
  getFeedColumnCount,
  getFeedPrefetchTriggerIndex,
} from "@/lib/feed-layout";
import type { FeedPinsPage } from "@/types/view-models";

type HomeFeedProps = {
  page: FeedPinsPage;
  query: string;
  filters: FeedFilters;
  tagId?: string;
  isSearching?: boolean;
  onPageChange: (page: FeedPinsPage) => void;
  canConnectPinterest: boolean;
};

export function HomeFeed({
  page,
  query,
  filters,
  tagId,
  isSearching = false,
  onPageChange,
  canConnectPinterest,
}: HomeFeedProps) {
  const { items, hasMore } = page;
  const columnCount = useSyncExternalStore(subscribeToResize, getColumnCount, getServerColumnCount);
  const columns = useMemo(() => buildFeedColumns(items, columnCount), [columnCount, items]);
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
    return <FeedCardsSkeleton />;
  }

  if (items.length === 0 && !tagId && !query && !hasActiveFeedFilters(filters)) {
    return <EmptyLibrary canConnectPinterest={canConnectPinterest} />;
  }

  if (items.length === 0) {
    return (
      <Card className="border-dashed border-white/80 bg-white/70">
        <CardContent className="py-12 text-center text-muted-foreground">
          No recipes matched this search or filter. Try broadening your search
          or clearing a filter.
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <section className="grid grid-cols-2 items-start gap-2 pb-10 md:grid-cols-3 md:gap-5 lg:grid-cols-4">
        {columns.map((column, columnIndex) => (
          <div key={columnIndex} className="flex flex-col gap-2 md:gap-5">
            {column.items.map((card, index) => (
              <div key={card.recipeId} ref={getCardPrefetchRef(card.recipeId)}>
                <PinCard
                  card={card}
                  priority={columnIndex < 2 && index < 2}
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
        <FeedLoadError message="Couldn't load more recipes." onRetry={() => void loadMore()} />
      ) : null}

      {hasMore ? <div ref={endSentinelRef} className="h-px w-full" /> : null}

      {!hasMore ? (
        <p className="pb-10 text-center text-sm text-muted-foreground">
          You&apos;re all caught up.
        </p>
      ) : null}
    </>
  );

  function getCardPrefetchRef(recipeId: string) {
    if (!hasMore) {
      return undefined;
    }

    const triggerIndex = getFeedPrefetchTriggerIndex(items.length, lastBatchSize);
    const triggerRecipeId = items[triggerIndex]?.recipeId;

    return triggerRecipeId === recipeId ? prefetchSentinelRef : undefined;
  }
}

function EmptyLibrary({ canConnectPinterest }: { canConnectPinterest: boolean }) {
  return (
    <Card className="border-dashed border-white/80 bg-white/70">
      <CardContent className="flex flex-col items-center gap-4 px-6 py-12 text-center">
        <div className="space-y-2">
          <h1 className="font-[family-name:var(--font-serif)] text-3xl font-semibold">Welcome to your kitchen</h1>
          <p className="text-muted-foreground">Paste links to recipes you like and we&apos;ll save them here.</p>
        </div>
        <Button asChild>
          <AppTransitionLink href="/recipe/new" pendingClassName="opacity-75">
            <Icon icon={Plus} size="sm" />
            Add recipes
          </AppTransitionLink>
        </Button>
        {canConnectPinterest ? (
          <AppTransitionLink
            href="/settings/pinterest"
            className="rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            or connect Pinterest
          </AppTransitionLink>
        ) : null}
      </CardContent>
    </Card>
  );
}

function subscribeToResize(onResize: () => void) {
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}

function getColumnCount() {
  return getFeedColumnCount(window.innerWidth);
}

function getServerColumnCount() {
  return 2;
}
