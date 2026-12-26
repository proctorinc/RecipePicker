"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useFormStatus } from "react-dom";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { EmptyNote, Notice } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { useCombobox } from "@/components/use-combobox";
import { filterIngredientUnitOptions } from "@/lib/ingredient-units";
import {
  parseIngredientReviewPageWithAiAction,
  reviewIngredientAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { withActionFailureState } from "@/lib/client-action";
import { cn } from "@/lib/utils";
import type { CanonicalIngredientOption, IngredientReviewItemView } from "@/types/view-models";

const initialState: ActionState = { status: "idle", message: "" };

export function IngredientReviewTable({
  items,
  page,
  recipeId,
  aiEnabled,
}: {
  items: IngredientReviewItemView[];
  page: number;
  recipeId: string | null;
  aiEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reviewedIds, setReviewedIds] = useState<string[]>([]);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [parseState, parseAction] = useSafeActionState(parseIngredientReviewPageWithAiAction, initialState);
  // Tracked by ID because the queue shifts whenever the server refreshes it.
  const remaining = items.filter((entry) => !reviewedIds.includes(entry.ingredientId));
  const item = remaining[0] ?? null;

  useEffect(() => {
    setReviewedIds((current) => current.filter((id) => items.some((entry) => entry.ingredientId === id)));
  }, [items]);
  useActionResult(parseState, (result) => {
    if (result.status === "success") toast.success(result.message);
    else toast.error(result.message);
  });
  if (!item) return <EmptyNote>Nothing to review.</EmptyNote>;

  return (
    <>
      <p>
        {remaining.length} ingredient{remaining.length === 1 ? "" : "s"} on this page. Accept each one, fix it, or mark it as not an ingredient.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={() => { setReviewedCount(0); setOpen(true); }}>Review next ingredient</Button>
        <form action={parseAction}>
          <input type="hidden" name="page" value={page} />
          {recipeId ? <input type="hidden" name="recipeId" value={recipeId} /> : null}
          <ParsePageButton aiEnabled={aiEnabled} />
        </form>
      </div>
      {!aiEnabled ? <p className="mt-3 text-[0.9375rem] text-muted-foreground">Parsing with AI needs a connection. <Link className="font-medium text-foreground underline underline-offset-4" href="/settings/ai">Set up AI</Link></p> : null}
      <IngredientReviewDialog
        item={item}
        open={open}
        onOpenChange={setOpen}
        title={`Review ingredient ${reviewedCount + 1} of ${reviewedCount + remaining.length}`}
        onDone={() => {
          setReviewedIds((current) => [...current, item.ingredientId]);
          setReviewedCount((count) => count + 1);
          if (remaining.length <= 1) setOpen(false);
        }}
      />
    </>
  );
}

export function IngredientReviewDialog({
  item,
  open,
  onOpenChange,
  title = "Review ingredient",
  onDone,
}: {
  item: IngredientReviewItemView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  onDone: () => void;
}) {
  if (!item) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{item.recipeTitle}</DialogDescription>
        </DialogHeader>
        <IngredientReviewForm key={item.ingredientId} item={item} onDone={onDone} />
      </DialogContent>
    </Dialog>
  );
}

function IngredientReviewForm({ item, onDone }: {
  item: IngredientReviewItemView;
  onDone: () => void;
}) {
  const [measurements, setMeasurements] = useState(item.measurements.map((measurement) => ({ ...measurement })));
  const [ingredientText, setIngredientText] = useState(item.parsedIngredientText ?? "");
  const [notes, setNotes] = useState(item.notes ?? "");
  const [canonicalIngredientId, setCanonicalIngredientId] = useState("");
  const [isPending, startTransition] = useTransition();
  const hasChanges = serializeFields(item.measurements, item.parsedIngredientText ?? "", item.notes ?? "") !== serializeFields(measurements, ingredientText, notes);

  // Awaited here rather than in an effect: accepting an item removes it from the
  // refreshed queue, which can unmount this form before an effect would run.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(async () => {
      const result = await withActionFailureState(reviewIngredientAction)(initialState, formData);
      if (result.status === "success") {
        toast.success(result.message);
        onDone();
      } else {
        toast.error(result.message);
      }
    });
  }

  return <form onSubmit={submit} className="mt-5 space-y-5">
    <input type="hidden" name="ingredientId" value={item.ingredientId} />
    <input type="hidden" name="recipeId" value={item.recipeId} />
    <input type="hidden" name="canonicalIngredientId" value={canonicalIngredientId} />
    <input type="hidden" name="measurementsJson" value={JSON.stringify(measurements.map(({ amountText, unit }) => ({ amountText, unit })))} />
    <div className="rounded-tile bg-secondary p-4">
      <p className="text-sm text-muted-foreground">In the recipe</p>
      <p className="mt-0.5 text-lg font-semibold leading-snug">{item.originalText}</p>
      {item.sourceUrl ? <a className="mt-1 inline-flex min-h-11 items-center text-[0.9375rem] underline underline-offset-4" target="_blank" rel="noreferrer" href={item.sourceUrl}>Open recipe source</a> : null}
    </div>
    {item.aiParseOutcome === "not_ingredient" || item.aiParseOutcome === "unresolved" ? (
      <Notice tone="warning">
        <p className="font-semibold">{item.aiParseOutcome === "not_ingredient" ? "AI thinks this may not be an ingredient" : "AI could not fit this into the fields"}</p>
        <p className="mt-1">{item.aiParseReason ?? "It did not give a reason."}</p>
      </Notice>
    ) : null}
    <div className="space-y-4">
      <div className="space-y-2">
        {measurements.map((measurement, index) => (
          <div key={measurement.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.75rem] items-start gap-2">
            <label className="block space-y-2">
              <span className="font-medium">Amount</span>
              <Input value={measurement.amountText} onChange={(event) => setMeasurements((current) => current.map((entry) => entry.id === measurement.id ? { ...entry, amountText: event.target.value } : entry))} placeholder="2" aria-label={`Amount ${index + 1}`} />
            </label>
            <MeasurementSearch value={measurement.unit} onChange={(unit) => setMeasurements((current) => current.map((entry) => entry.id === measurement.id ? { ...entry, unit } : entry))} />
            <Button type="button" variant="ghost" size="icon" className="mt-[2.125rem]" aria-label={`Remove measurement ${index + 1}`} onClick={() => setMeasurements((current) => current.filter((entry) => entry.id !== measurement.id))}>
              <Icon icon={Trash2} size="md" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="secondary" onClick={() => setMeasurements((current) => [...current, { id: crypto.randomUUID(), amountText: "", amountValue: null, amountMaxValue: null, unit: "" }])}>
          <Icon icon={Plus} size="sm" />
          Add measurement
        </Button>
      </div>
      <IngredientSearch
        value={ingredientText}
        canonicalIngredientId={canonicalIngredientId}
        onChange={(value) => { setIngredientText(value); setCanonicalIngredientId(""); }}
        onSelect={(option) => { setIngredientText(option.displayName); setCanonicalIngredientId(option.canonicalIngredientId); }}
      />
      <Field label="Notes (optional)" name="notes" value={notes} onChange={setNotes} placeholder="e.g. finely chopped" />
    </div>
    <div className="flex flex-col gap-2 sm:flex-row">
      <Button size="lg" type="submit" name="action" value="accept" disabled={isPending}>Accept{hasChanges ? " with changes" : ""}</Button>
      <Button size="lg" type="submit" name="action" value="reject" variant="secondary" formNoValidate disabled={isPending}>Not an ingredient</Button>
    </div>
  </form>;
}

function serializeFields(measurements: Array<{ amountText: string; unit: string }>, ingredientText: string, notes: string) {
  return JSON.stringify([measurements.map(({ amountText, unit }) => [amountText, unit]), ingredientText, notes]);
}

function Field({ label, name, value, onChange, placeholder, required = false }: { label: string; name: string; value: string; onChange: (value: string) => void; placeholder: string; required?: boolean }) {
  return <label className="block space-y-2"><span className="font-medium">{label}</span><Input name={name} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} required={required} /></label>;
}

function IngredientSearch({
  value,
  canonicalIngredientId,
  onChange,
  onSelect,
}: {
  value: string;
  canonicalIngredientId: string;
  onChange: (value: string) => void;
  onSelect: (option: CanonicalIngredientOption) => void;
}) {
  const [matches, setMatches] = useState<CanonicalIngredientOption[]>([]);
  const combobox = useCombobox({
    options: matches,
    getOptionId: (option) => option.canonicalIngredientId,
    onSelect,
    label: "Ingredients",
    hasEmptyMessage: Boolean(value.trim()),
  });

  useEffect(() => {
    const query = value.trim();
    if (!query) { setMatches([]); return; }
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/ingredients/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Unable to search ingredients.");
        const data = await response.json() as { items: CanonicalIngredientOption[] };
        setMatches(data.items);
      } catch (error) {
        if ((error as { name?: string }).name !== "AbortError") setMatches([]);
      }
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [value]);

  return <label className="relative block space-y-2">
    <span className="font-medium">What is the ingredient?</span>
    <Input
      name="ingredientText"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search ingredients, e.g. yellow onion"
      required
      aria-label="What is the ingredient?"
      {...combobox.inputProps}
    />
    {combobox.isOpen ? <div {...combobox.listProps} className="absolute z-10 mt-1 max-h-56 w-full animate-menu-in overflow-y-auto rounded-tile border border-input bg-popover p-1">
      {matches.map((option, index) => <button key={option.canonicalIngredientId} type="button" {...combobox.getOptionProps(index)} className={cn("block min-h-11 w-full rounded-tile px-3 py-2 text-left hover:bg-secondary", (combobox.activeIndex >= 0 ? index === combobox.activeIndex : canonicalIngredientId === option.canonicalIngredientId) && "bg-secondary")}>
        {option.displayName}{option.parentDisplayName ? <span className="text-muted-foreground"> · {option.parentDisplayName}</span> : null}
      </button>)}
      {!matches.length && value.trim() ? <p className="px-3 py-2 text-[0.9375rem] text-muted-foreground">No matching ingredient. “{value.trim()}” will be saved as a new ingredient.</p> : null}
    </div> : null}
    {canonicalIngredientId ? <span className="text-sm text-muted-foreground">Matches an existing ingredient</span> : null}
  </label>;
}

function MeasurementSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const matches = filterIngredientUnitOptions(value);
  const combobox = useCombobox({
    options: matches,
    getOptionId: (option) => option.value,
    onSelect: (option) => onChange(option.value),
    label: "Measurements",
    hasEmptyMessage: Boolean(value.trim()),
  });
  const hasExactMatch = matches.some((option) => option.value === value.trim().toLowerCase() || option.aliases.includes(value.trim().toLowerCase()));

  return <label className="relative block space-y-2">
    <span className="font-medium">Measurement</span>
    <Input
      name="unit"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="cup"
      aria-label="Measurement"
      {...combobox.inputProps}
    />
    {combobox.isOpen ? <div {...combobox.listProps} className="absolute z-10 mt-1 max-h-56 w-full animate-menu-in overflow-y-auto rounded-tile border border-input bg-popover p-1">
      {matches.map((option, index) => <button key={option.value} type="button" {...combobox.getOptionProps(index)} className={cn("block min-h-11 w-full rounded-tile px-3 py-2 text-left hover:bg-secondary", index === combobox.activeIndex && "bg-secondary")}>
        {option.label}<span className="ml-2 text-muted-foreground">{option.aliases.join(", ")}</span>
      </button>)}
      {!matches.length && value.trim() ? <p className="px-3 py-2 text-[0.9375rem] text-muted-foreground">No matching measurement. “{value.trim()}” will be saved as a new measurement.</p> : null}
    </div> : null}
    {!hasExactMatch && value.trim() ? <span className="text-sm text-muted-foreground">New measurement</span> : null}
  </label>;
}

function ParsePageButton({ aiEnabled }: { aiEnabled: boolean }) {
  const { pending } = useFormStatus();

  return <Button type="submit" variant="secondary" disabled={!aiEnabled || pending}>
    {pending ? "Parsing with AI..." : "Parse this page with AI"}
  </Button>;
}
