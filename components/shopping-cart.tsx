"use client";

import { type CSSProperties, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarDays, Check, ChevronDown, ChevronUp, GripVertical, History, PackageCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatDayPart } from "@/components/add-meal-dialog";
import { AppTransitionLink } from "@/components/app-transition-link";
import { PageGlow } from "@/components/page-glow";
import { PageIntro } from "@/components/page-shell";
import { RecipeImage } from "@/components/recipe-image";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { addAlwaysHaveIngredientAction, removeAlwaysHaveIngredientAction, reorderShoppingCartItemsAction, restoreShoppingCartAction, setAlwaysHaveIngredientEnabledAction, setShoppingCartItemCheckedAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { formatCartQuantity } from "@/lib/shopping-cart";
import { cn, formatDay } from "@/lib/utils";
import type { ShoppingCartItemView, ShoppingCartPageView } from "@/types/view-models";

const idle: ActionState = { status: "idle", message: "" };

type ItemOverrides = Map<string, Partial<Pick<ShoppingCartItemView, "checked" | "sortPosition">>>;

// Ticks do not refresh the page, so going back to it can show the props from
// before they were made. Keep them for as long as those props are reused.
const savedOverrides = new WeakMap<ShoppingCartItemView[], ItemOverrides>();

export function ShoppingCart({ cart }: { cart: ShoppingCartPageView }) {
  const [items, setItems] = useState(() => applyOverrides(cart.items, savedOverrides.get(cart.items)));
  const pendingChecks = useRef(new Map<string, { checked: boolean; request: number }>());
  const requestCount = useRef(0);
  const orderSave = useRef<{ running: boolean; queued: ShoppingCartItemView[] | null }>({ running: false, queued: null });
  const [alwaysOpen, setAlwaysOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const { listRef, captureRows, startDrag } = useSlidingRows();
  const [isPending, startTransition] = useTransition();
  const latestCartItems = useRef(cart.items);
  useEffect(() => {
    latestCartItems.current = cart.items;
    const overrides: ItemOverrides = new Map(savedOverrides.get(cart.items));
    for (const [itemId, { checked }] of pendingChecks.current) overrides.set(itemId, { ...overrides.get(itemId), checked });
    setItems(applyOverrides(cart.items, overrides));
  }, [cart.items]);
  const cartIngredients = useMemo(() => {
    const existing = new Set(cart.alwaysHaves.map((item) => item.canonicalIngredientId)); const seen = new Set<string>();
    return items.filter((item) => item.canonicalIngredientId && !existing.has(item.canonicalIngredientId) && !seen.has(item.canonicalIngredientId) && Boolean(seen.add(item.canonicalIngredientId))).map((item) => ({ canonicalIngredientId: item.canonicalIngredientId!, displayName: item.displayName }));
  }, [cart.alwaysHaves, items]);

  function runAction(action: typeof addAlwaysHaveIngredientAction, formData: FormData, onSuccess?: () => void) {
    startTransition(async () => { const result = await action(idle, formData); if (result.status === "success") { onSuccess?.(); } else toast.error(result.message); });
  }
  function remember(itemId: string, override: Partial<Pick<ShoppingCartItemView, "checked" | "sortPosition">>) {
    const overrides: ItemOverrides = savedOverrides.get(latestCartItems.current) ?? new Map();
    overrides.set(itemId, { ...overrides.get(itemId), ...override });
    savedOverrides.set(latestCartItems.current, overrides);
  }
  async function setChecked(item: ShoppingCartItemView, checked: boolean) {
    if (!cart.cartId) return;
    const request = ++requestCount.current;
    pendingChecks.current.set(item.itemId, { checked, request });
    showChecked(item.itemId, checked);
    const data = new FormData();
    data.set("cartId", cart.cartId);
    data.set("itemId", item.itemId);
    data.set("checked", String(checked));
    data.set("sortPosition", String(item.sortPosition));
    const error = await runQuietly(setShoppingCartItemCheckedAction, data);
    if (!error) remember(item.itemId, { checked });
    else toast.error(error);
    if (pendingChecks.current.get(item.itemId)?.request !== request) return;
    pendingChecks.current.delete(item.itemId);
    if (error) showChecked(item.itemId, savedOverrides.get(latestCartItems.current)?.get(item.itemId)?.checked ?? !checked);
  }
  function showChecked(itemId: string, checked: boolean) {
    // The tick pops first, then its row travels.
    captureRows({ delay: 240, liftedId: itemId });
    setItems((current) => current.map((entry) => entry.itemId === itemId ? { ...entry, checked } : entry).sort(compareItems));
  }
  async function saveOrder(next: ShoppingCartItemView[]) {
    if (!cart.cartId) return;
    setItems(next);
    orderSave.current.queued = next;
    if (orderSave.current.running) return;
    orderSave.current.running = true;
    while (orderSave.current.queued) {
      const order: ShoppingCartItemView[] = orderSave.current.queued;
      orderSave.current.queued = null;
      const data = new FormData();
      data.set("cartId", cart.cartId);
      data.set("itemIds", JSON.stringify(order.map((item) => item.itemId)));
      data.set("checkedItemIds", JSON.stringify(order.filter((item) => item.checked).map((item) => item.itemId)));
      const error = await runQuietly(reorderShoppingCartItemsAction, data);
      if (!error) order.forEach((item) => remember(item.itemId, { sortPosition: item.sortPosition }));
      else if (!orderSave.current.queued) {
        toast.error(error);
        const saved = new Map(applyOverrides(latestCartItems.current, savedOverrides.get(latestCartItems.current)).map((item) => [item.itemId, item.sortPosition]));
        setItems((current) => current.map((item) => ({ ...item, sortPosition: saved.get(item.itemId) ?? item.sortPosition })).sort(compareItems));
      }
    }
    orderSave.current.running = false;
  }
  function moveTo(itemId: string, targetId: string) {
    const from = items.findIndex((item) => item.itemId === itemId);
    const to = items.findIndex((item) => item.itemId === targetId);
    if (from < 0 || to < 0 || from === to || items[from]!.checked !== items[to]!.checked) return;
    captureRows({ liftedId: itemId });
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    void saveOrder(next.map((item, sortPosition) => ({ ...item, sortPosition })));
  }
  function moveItem(itemId: string, direction: -1 | 1) {
    const neighbor = items[items.findIndex((item) => item.itemId === itemId) + direction];
    if (neighbor) moveTo(itemId, neighbor.itemId);
  }
  function toggleItemDetails(itemId: string) {
    captureRows();
    setOpenItemId((current) => (current === itemId ? null : itemId));
  }

  const selectionHref = cart.startDate ? `/history?cart=select&month=${encodeURIComponent(cart.startDate.slice(0, 7))}` : "/history?cart=select";
  const glowImageUrl = cart.sourceMeals.find((meal) => meal.recipeImageUrl)?.recipeImageUrl ?? null;

  return (
    <>
      <PageGlow key={glowImageUrl} imageUrl={glowImageUrl} />
      <PageIntro
        title="Shopping list"
        description={cart.startDate && cart.endDate ? formatRange(cart.startDate, cart.endDate) : undefined}
        actions={
          <div className="flex gap-2">
            {cart.history.length > 0 ? (
              <Button variant="secondary" className="w-11 px-0 md:w-auto md:px-5" aria-label="Past lists" onClick={() => setHistoryOpen(true)}>
                <Icon icon={History} size="md" />
                <span className="hidden md:inline">Past lists</span>
              </Button>
            ) : null}
            <Button variant="secondary" className="w-11 px-0 md:w-auto md:px-5" aria-label="Always have" onClick={() => setAlwaysOpen(true)}>
              <Icon icon={PackageCheck} size="md" />
              <span className="hidden md:inline">Always have</span>
            </Button>
          </div>
        }
      />

      {cart.cartId ? (
        <div className={cn("grid items-start gap-2.5 md:gap-5", cart.sourceMeals.length > 0 && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
          <SelectedMeals meals={cart.sourceMeals} />
          <Card className="min-w-0 animate-rise px-[1.125rem] pb-2 pt-[1.125rem] stagger md:px-7 md:pt-6" style={{ "--i": 2 } as CSSProperties}>
            <div className="flex items-center justify-between gap-3 pb-2">
              <h2 className="text-2xl font-bold leading-tight">To buy</h2>
              <Button asChild variant="secondary">
                <AppTransitionLink href={selectionHref}>Change days</AppTransitionLink>
              </Button>
            </div>
            {items.length > 0 ? (
              <ul ref={listRef} className="relative">
                {items.map((item, index) => (
                  <CartItem
                    key={item.itemId}
                    item={item}
                    isOpen={openItemId === item.itemId}
                    canMoveUp={items[index - 1]?.checked === item.checked}
                    canMoveDown={items[index + 1]?.checked === item.checked}
                    onChecked={setChecked}
                    onMove={moveItem}
                    onToggleDetails={toggleItemDetails}
                    onDragStart={(event) => startDrag(event, item.itemId, moveTo)}
                  />
                ))}
              </ul>
            ) : (
              <p className="pb-10 pt-6 text-center text-muted-foreground">
                {cart.sourceMeals.length > 0 ? "Nothing to buy for these meals." : "No meals on these days yet."}
              </p>
            )}
          </Card>
        </div>
      ) : (
        <Card className="flex animate-rise flex-col items-center gap-4 px-6 py-14 text-center stagger" style={{ "--i": 1 } as CSSProperties}>
          <h2 className="text-2xl font-bold">Nothing to buy yet</h2>
          <p className="max-w-sm text-muted-foreground">Pick the days you&apos;re cooking and your list fills itself in.</p>
          <Button asChild size="lg">
            <AppTransitionLink href={selectionHref}>
              <Icon icon={CalendarDays} size="md" />
              Choose days
            </AppTransitionLink>
          </Button>
        </Card>
      )}

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Past lists</DialogTitle>
            <DialogDescription className="sr-only">Choose a list to use it again.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y pt-3">
            {cart.history.map((entry) => (
              <li key={entry.cartId} className="flex items-center justify-between gap-3 py-2.5">
                <span>{formatRange(entry.startDate, entry.endDate)}</span>
                <Button
                  variant="secondary"
                  disabled={isPending}
                  aria-label={`Use the list for ${formatDay(entry.startDate)} to ${formatDay(entry.endDate)}`}
                  onClick={() => {
                    const data = new FormData();
                    data.set("cartId", entry.cartId);
                    runAction(restoreShoppingCartAction as typeof addAlwaysHaveIngredientAction, data, () => setHistoryOpen(false));
                  }}
                >
                  Use again
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={alwaysOpen} onOpenChange={setAlwaysOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Always have</DialogTitle>
            <DialogDescription>Left off your list while switched on.</DialogDescription>
          </DialogHeader>
          <div className="space-y-6 pt-4">
            {cart.alwaysHaves.length > 0 ? (
              <ul className="divide-y">
                {cart.alwaysHaves.map((item) => (
                  <li className="flex items-center gap-3 py-1.5" key={item.canonicalIngredientId}>
                    <span className="min-w-0 flex-1">{item.displayName}</span>
                    <Switch
                      aria-label={`Always have ${item.displayName}`}
                      checked={item.enabled}
                      disabled={isPending}
                      onCheckedChange={(enabled) => {
                        const data = new FormData();
                        data.set("canonicalIngredientId", item.canonicalIngredientId);
                        data.set("enabled", String(enabled));
                        runAction(setAlwaysHaveIngredientEnabledAction as typeof addAlwaysHaveIngredientAction, data);
                      }}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${item.displayName}`}
                      disabled={isPending}
                      onClick={() => {
                        const data = new FormData();
                        data.set("canonicalIngredientId", item.canonicalIngredientId);
                        runAction(removeAlwaysHaveIngredientAction as typeof addAlwaysHaveIngredientAction, data);
                      }}
                    >
                      <Icon icon={Trash2} size="md" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {cartIngredients.length > 0 ? (
              <section>
                <h3 className="pb-1 text-lg font-bold">Add from this list</h3>
                <ul className="divide-y">
                  {cartIngredients.map((item) => (
                    <li className="flex items-center justify-between gap-3 py-1.5" key={item.canonicalIngredientId}>
                      <span className="min-w-0">{item.displayName}</span>
                      <Button
                        variant="secondary"
                        disabled={isPending}
                        aria-label={`Add ${item.displayName}`}
                        onClick={() => {
                          const data = new FormData();
                          data.set("canonicalIngredientId", item.canonicalIngredientId);
                          data.set("dates", JSON.stringify(cart.selectedDates));
                          runAction(addAlwaysHaveIngredientAction, data);
                        }}
                      >
                        Add
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {cart.alwaysHaves.length === 0 && cartIngredients.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">Make a list first, then add things you never run out of.</p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function applyOverrides(items: ShoppingCartItemView[], overrides: ItemOverrides | undefined) {
  if (!overrides?.size) return items;
  return items.map((item) => ({ ...item, ...overrides.get(item.itemId) })).sort(compareItems);
}

async function runQuietly(action: (state: ActionState, formData: FormData) => Promise<ActionState>, formData: FormData) {
  try {
    const result = await action(idle, formData);
    return result.status === "success" ? null : result.message;
  } catch {
    return "Could not reach your shopping list. Check your connection and try again.";
  }
}

function compareItems(left: ShoppingCartItemView, right: ShoppingCartItemView) { return Number(left.checked) - Number(right.checked) || left.sortPosition - right.sortPosition || left.displayName.localeCompare(right.displayName); }

/** Two meals sit side by side; more scroll sideways on phones. */
function SelectedMeals({ meals }: { meals: ShoppingCartPageView["sourceMeals"] }) {
  if (meals.length === 0) return null;
  const scrolls = meals.length > 2;

  return (
    <section aria-label="Meals" className="min-w-0">
      <ul
        className={cn(
          "lg:grid lg:grid-cols-1 lg:gap-2.5",
          scrolls ? "scrollbar-none -mx-3 flex snap-x scroll-px-3 gap-2.5 overflow-x-auto px-3 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:overflow-visible lg:px-0" : "grid gap-2.5",
          meals.length === 2 && "grid-cols-2",
        )}
      >
        {meals.map((meal, index) => (
          <li
            key={meal.eventId}
            className={cn("animate-rise stagger", scrolls && "w-[43%] shrink-0 snap-start md:w-56 lg:w-auto")}
            style={{ "--i": index } as CSSProperties}
          >
            <AppTransitionLink
              href={`/recipe/${encodeURIComponent(meal.recipeId)}`}
              photo={{ imageUrl: meal.recipeImageUrl, previewImageUrl: null, dominantColor: null, title: meal.recipeTitle }}
              className="press block rounded-panel text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div data-photo className="relative h-[8.5rem] overflow-hidden rounded-panel bg-secondary">
                {meal.recipeImageUrl ? (
                  <RecipeImage src={meal.recipeImageUrl} alt="" fill sizes="(max-width: 768px) 100vw, 640px" className="object-cover" />
                ) : null}
                <div aria-hidden="true" className="scrim absolute inset-0" />
                <div className="absolute inset-x-4 bottom-4 space-y-1">
                  <p className="text-sm font-medium">{formatMealDay(meal.date)}</p>
                  <p className="line-clamp-2 text-[1.1875rem] font-bold leading-[1.1]">{meal.recipeTitle}</p>
                </div>
              </div>
            </AppTransitionLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CartItem({
  item,
  isOpen,
  canMoveUp,
  canMoveDown,
  onChecked,
  onMove,
  onToggleDetails,
  onDragStart,
}: {
  item: ShoppingCartItemView;
  isOpen: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onChecked: (item: ShoppingCartItemView, checked: boolean) => void;
  onMove: (itemId: string, direction: -1 | 1) => void;
  onToggleDetails: (itemId: string) => void;
  onDragStart: (event: PointerEvent) => void;
}) {
  const quantity = formatCartQuantity(item.amountText, item.unit);
  // The strike is drawn as a background so it can sweep across wrapped lines.
  const strikeClass = cn(
    "bg-[linear-gradient(currentColor,currentColor)] bg-[position:0_55%] bg-no-repeat transition-[background-size,color] duration-300 ease-kitchen",
    item.checked ? "bg-[length:100%_1.5px] text-muted-foreground" : "bg-[length:0%_1.5px]",
  );

  return (
    <li data-row={item.itemId} data-checked={item.checked} className="relative border-b bg-card last:border-b-0 data-[dragging]:z-10 data-[dragging]:rounded-tile data-[dragging]:border-transparent data-[dragging]:bg-secondary">
      <div className="relative flex min-h-[3.375rem] items-center">
        <button
          type="button"
          onClick={() => onChecked(item, !item.checked)}
          aria-label={`${item.checked ? "Uncheck" : "Check"} ${item.displayName}`}
          // The whole row can be tapped, not only the circle.
          className="group -ml-2 flex size-11 shrink-0 items-center justify-center outline-none after:absolute after:inset-0"
        >
          <span
            className={cn(
              "flex size-7 items-center justify-center rounded-full border-2 transition-colors duration-200 group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-card",
              item.checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground",
            )}
          >
            <Icon
              icon={Check}
              size="sm"
              strokeWidth={3}
              className={cn("transition duration-300 ease-[cubic-bezier(0.34,1.8,0.64,1)]", item.checked ? "scale-100 opacity-100" : "scale-0 opacity-0")}
            />
          </span>
        </button>
        <span className="min-w-0 flex-1 py-3 pl-1 pr-3 leading-snug">
          <span className={strikeClass}>{item.displayName}</span>
          {item.alternativeOptions ? <span className="block text-sm text-muted-foreground">Choose one</span> : null}
        </span>
        {quantity ? (
          <span className="max-w-[45%] py-3 text-right font-semibold leading-snug">
            <span className={strikeClass}>{quantity}</span>
          </span>
        ) : null}
        <button
          type="button"
          aria-label={`Reorder ${item.displayName}; use up and down arrows`}
          aria-expanded={isOpen}
          onPointerDown={onDragStart}
          onClick={() => onToggleDetails(item.itemId)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            onMove(item.itemId, event.key === "ArrowUp" ? -1 : 1);
          }}
          className="relative z-10 -mr-3 flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        >
          <Icon icon={GripVertical} size="md" />
        </button>
      </div>
      {isOpen ? (
        <div className="flex animate-fade items-center justify-between gap-3 pb-3 pl-10">
          <p className="min-w-0 text-sm text-muted-foreground">
            {`For ${item.sourceMeals.map((meal) => `${meal.recipeTitle} (${formatMealDay(meal.date)})`).join(", ")}`}
          </p>
          <span className="flex shrink-0 gap-1.5">
            <Button type="button" size="icon" variant="secondary" disabled={!canMoveUp} aria-label={`Move ${item.displayName} up`} onClick={() => onMove(item.itemId, -1)}>
              <Icon icon={ChevronUp} size="md" />
            </Button>
            <Button type="button" size="icon" variant="secondary" disabled={!canMoveDown} aria-label={`Move ${item.displayName} down`} onClick={() => onMove(item.itemId, 1)}>
              <Icon icon={ChevronDown} size="md" />
            </Button>
          </span>
        </div>
      ) : null}
    </li>
  );
}

type CapturedRows = { tops: Map<string, number>; focused: Element | null; delay: number; liftedId?: string };

/**
 * Slides rows from where they were to where they land. Call `captureRows` right
 * before changing the list; the next render animates from those positions.
 */
function useSlidingRows() {
  const listRef = useRef<HTMLUListElement>(null);
  const captured = useRef<CapturedRows | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);

  const captureRows = useCallback(({ delay = 0, liftedId }: { delay?: number; liftedId?: string } = {}) => {
    captured.current = { tops: readRowTops(listRef.current), focused: document.activeElement, delay, liftedId };
  }, []);

  const settleRows = useCallback(() => {
    const before = captured.current;
    captured.current = null;
    if (!before) return;

    const rows = getRows(listRef.current);
    for (const row of rows) {
      row.getAnimations().forEach((animation) => animation.cancel());
      row.style.transition = "none";
      row.style.transform = "";
      delete row.dataset.dragging;
    }
    const after = readRowTops(listRef.current);
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of rows) {
      const id = row.dataset.row!;
      const distance = (before.tops.get(id) ?? after.get(id)!) - after.get(id)!;
      if (isReduced || Math.abs(distance) < 1) continue;
      const zIndex = id === before.liftedId ? 1 : 0;
      row.animate(
        [{ transform: `translateY(${distance}px)`, zIndex }, { transform: "none", zIndex }],
        { duration: 420, delay: before.delay, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" },
      );
    }

    // Moving a row in the document drops its focus.
    if (before.focused instanceof HTMLElement && before.focused !== document.activeElement && listRef.current?.contains(before.focused)) {
      before.focused.focus({ preventScroll: true });
    }
  }, []);

  useLayoutEffect(settleRows);
  useEffect(() => () => stopDrag.current?.(), []);

  function startDrag(event: PointerEvent, itemId: string, onDrop: (itemId: string, targetId: string) => void) {
    if (event.button !== 0 || !event.isPrimary) return;
    stopDrag.current?.();
    const rows = getRows(listRef.current);
    const heights = rows.map((row) => row.offsetHeight);
    const tops = rows.map((row) => row.offsetTop);
    const index = rows.findIndex((row) => row.dataset.row === itemId);
    const row = rows[index];
    if (!row) return;

    const { pointerId } = event;
    const startY = event.clientY + window.scrollY;
    let pointerY = event.clientY;
    let isDragging = false;
    let target = index;
    let frame = 0;

    // Checked and unchecked rows only move among themselves.
    const group = rows.map((_, other) => other).filter((other) => rows[other]!.dataset.checked === row.dataset.checked);
    const first = group[0]!;
    const last = group[group.length - 1]!;

    function drag() {
      if (pointerY < 96) window.scrollBy({ top: -8, behavior: "instant" });
      else if (pointerY > window.innerHeight - 112) window.scrollBy({ top: 8, behavior: "instant" });

      const top = Math.min(Math.max(tops[index]! + pointerY + window.scrollY - startY, tops[first]!), tops[last]! + heights[last]! - heights[index]!);
      const middle = top + heights[index]! / 2;
      target = index;
      for (let other = first; other <= last; other += 1) {
        const otherMiddle = tops[other]! + heights[other]! / 2;
        if (other < index && middle < otherMiddle) target = Math.min(target, other);
        if (other > index && middle > otherMiddle) target = other;
      }
      rows.forEach((other, position) => {
        if (position === index) return;
        const shift = position > index && position <= target ? -heights[index]! : position < index && position >= target ? heights[index]! : 0;
        other.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
        other.style.transform = shift ? `translateY(${shift}px)` : "";
      });
      row!.style.transform = `translateY(${top - tops[index]!}px)`;
      frame = window.requestAnimationFrame(drag);
    }

    function handleMove(moveEvent: globalThis.PointerEvent) {
      if (moveEvent.pointerId !== pointerId) return;
      pointerY = moveEvent.clientY;
      if (isDragging || Math.abs(pointerY + window.scrollY - startY) < 5) return;
      isDragging = true;
      rows.forEach((other) => other.getAnimations().forEach((animation) => animation.cancel()));
      row!.dataset.dragging = "";
      drag();
    }

    function stop() {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleCancel);
      window.removeEventListener("keydown", handleKeyDown, true);
      stopDrag.current = null;
    }

    function finish(targetId: string | null) {
      stop();
      if (!isDragging) return;
      if (targetId && targetId !== itemId) {
        onDrop(itemId, targetId);
      } else {
        captureRows({ liftedId: itemId });
        settleRows();
      }
    }

    function handleUp(upEvent: globalThis.PointerEvent) {
      if (upEvent.pointerId !== pointerId) return;
      // Letting go of the handle also clicks it, which would open its details.
      if (isDragging) {
        const swallowClick = (clickEvent: MouseEvent) => clickEvent.stopPropagation();
        window.addEventListener("click", swallowClick, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallowClick, true));
      }
      finish(rows[target]!.dataset.row!);
    }

    function handleCancel(cancelEvent: globalThis.PointerEvent) {
      if (cancelEvent.pointerId === pointerId) finish(null);
    }

    function handleKeyDown(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") finish(null);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
    window.addEventListener("keydown", handleKeyDown, true);
    stopDrag.current = stop;
  }

  return { listRef, captureRows, startDrag };
}

function getRows(list: HTMLUListElement | null) {
  return list ? [...list.querySelectorAll<HTMLLIElement>("[data-row]")] : [];
}

/** Where each row is seen, including any slide in progress, relative to the list. */
function readRowTops(list: HTMLUListElement | null) {
  const listTop = list?.getBoundingClientRect().top ?? 0;
  return new Map(getRows(list).map((row) => [row.dataset.row!, row.getBoundingClientRect().top - listTop]));
}

function formatMealDay(date: string) {
  return `${formatDayPart(date, { weekday: "short" })} ${Number(date.slice(8))}`;
}

function formatRange(startDate: string, endDate: string) {
  const start = formatDayPart(startDate, { month: "short", day: "numeric" });
  return startDate === endDate ? start : `${start} – ${formatDayPart(endDate, { month: "short", day: "numeric" })}`;
}
