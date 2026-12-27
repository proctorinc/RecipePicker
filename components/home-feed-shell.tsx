"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { FeedSearch } from "@/components/feed-search";
import { FeedFilters } from "@/components/feed-filters";
import { FeedLoadError } from "@/components/feed-load-error";
import { HomeFeed } from "@/components/home-feed";
import { FeedPullToRefresh } from "@/components/feed-pull-to-refresh";
import { PageGlow } from "@/components/page-glow";
import { Button } from "@/components/ui/button";
import {
  cacheFeedPage,
  cacheFeedScrollPosition,
  getFeedCacheKey,
  markFeedLeft,
  persistFeed,
  restoreFeed,
  takeHistoryVisit,
} from "@/lib/feed-cache";
import {
  fetchFeedCards,
  fetchFeedPage,
  refreshFeedCards,
  replaceFeedCards,
  selectCardsToRefresh,
} from "@/lib/feed-client";
import {
  appendFeedFilters,
  defaultFeedFilters,
  getFeedFilterSummary,
  hasActiveFeedFilters,
  readFeedFilters,
  type FeedFilters as FeedFiltersValue,
} from "@/lib/feed-filters";
import { canLeadFeed } from "@/lib/feed-layout";
import { cn } from "@/lib/utils";
import type { FeedPinsPage } from "@/types/view-models";

const SEARCH_DEBOUNCE_MS = 350;

type FeedView = { query: string; filters: FeedFiltersValue; page: FeedPinsPage };
type RestoredCards = { cacheKey: string; page: FeedPinsPage; freshIds: Set<string>; scrollY: number };

type HomeFeedShellProps = {
  householdId: string;
  initialPage: FeedPinsPage;
  initialQuery: string;
  initialFilters?: FeedFiltersValue;
  tagId?: string;
  header?: ReactNode;
  canConnectPinterest?: boolean;
};

export function HomeFeedShell({
  householdId,
  initialPage,
  initialQuery,
  initialFilters = defaultFeedFilters,
  tagId,
  header,
  canConnectPinterest = false,
}: HomeFeedShellProps) {
  // The page on screen always stays together with the search that produced it.
  const [view, setView] = useState<FeedView>({
    query: initialQuery.trim(),
    filters: initialFilters,
    page: initialPage,
  });
  const [inputValue, setInputValue] = useState(view.query);
  const [activeFilters, setActiveFilters] = useState(initialFilters);
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [failedSearch, setFailedSearch] = useState<Pick<FeedView, "query" | "filters"> | null>(null);
  const [restoredCards, setRestoredCards] = useState<RestoredCards | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const appliedPageRef = useRef<FeedPinsPage | null>(null);
  const pendingScrollRef = useRef<number | null>(null);
  const cacheKey = getFeedCacheKey({ householdId, tagId, query: view.query, filters: view.filters });
  const filterSummary = getFeedFilterSummary(activeFilters);

  const cancelRequest = useCallback(() => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = null;
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);

  const showView = useCallback((nextView: FeedView) => {
    cancelRequest();
    setView(nextView);
    setInputValue(nextView.query);
    setActiveFilters(nextView.filters);
    setIsSearching(false);
    setFailedSearch(null);
  }, [cancelRequest]);

  const search = useCallback(async (query: string, filters: FeedFiltersValue) => {
    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;
    setIsSearching(true);
    setFailedSearch(null);
    syncUrl(query, filters);

    try {
      const page = await fetchFeedPage({ query, filters, tagId, signal: controller.signal });
      if (!controller.signal.aborted) setView({ query, filters, page });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Unable to load the feed.", error);
      setFailedSearch({ query, filters });
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setIsSearching(false);
      }
    }
  }, [cancelRequest, tagId]);

  useLayoutEffect(() => {
    if (appliedPageRef.current === initialPage) return;
    const isFirstPage = appliedPageRef.current === null;
    appliedPageRef.current = initialPage;
    const isHistoryVisit = takeHistoryVisit();
    const serverView = { query: initialQuery.trim(), filters: initialFilters, page: initialPage };
    const serverKey = getFeedCacheKey({ householdId, tagId, ...serverView });

    if (!isFirstPage) {
      if (serverKey === cacheKey) {
        setView((current) => ({ ...current, page: refreshFeedCards(current.page, initialPage) }));
      } else {
        showView(serverView);
      }
      return;
    }

    // Searching edits the URL in place, so after going back the server data can
    // still be for the search the reader started from.
    const params = new URLSearchParams(window.location.search);
    const query = params.get("q")?.trim() ?? "";
    const filters = readFeedFilters(Object.fromEntries(params));
    const urlKey = getFeedCacheKey({ householdId, tagId, query, filters });
    const restored = restoreFeed(urlKey, isHistoryVisit);
    if (restored) {
      pendingScrollRef.current = restored.scrollY;
      const page = urlKey === serverKey ? refreshFeedCards(restored.page, initialPage) : restored.page;
      showView({ query, filters, page });
      if (initialPage.generatedAt > restored.page.generatedAt) {
        const freshIds = new Set(urlKey === serverKey ? initialPage.items.map((item) => item.recipeId) : []);
        setRestoredCards({ cacheKey: urlKey, page, freshIds, scrollY: restored.scrollY });
      }
    } else if (urlKey !== serverKey) {
      setInputValue(query);
      setActiveFilters(filters);
      void search(query, filters);
    }
  }, [cacheKey, householdId, initialFilters, initialPage, initialQuery, search, showView, tagId]);

  // After going back, the server's first page rarely holds the recipe that was
  // just opened or edited, so the cards around it are fetched once by id.
  useEffect(() => {
    if (!restoredCards) return;
    const { page, freshIds, scrollY } = restoredCards;
    const recipeIds = selectCardsToRefresh(page.items, freshIds, scrollY / document.documentElement.scrollHeight);
    if (recipeIds.length === 0) return;

    const controller = new AbortController();
    fetchFeedCards(recipeIds, controller.signal)
      .then((cards) => {
        if (controller.signal.aborted) return;
        setView((current) => {
          if (getFeedCacheKey({ householdId, tagId, ...current }) !== restoredCards.cacheKey) return current;
          const nextPage = replaceFeedCards(current.page, recipeIds, cards);
          return nextPage === current.page ? current : { ...current, page: nextPage };
        });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error("Unable to refresh the restored recipes.", error);
      });
    return () => controller.abort();
  }, [householdId, restoredCards, tagId]);

  useEffect(() => {
    cacheFeedPage(cacheKey, view.page);
  }, [cacheKey, view.page]);

  useLayoutEffect(() => {
    const top = pendingScrollRef.current;
    if (!top) return;

    const frame = window.requestAnimationFrame(() => {
      pendingScrollRef.current = null;
      window.scrollTo({ top, behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [view]);

  // Layout effects are removed before the next route scrolls to its own top.
  useLayoutEffect(() => {
    function saveScrollPosition() {
      cacheFeedScrollPosition(cacheKey, window.scrollY);
    }

    function saveForDocumentBack() {
      persistFeed(cacheKey);
    }

    saveScrollPosition();
    window.addEventListener("scroll", saveScrollPosition, { passive: true });
    window.addEventListener("pagehide", saveForDocumentBack);

    return () => {
      window.removeEventListener("scroll", saveScrollPosition);
      window.removeEventListener("pagehide", saveForDocumentBack);
      markFeedLeft(cacheKey);
    };
  }, [cacheKey]);

  useEffect(() => {
    return () => {
      // An interrupted first load has to run again if this component is reused.
      if (requestRef.current) appliedPageRef.current = null;
      cancelRequest();
    };
  }, [cancelRequest]);

  const handlePageChange = useCallback((page: FeedPinsPage) => {
    setView((current) => ({ ...current, page }));
  }, []);

  // Follows what the reader asked for, so the lead leaves or returns together with the loading cards.
  const hasLead = !tagId && !failedSearch && !inputValue.trim() && !hasActiveFeedFilters(activeFilters)
    && (isSearching || view.page.items.some(canLeadFeed));
  const glowCard = view.page.items.find((item) => item.imageUrl);

  // A flex column, because the search's and the photo's negative margins must add up instead of collapsing.
  return (
    <div className="flex flex-col">
      <FeedPullToRefresh disabled={isSearching} onRefresh={refreshFeed} />
      {hasLead ? null : <PageGlow imageUrl={glowCard?.imageUrl} color={glowCard?.dominantColor} />}
      {header ? null : <h1 className="sr-only">Recipes</h1>}
      {/* Stays invisible until the cards scroll behind the search. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-[calc(var(--shell-top)-1px)] z-20 h-20 bg-gradient-to-b from-background from-60% to-transparent opacity-0 transition-opacity duration-300 scrolled:opacity-100"
      />
      <div
        className={cn(
          "sticky top-[calc(var(--shell-top)+var(--pinterest-sync-indicator-height))] z-30 mx-auto flex h-[3.25rem] w-full max-w-[35rem] gap-2",
          hasLead ? "-mb-[3.25rem]" : "mb-4 md:mb-6",
        )}
      >
        <div className="min-w-0 flex-1">
          <FeedSearch value={inputValue} onChange={handleSearchChange} isSearching={isSearching} />
        </div>
        <FeedFilters
          filters={activeFilters}
          activeCount={filterSummary.length}
          onApply={handleFiltersApply}
          open={isFilterPanelOpen}
          onOpenChange={setIsFilterPanelOpen}
        />
      </div>
      {header ? <div className="mb-4 md:mb-6">{header}</div> : null}
      {filterSummary.length > 0 ? (
        <div className="-mt-2 mb-2 flex items-center justify-center gap-1 text-sm font-medium text-muted-foreground">
          <p>{filterSummary.join(" · ")}</p>
          <Button type="button" variant="ghost" className="px-3 text-sm text-foreground" onClick={() => handleFiltersApply(defaultFeedFilters)}>
            Clear
          </Button>
        </div>
      ) : null}
      {failedSearch ? (
        <FeedLoadError
          message="Couldn't load recipes."
          onRetry={() => void search(failedSearch.query, failedSearch.filters)}
        />
      ) : (
        <HomeFeed
          page={view.page}
          query={view.query}
          filters={view.filters}
          tagId={tagId}
          isSearching={isSearching}
          hasLead={hasLead}
          onClearSearch={clearSearch}
          onPageChange={handlePageChange}
          canConnectPinterest={canConnectPinterest}
        />
      )}
    </div>
  );

  function handleSearchChange(nextValue: string) {
    cancelRequest();
    setInputValue(nextValue);
    setFailedSearch(null);

    const query = nextValue.trim();
    if (query === view.query && activeFilters === view.filters) {
      setIsSearching(false);
      syncUrl(view.query, view.filters);
      return;
    }

    setIsSearching(true);
    scrollToTop();
    debounceRef.current = window.setTimeout(() => void search(query, activeFilters), SEARCH_DEBOUNCE_MS);
  }

  async function refreshFeed() {
    if (isSearching) return;
    if (failedSearch) return await search(failedSearch.query, failedSearch.filters);

    cancelRequest();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      const page = await fetchFeedPage({
        query: view.query,
        filters: view.filters,
        tagId,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) showView({ ...view, page });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  function handleFiltersApply(nextFilters: FeedFiltersValue) {
    setActiveFilters(nextFilters);
    scrollToTop();
    void search(inputValue.trim(), nextFilters);
  }

  function clearSearch() {
    setInputValue("");
    setActiveFilters(defaultFeedFilters);
    scrollToTop();
    void search("", defaultFeedFilters);
  }
}

/** New results start at the top. The search itself is sticky, so it stays in place. */
function scrollToTop() {
  window.scrollTo({ top: 0, behavior: "instant" });
}

function syncUrl(query: string, filters: FeedFiltersValue) {
  const url = new URL(window.location.href);

  if (query) {
    url.searchParams.set("q", query);
  } else {
    url.searchParams.delete("q");
  }
  for (const key of ["rating", "minRating", "maxRating", "calendar", "ready"]) {
    url.searchParams.delete(key);
  }
  appendFeedFilters(url.searchParams, filters);

  const nextHref = `${url.pathname}${url.search}${url.hash}`;
  const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  if (nextHref !== currentHref) {
    window.history.replaceState(window.history.state, "", nextHref);
  }
}
