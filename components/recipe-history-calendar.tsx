"use client";

import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check, ChevronLeft, ChevronRight, Plus, ShoppingCart } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { AddMealDialog, formatDayPart } from "@/components/add-meal-dialog";
import { useAppRouteTransition } from "@/components/app-route-transition";
import { AppTransitionLink } from "@/components/app-transition-link";
import { HistoryEventDeleteButton } from "@/components/history-event-delete-button";
import { PageGlow } from "@/components/page-glow";
import { RatingPill } from "@/components/rating-pill";
import { RecipeCollage } from "@/components/recipe-collage";
import { RecipeImage } from "@/components/recipe-image";
import { RecipeReviewDialog } from "@/components/recipe-review-dialog";
import { ReviewDeleteButton } from "@/components/review-delete-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { createRecipeEventsAction, createShoppingCartAction } from "@/lib/actions/operations";
import { cn, expandDayRange, formatDay, formatRatingValue } from "@/lib/utils";
import type {
  RecipeHistoryDayView,
  RecipeHistoryEventView,
  RecipeHistoryPageView,
  RecipeHistoryRecipeOption,
} from "@/types/view-models";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ADD_MEAL_DAY_COUNT = 14;
const MAX_MEALS_TO_REVIEW = 4;

type ReviewDialogTarget = {
  eventId: string | null;
  recipeId: string;
  recipeTitle: string;
  date: string | null;
  dismissLabel?: string;
};

export function RecipeHistoryCalendar({
  history,
  fromRecipe = false,
  initialCartSelection = false,
}: {
  history: RecipeHistoryPageView;
  fromRecipe?: boolean;
  initialCartSelection?: boolean;
}) {
  // Open flags are separate so a closing sheet keeps its content.
  const [dayDialogDate, setDayDialogDate] = useState<string | null>(null);
  const [isDayDialogOpen, setIsDayDialogOpen] = useState(false);
  const [picker, setPicker] = useState<{ mode: "add" | "change"; date: string | null }>({ mode: "add", date: null });
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<ReviewDialogTarget | null>(
    null,
  );
  const [editingReview, setEditingReview] =
    useState<RecipeHistoryEventView | null>(null);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [cartSelectionMode, setCartSelectionMode] = useState(initialCartSelection);
  const [cartRangeStart, setCartRangeStart] = useState<string | null>(null);
  const [cartRangeEnd, setCartRangeEnd] = useState<string | null>(null);
  const isCreatingCartRef = useRef(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const { startNavigation, pendingHref } = useAppRouteTransition();
  const gridRef = useMonthSlide(history.month);
  const isSelectionMode = Boolean(history.selectedRecipe);
  const postCreateHistoryHref = history.selectedRecipe
    ? `/history?month=${encodeURIComponent(history.month)}&recipeId=${encodeURIComponent(history.selectedRecipe.recipeId)}${fromRecipe ? "&from=recipe" : ""}`
    : `/history?month=${encodeURIComponent(history.month)}`;
  const selectedDay = history.days.find((entry) => entry.date === dayDialogDate) ?? null;
  const selectedDatesSorted = useMemo(
    () => [...selectedDates].sort((left, right) => left.localeCompare(right)),
    [selectedDates],
  );
  const selectedDateSet = useMemo(
    () => new Set(selectedDates),
    [selectedDates],
  );
  const cartSelectedDateSet = useMemo(
    () => new Set(cartRangeStart ? expandDayRange(cartRangeStart, cartRangeEnd ?? cartRangeStart) : []),
    [cartRangeStart, cartRangeEnd],
  );
  const selectedRecipe = history.selectedRecipe;

  useEffect(() => {
    setSelectedDates([]);
  }, [history.month, history.selectedRecipe?.recipeId]);

  useEffect(() => { setCartSelectionMode(initialCartSelection); setCartRangeStart(null); setCartRangeEnd(null); }, [initialCartSelection]);

  useEffect(() => {
    if (!isSelectionMode) {
      return;
    }

    setIsDayDialogOpen(false);
  }, [isSelectionMode]);

  const { upcoming, toReview, glowImageUrl } = useMemo(() => pickMeals(history), [history]);
  const addMeal = useMemo(() => getAddMealDays(history, picker.date), [history, picker.date]);
  const selectionCount = selectedDatesSorted.length;

  function openDay(day: RecipeHistoryDayView) {
    if (cartSelectionMode) {
      if (isPending) return;
      if (cartRangeStart) setCartRangeEnd(day.date);
      else setCartRangeStart(day.date);
      return;
    }
    if (isSelectionMode) {
      toggleSelectedDate(day.date);
      return;
    }

    if (day.events.length === 0) {
      openPicker("add", day.date);
      return;
    }
    setDayDialogDate(day.date);
    setIsDayDialogOpen(true);
  }

  function openPicker(mode: "add" | "change", date: string | null) {
    setPicker({ mode, date });
    setIsPickerOpen(true);
  }

  function createCart() {
    if (!cartRangeStart || isCreatingCartRef.current) return;
    isCreatingCartRef.current = true;
    const data = new FormData();
    data.set("startDate", cartRangeStart);
    data.set("endDate", cartRangeEnd ?? cartRangeStart);
    startTransition(async () => {
      try {
        const result = await createShoppingCartAction({ status: "idle", message: "" }, data);
        if (result.status === "success") {
          startNavigation("/shopping-cart");
          router.push("/shopping-cart");
        } else {
          toast.error(result.message);
        }
      } catch {
        toast.error("Couldn't make the list. Check your connection and try again.");
      } finally {
        isCreatingCartRef.current = false;
      }
    });
  }

  function cancelCartSelection() {
    setCartSelectionMode(false);
    setCartRangeStart(null);
    setCartRangeEnd(null);
    router.replace(`/history?month=${encodeURIComponent(history.month)}`);
  }

  function toggleSelectedDate(date: string) {
    setSelectedDates((current) =>
      current.includes(date)
        ? current.filter((entry) => entry !== date)
        : [...current, date],
    );
  }

  function handleEventDeleteSuccess() {
    setReviewTarget(null);
    setEditingReview(null);
    setIsDayDialogOpen(false);
  }

  function buildHistoryHref(month: string) {
    const cartParams = cartSelectionMode ? "&cart=select" : "";
    return history.selectedRecipe
      ? `/history?month=${encodeURIComponent(month)}&recipeId=${encodeURIComponent(history.selectedRecipe.recipeId)}${fromRecipe ? "&from=recipe" : ""}${cartParams}`
      : `/history?month=${encodeURIComponent(month)}${cartParams}`;
  }

  function buildRecipeHref(recipeId: string) {
    if (history.selectedRecipe?.recipeId !== recipeId) {
      return `/recipe/${encodeURIComponent(recipeId)}`;
    }

    return `/recipe/${encodeURIComponent(recipeId)}?reviewRecipeId=${encodeURIComponent(recipeId)}&historyMonth=${encodeURIComponent(history.month)}`;
  }

  /** Asks for a review when the first day is `reviewUntil` or earlier. */
  function createEvents(recipe: RecipeHistoryRecipeOption, dates: string[], nextHref: string, reviewUntil: string) {
    if (dates.length === 0) return;

    startTransition(async () => {
      const formData = new FormData();
      formData.set("recipeId", recipe.recipeId);
      formData.set("dates", JSON.stringify(dates));

      const result = await createRecipeEventsAction(
        { status: "idle", message: "" },
        formData,
      ).catch(() => null);

      if (!result) {
        toast.error("Couldn't add that meal. Check your connection and try again.");
        return;
      }

      if (result.status === "success") {
        toast.success(result.message);
        setSelectedDates([]);
        setIsPickerOpen(false);
        startNavigation(nextHref);
        router.replace(nextHref, { scroll: false });

        const firstEventId =
          typeof result.data?.firstEventId === "string"
            ? result.data.firstEventId
            : null;
        const firstEventDate =
          typeof result.data?.firstEventDate === "string"
            ? result.data.firstEventDate
            : null;

        if (firstEventId && firstEventDate && firstEventDate <= reviewUntil) {
          setIsDayDialogOpen(false);
          setReviewTarget({
            eventId: firstEventId,
            recipeId: recipe.recipeId,
            recipeTitle: recipe.recipeTitle,
            date: firstEventDate,
            dismissLabel: "Skip review",
          });
          return;
        }

        setReviewTarget(null);
        return;
      }

      toast.error(result.message);
    });
  }

  function buildRecipeSelectionHref(recipeId: string) {
    return `/history?month=${encodeURIComponent(history.month)}&recipeId=${encodeURIComponent(recipeId)}${fromRecipe ? "&from=recipe" : ""}`;
  }

  function cancelRecipeSelection() {
    const href = `/history?month=${encodeURIComponent(history.month)}`;
    startNavigation(href);
    router.replace(href);
  }

  function selectRecipe(recipe: RecipeHistoryRecipeOption) {
    setSelectedDates([]);
    setIsPickerOpen(false);
    const href = buildRecipeSelectionHref(recipe.recipeId);
    startNavigation(href);
    router.replace(href);
  }

  function startCartSelection() {
    const href = `/history?month=${encodeURIComponent(history.month)}&cart=select`;
    startNavigation(href);
    router.push(href, { scroll: false });
  }

  function reviewEvent(event: RecipeHistoryEventView) {
    setReviewTarget({
      eventId: event.eventId,
      recipeId: event.recipeId,
      recipeTitle: event.recipeTitle,
      date: event.date,
    });
  }

  const isChoosingDays = isSelectionMode || cartSelectionMode;
  const actions = (
    <>
      <Button type="button" size="lg" className="md:h-12" onClick={() => openPicker("add", null)}>
        <Icon icon={Plus} size="md" />
        Add a meal
      </Button>
      <Button type="button" size="lg" variant="secondary" className="md:h-12" onClick={startCartSelection}>
        <Icon icon={ShoppingCart} size="md" />
        Make a shopping list
      </Button>
    </>
  );

  return (
    <>
      <PageGlow key={glowImageUrl} imageUrl={glowImageUrl} />
      <header className="contents items-center justify-between gap-6 px-1.5 pt-6 md:flex md:animate-rise">
        <h1 className="sr-only text-5xl font-bold leading-[1.08] md:not-sr-only">Calendar</h1>
        {isChoosingDays ? null : <div className="hidden gap-3 md:flex">{actions}</div>}
      </header>

      {isSelectionMode && selectedRecipe ? (
        <SelectionBar
          media={
            <AppTransitionLink
              href={buildRecipeHref(selectedRecipe.recipeId)}
              aria-label={selectedRecipe.recipeTitle}
              className="relative size-14 shrink-0 overflow-hidden rounded-tile bg-secondary"
            >
              {selectedRecipe.recipeImageUrl ? (
                <RecipeImage
                  src={selectedRecipe.recipeImageUrl}
                  previewSrc={selectedRecipe.recipePreviewImageUrl}
                  alt=""
                  fill
                  className="object-cover"
                  sizes="112px"
                />
              ) : null}
            </AppTransitionLink>
          }
          title={selectedRecipe.recipeTitle}
          status={selectionCount === 0 ? "Choose one or more days" : `${formatDayCount(selectionCount)} selected`}
        >
          <Button type="button" variant="ghost" onClick={cancelRecipeSelection} disabled={isPending}>
            Cancel
          </Button>
          <Button type="button" variant="secondary" className="hidden md:inline-flex" onClick={() => openPicker("change", null)} disabled={isPending}>
            Change recipe
          </Button>
          <Button
            type="button"
            className="flex-1 md:flex-none"
            disabled={isPending || selectionCount === 0}
            onClick={() => createEvents(selectedRecipe, selectedDatesSorted, postCreateHistoryHref, history.today)}
          >
            <Icon icon={Plus} size="md" />
            {isPending ? "Adding…" : selectionCount > 0 ? `Add to ${formatDayCount(selectionCount)}` : "Add meal"}
          </Button>
        </SelectionBar>
      ) : null}
      {cartSelectionMode && !isSelectionMode ? (
        <SelectionBar
          title="Shopping list"
          status={!cartRangeStart ? "Choose the first day" : cartRangeEnd ? `${formatDayCount(cartSelectedDateSet.size)} selected` : "Choose the last day"}
        >
          <Button
            type="button"
            variant="ghost"
            disabled={isPending}
            onClick={() => {
              if (cartRangeStart) {
                setCartRangeStart(null);
                setCartRangeEnd(null);
              } else cancelCartSelection();
            }}
          >
            {cartRangeStart ? "Start over" : "Cancel"}
          </Button>
          {cartRangeStart ? (
            <Button type="button" className="flex-1 md:flex-none" disabled={isPending} onClick={createCart}>
              {isPending ? "Making your list…" : "Make list"}
            </Button>
          ) : (
            <Button asChild variant="secondary" className="flex-1 md:flex-none">
              <AppTransitionLink href="/shopping-cart">Back to list</AppTransitionLink>
            </Button>
          )}
        </SelectionBar>
      ) : null}

      <div className={cn("grid items-start gap-2.5 md:gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]", isChoosingDays && "pb-20 md:pb-0")}>
        <Card className="animate-rise p-4 md:p-6">
          <div className="mb-3 flex items-center justify-between gap-3 pl-1">
            <h2 aria-live="polite" className="min-w-0 text-[2.125rem] font-bold leading-[1.08] max-[349px]:text-2xl md:text-4xl">
              {formatDayPart(`${history.month}-01`, { month: "long" })}
              {history.month.slice(0, 4) !== history.today.slice(0, 4) ? (
                <span className="ml-2 text-lg font-medium text-muted-foreground">{history.month.slice(0, 4)}</span>
              ) : null}
            </h2>
            <div className="flex shrink-0 gap-1.5">
              <Button asChild variant="secondary" size="icon">
                <AppTransitionLink href={buildHistoryHref(history.previousMonth)} scroll={false} aria-label={`Previous month, ${history.monthLabel}`}>
                  <Icon icon={ChevronLeft} size="md" />
                </AppTransitionLink>
              </Button>
              <Button asChild variant="secondary" size="icon">
                <AppTransitionLink href={buildHistoryHref(history.nextMonth)} scroll={false} aria-label={`Next month, ${history.monthLabel}`}>
                  <Icon icon={ChevronRight} size="md" />
                </AppTransitionLink>
              </Button>
            </div>
          </div>

          <div aria-hidden="true" className="grid grid-cols-7 gap-1 pb-1.5 text-center text-[0.8125rem] font-semibold text-muted-foreground md:gap-2">
            {WEEKDAY_LABELS.map((label) => (
              <div key={label}>
                {label.slice(0, 1)}
                <span className="hidden md:inline">{label.slice(1)}</span>
              </div>
            ))}
          </div>

          <div
            className={cn("transition-opacity duration-200", pendingHref?.startsWith("/history?month=") && !pendingHref.startsWith(buildHistoryHref(history.month)) && "opacity-50")}
          >
            <div ref={gridRef} className="grid grid-cols-7 gap-1 md:gap-2">
              {history.days.map((day) => (
                <DayTile
                  key={day.date}
                  day={day}
                  isToday={day.date === history.today}
                  isSelected={isChoosingDays ? (isSelectionMode ? selectedDateSet : cartSelectedDateSet).has(day.date) : undefined}
                  onClick={() => openDay(day)}
                />
              ))}
            </div>
          </div>
        </Card>

        <div className={cn("grid gap-6 md:gap-7", isChoosingDays && "hidden lg:grid")}>
          <div className="grid animate-rise gap-2.5 stagger md:hidden" style={{ "--i": 1 } as CSSProperties}>
            {actions}
          </div>
          <MealList title="Coming up" events={upcoming} today={history.today} buildHref={buildRecipeHref} onReview={reviewEvent} />
          <MealList title="To review" events={toReview} today={history.today} buildHref={buildRecipeHref} onReview={reviewEvent} />
        </div>
      </div>

      <Dialog
        open={isDayDialogOpen && !isSelectionMode && selectedDay !== null}
        onOpenChange={(open) => {
          if (!open) setIsDayDialogOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selectedDay ? formatDayPart(selectedDay.date, { weekday: "long", month: "long", day: "numeric" }) : "Meals"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {selectedDay?.isFuture ? "Meals planned for this day." : "Meals on this day."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 pt-4">
            {selectedDay?.events.map((event) => (
              <DayMeal
                key={event.eventId}
                event={event}
                href={buildRecipeHref(event.recipeId)}
                onReview={() => reviewEvent(event)}
                onEditReview={() => setEditingReview(event)}
                onRemoved={handleEventDeleteSuccess}
              />
            ))}
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              onClick={() => {
                openPicker("add", dayDialogDate);
                setIsDayDialogOpen(false);
              }}
            >
              <Icon icon={Plus} size="md" />
              Add another meal
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AddMealDialog
        open={isPickerOpen}
        onOpenChange={(open) => {
          if (!open) setIsPickerOpen(false);
        }}
        days={picker.mode === "change" ? [] : addMeal.days}
        initialDate={addMeal.initialDate}
        today={history.today}
        isPending={isPending}
        // Today's meal may not be eaten yet, so only earlier days ask for a review.
        onAdd={(recipe, dates) => createEvents(recipe, dates, `/history?month=${dates[0]!.slice(0, 7)}`, addDays(history.today, -1))}
        onPickOnCalendar={selectRecipe}
      />

      <RecipeReviewDialog
        open={Boolean(reviewTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setReviewTarget(null);
          }
        }}
        recipeId={reviewTarget?.recipeId ?? ""}
        recipeTitle={reviewTarget?.recipeTitle ?? ""}
        eventId={reviewTarget?.eventId ?? null}
        initialEatenOn={reviewTarget?.date ?? null}
        allowDateEditing={false}
        dismissLabel={reviewTarget?.dismissLabel ?? "Cancel"}
      />

      <RecipeReviewDialog
        open={Boolean(editingReview?.review)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingReview(null);
          }
        }}
        recipeId={editingReview?.recipeId ?? ""}
        recipeTitle={editingReview?.recipeTitle ?? ""}
        review={editingReview?.review ?? null}
        eventId={editingReview?.eventId ?? null}
        initialEatenOn={editingReview?.date ?? null}
        allowDateEditing={false}
      />
    </>
  );
}

function DayTile({
  day,
  isToday,
  isSelected,
  onClick,
}: {
  day: RecipeHistoryDayView;
  isToday: boolean;
  /** Undefined while days are opened rather than chosen. */
  isSelected: boolean | undefined;
  onClick: () => void;
}) {
  const hasMeals = day.events.length > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${formatDay(day.date)}, ${hasMeals ? `${day.events.length} ${day.events.length === 1 ? "meal" : "meals"}` : "no meals"}`}
      aria-current={isToday ? "date" : undefined}
      aria-pressed={isSelected}
      className={cn(
        "press group relative aspect-[44/50] w-full overflow-hidden rounded-tile text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card md:aspect-[5/4]",
        day.inCurrentMonth ? "bg-secondary" : "text-muted-foreground",
        day.inCurrentMonth && !hasMeals && "hover:bg-input/60",
      )}
    >
      {hasMeals ? (
        <>
          <RecipeCollage
            recipes={day.events.map((event) => ({
              recipeId: event.eventId,
              imageUrl: event.recipeImageUrl,
              previewImageUrl: event.recipePreviewImageUrl,
              dominantColor: null,
            }))}
            sizes="220px"
            className={cn("gap-0.5 bg-card", !day.inCurrentMonth && "opacity-60")}
          />
          <span aria-hidden="true" className="scrim-top absolute inset-x-0 top-0 h-3/4" />
        </>
      ) : null}
      <span className={cn("absolute left-2 top-1.5 text-[0.8125rem] font-bold leading-none md:left-3 md:top-3 md:text-base md:leading-none", hasMeals && "text-white")}>
        {day.dayNumber}
      </span>
      {day.events.length > 1 && !isSelected ? (
        <span aria-hidden="true" className="absolute bottom-1 right-1 flex size-5 items-center justify-center rounded-full bg-[rgb(23_16_12/0.82)] text-[0.8125rem] font-bold leading-none text-white md:bottom-2 md:right-2 md:size-7">
          {day.events.length}
        </span>
      ) : null}
      {isToday ? <span aria-hidden="true" className="absolute inset-0 rounded-tile border-[3px] border-primary" /> : null}
      {isSelected ? (
        <span aria-hidden="true" className="absolute inset-0 animate-fade rounded-tile border-[3px] border-primary">
          <span className="absolute bottom-0.5 right-0.5 flex size-6 animate-pop items-center justify-center rounded-full bg-primary text-primary-foreground md:size-8">
            <Icon icon={Check} size="sm" />
          </span>
        </span>
      ) : null}
    </button>
  );
}

function MealList({
  title,
  events,
  today,
  buildHref,
  onReview,
}: {
  title: string;
  events: RecipeHistoryEventView[];
  today: string;
  buildHref: (recipeId: string) => string;
  onReview: (event: RecipeHistoryEventView) => void;
}) {
  if (events.length === 0) return null;

  return (
    <section className="space-y-3">
      <h2 className="px-1.5 text-2xl font-bold leading-tight">{title}</h2>
      <ul className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-1">
        {events.map((event, index) => (
          <li key={event.eventId} className="relative animate-rise stagger" style={{ "--i": index + 2 } as CSSProperties}>
            <AppTransitionLink
              href={buildHref(event.recipeId)}
              photo={{
                imageUrl: event.recipeImageUrl,
                previewImageUrl: event.recipePreviewImageUrl,
                dominantColor: null,
                title: event.recipeTitle,
              }}
              className="press block rounded-panel text-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <div data-photo className="relative h-32 overflow-hidden rounded-panel bg-secondary">
                {event.recipeImageUrl ? (
                  <RecipeImage
                    src={event.recipeImageUrl}
                    previewSrc={event.recipePreviewImageUrl}
                    alt=""
                    fill
                    className="object-cover"
                    sizes="(max-width: 768px) 100vw, 704px"
                  />
                ) : null}
                <div aria-hidden="true" className="scrim absolute inset-0" />
                <p className="absolute left-3 top-3 rounded-full bg-card px-3 py-1 text-sm text-card-foreground">
                  <span className="font-bold">{event.date === today ? "Today" : formatDayPart(event.date, { weekday: "short" })}</span>{" "}
                  {formatDayPart(event.date, { month: "short", day: "numeric" })}
                </p>
                <p className={cn("absolute bottom-[1.125rem] left-[1.125rem] line-clamp-2 text-[1.1875rem] font-bold leading-[1.15]", event.canAddReview && !event.review ? "right-32" : "right-[1.125rem]")}>
                  {event.recipeTitle}
                </p>
              </div>
            </AppTransitionLink>
            {event.review ? <RatingPill rating={event.review.ratingValue} className="pointer-events-none absolute right-3 top-3" /> : null}
            {event.canAddReview && !event.review ? (
              <Button type="button" variant="secondary" className="absolute bottom-3 right-3" aria-label={`Review ${event.recipeTitle}`} onClick={() => onReview(event)}>
                Review
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DayMeal({
  event,
  href,
  onReview,
  onEditReview,
  onRemoved,
}: {
  event: RecipeHistoryEventView;
  href: string;
  onReview: () => void;
  onEditReview: () => void;
  onRemoved: () => void;
}) {
  const { review } = event;

  return (
    <article className="space-y-3">
      <AppTransitionLink
        href={href}
        photo={{
          imageUrl: event.recipeImageUrl,
          previewImageUrl: event.recipePreviewImageUrl,
          dominantColor: null,
          title: event.recipeTitle,
        }}
        className="press block rounded-panel text-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover"
      >
        <div data-photo className="relative h-44 overflow-hidden rounded-panel bg-secondary">
          {event.recipeImageUrl ? (
            <RecipeImage
              src={event.recipeImageUrl}
              previewSrc={event.recipePreviewImageUrl}
              alt=""
              fill
              className="object-cover"
              sizes="(max-width: 640px) 100vw, 1000px"
            />
          ) : null}
          <div aria-hidden="true" className="scrim absolute inset-0" />
          <h3 className="absolute inset-x-[1.125rem] bottom-[1.125rem] line-clamp-3 text-2xl font-bold leading-[1.1]">{event.recipeTitle}</h3>
          {review ? <RatingPill rating={review.ratingValue} className="absolute right-3 top-3" /> : null}
        </div>
      </AppTransitionLink>

      {review ? (
        <div className="space-y-2 px-1">
          {review.note ? <p>{review.note}</p> : null}
          <p className="text-sm text-muted-foreground">
            {formatRatingValue(review.ratingValue)} out of 5 by {review.reviewerName}
          </p>
          {review.imageUrl ? (
            // Review photos are trusted public Blob URLs.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={review.imageUrl} alt={`Photo from ${review.reviewerName}'s review`} className="max-h-56 w-full rounded-tile object-cover" />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {review?.canEdit ? (
          <Button type="button" variant="secondary" onClick={onEditReview}>
            Edit review
          </Button>
        ) : null}
        {!review && event.canAddReview ? (
          <Button type="button" variant="secondary" onClick={onReview}>
            Review
          </Button>
        ) : null}
        {review?.canDelete ? <ReviewDeleteButton reviewId={review.reviewId} /> : null}
        {event.canDelete ? <HistoryEventDeleteButton eventId={event.eventId} onSuccess={onRemoved} /> : null}
      </div>
    </article>
  );
}

/** Stands in for the navigation on phones and stays under the header on larger screens. */
function SelectionBar({ media, title, status, children }: { media?: ReactNode; title: string; status: string; children: ReactNode }) {
  return (
    <aside className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-50 mx-auto flex max-w-md animate-rise flex-col gap-3 rounded-panel bg-card p-3 shadow-control md:sticky md:inset-x-auto md:bottom-auto md:top-24 md:z-30 md:mx-0 md:max-w-none md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 items-center gap-3 px-1.5">
        {media}
        <div className="min-w-0">
          <p className="truncate text-lg font-bold leading-tight">{title}</p>
          <p role="status" className="text-[0.9375rem] text-muted-foreground">{status}</p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">{children}</div>
    </aside>
  );
}

/** Slides the days in from the side the reader is travelling towards. */
function useMonthSlide(month: string) {
  const gridRef = useRef<HTMLDivElement>(null);
  const shownMonth = useRef(month);

  useLayoutEffect(() => {
    const direction = Math.sign(month.localeCompare(shownMonth.current));
    shownMonth.current = month;
    if (!direction || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gridRef.current?.animate(
      [{ opacity: 0, transform: `translateX(${direction * 40}px)` }, { opacity: 1, transform: "none" }],
      { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, [month]);

  return gridRef;
}

function pickMeals({ days, today }: RecipeHistoryPageView) {
  const events = days.flatMap((day) => day.events);
  const upcoming = events.filter((event) => event.date >= today);
  const past = events.filter((event) => event.date < today).reverse();
  return {
    upcoming,
    toReview: past.filter((event) => event.canAddReview && !event.review).slice(0, MAX_MEALS_TO_REVIEW),
    glowImageUrl: [...upcoming, ...past].find((event) => event.recipeImageUrl)?.recipeImageUrl ?? null,
  };
}

/** Two weeks to choose from, starting on the first free day unless a day was tapped. */
function getAddMealDays({ days, month, today }: RecipeHistoryPageView, date: string | null) {
  const isNearToday = date !== null && date >= today && date < addDays(today, ADD_MEAL_DAY_COUNT);
  const firstDay = date === null ? (month > today.slice(0, 7) ? `${month}-01` : today) : isNearToday ? today : date;
  const busyDates = new Set(days.filter((day) => day.events.length > 0).map((day) => day.date));
  const choices = expandDayRange(firstDay, addDays(firstDay, ADD_MEAL_DAY_COUNT - 1)).map((entry) => ({
    date: entry,
    hasMeals: busyDates.has(entry),
  }));
  return { days: choices, initialDate: date ?? choices.find((choice) => !choice.hasMeals)?.date ?? firstDay };
}

function addDays(date: string, count: number) {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
}

function formatDayCount(count: number) {
  return `${count} ${count === 1 ? "day" : "days"}`;
}
