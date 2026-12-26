"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  if (!item) return <p className="text-sm text-muted-foreground">No ingredients are waiting for review.</p>;

  return (
    <>
      <div className="rounded-[24px] border border-border/60 bg-secondary/20 p-5">
        <p className="font-medium">{remaining.length} ingredient{remaining.length === 1 ? "" : "s"} waiting on this page</p>
        <p className="mt-1 text-sm text-muted-foreground">Review one at a time. Accept a good parse, adjust it, or mark it as not an ingredient.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <form action={parseAction}>
            <input type="hidden" name="page" value={page} />
            {recipeId ? <input type="hidden" name="recipeId" value={recipeId} /> : null}
            <ParsePageButton aiEnabled={aiEnabled} />
          </form>
          <Button variant="outline" onClick={() => { setReviewedCount(0); setOpen(true); }}>Review next ingredient</Button>
        </div>
        {!aiEnabled ? <p className="mt-3 text-sm text-muted-foreground">AI parsing needs an active shared connection. <Link className="underline underline-offset-4" href="/settings/ai">Set up AI</Link></p> : null}
      </div>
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
      <DialogContent className="w-[min(94vw,44rem)] max-h-[88vh] overflow-y-auto">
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

  return <form onSubmit={submit} className="space-y-5">
    <input type="hidden" name="ingredientId" value={item.ingredientId} />
    <input type="hidden" name="recipeId" value={item.recipeId} />
    <input type="hidden" name="canonicalIngredientId" value={canonicalIngredientId} />
    <input type="hidden" name="measurementsJson" value={JSON.stringify(measurements.map(({ amountText, unit }) => ({ amountText, unit })))} />
    <div className="rounded-2xl border border-border bg-secondary/20 p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Original recipe text</p>
      <p className="mt-2 font-medium">{item.originalText}</p>
      {item.sourceUrl ? <a className="mt-2 inline-block text-sm underline underline-offset-4" target="_blank" rel="noreferrer" href={item.sourceUrl}>Open recipe source</a> : null}
    </div>
    {item.aiParseOutcome === "not_ingredient" || item.aiParseOutcome === "unresolved" ? <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"><p className="font-medium">AI feedback: {item.aiParseOutcome === "not_ingredient" ? "This may not be an ingredient" : "This does not fit the ingredient fields cleanly"}</p><p className="mt-1 text-muted-foreground">{item.aiParseReason ?? "The AI did not provide a reason."}</p><p className="mt-2 text-muted-foreground">You can correct and accept it, or mark it as not an ingredient.</p></div> : null}
    <div className="space-y-3">
      <div><p className="font-medium">What we extracted</p><p className="text-sm text-muted-foreground">Correct any field that looks wrong, then accept it.</p></div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Measurements</p>
        {measurements.map((measurement, index) => <div key={measurement.id} className="grid grid-cols-[1fr_1fr_auto] gap-2"><Input value={measurement.amountText} onChange={(event) => setMeasurements((current) => current.map((entry) => entry.id === measurement.id ? { ...entry, amountText: event.target.value } : entry))} placeholder="e.g. 2" aria-label={`Amount ${index + 1}`} /><MeasurementSearch value={measurement.unit} onChange={(unit) => setMeasurements((current) => current.map((entry) => entry.id === measurement.id ? { ...entry, unit } : entry))} /><Button type="button" variant="ghost" size="sm" aria-label={`Remove measurement ${index + 1}`} onClick={() => setMeasurements((current) => current.filter((entry) => entry.id !== measurement.id))}>Remove</Button></div>)}
        <Button type="button" variant="outline" size="sm" onClick={() => setMeasurements((current) => [...current, { id: crypto.randomUUID(), amountText: "", amountValue: null, amountMaxValue: null, unit: "" }])}>Add measurement</Button>
      </div>
      <IngredientSearch
        value={ingredientText}
        canonicalIngredientId={canonicalIngredientId}
        onChange={(value) => { setIngredientText(value); setCanonicalIngredientId(""); }}
        onSelect={(option) => { setIngredientText(option.displayName); setCanonicalIngredientId(option.canonicalIngredientId); }}
      />
      <Field label="Notes (optional)" name="notes" value={notes} onChange={setNotes} placeholder="e.g. finely chopped" />
    </div>
    <div className="flex flex-wrap gap-3">
      <Button type="submit" name="action" value="accept" disabled={isPending}>Accept{hasChanges ? " with changes" : ""}</Button>
      <Button type="submit" name="action" value="reject" variant="outline" formNoValidate disabled={isPending}>Not an ingredient</Button>
    </div>
  </form>;
}

function serializeFields(measurements: Array<{ amountText: string; unit: string }>, ingredientText: string, notes: string) {
  return JSON.stringify([measurements.map(({ amountText, unit }) => [amountText, unit]), ingredientText, notes]);
}

function Field({ label, name, value, onChange, placeholder, required = false }: { label: string; name: string; value: string; onChange: (value: string) => void; placeholder: string; required?: boolean }) {
  return <label className="space-y-2"><span className="text-sm font-medium">{label}</span><Input name={name} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} required={required} /></label>;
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

  return <label className="relative space-y-2">
    <span className="text-sm font-medium">What is the ingredient?</span>
    <Input
      name="ingredientText"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search ingredients, e.g. yellow onion"
      required
      aria-label="What is the ingredient?"
      {...combobox.inputProps}
    />
    {combobox.isOpen ? <div {...combobox.listProps} className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
      {matches.map((option, index) => <button key={option.canonicalIngredientId} type="button" {...combobox.getOptionProps(index)} className={cn("block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-secondary", (combobox.activeIndex >= 0 ? index === combobox.activeIndex : canonicalIngredientId === option.canonicalIngredientId) && "bg-secondary")}>
        {option.displayName}{option.parentDisplayName ? <span className="text-muted-foreground"> · {option.parentDisplayName}</span> : null}
      </button>)}
      {!matches.length && value.trim() ? <p className="px-3 py-2 text-sm text-muted-foreground">No matching ingredient. “{value.trim()}” will be saved as a new ingredient.</p> : null}
    </div> : null}
    {canonicalIngredientId ? <span className="text-xs text-muted-foreground">Matches an existing ingredient</span> : null}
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

  return <label className="relative space-y-2">
    <span className="text-sm font-medium">Measurement</span>
    <Input
      name="unit"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search measurements, e.g. cup"
      aria-label="Measurement"
      {...combobox.inputProps}
    />
    {combobox.isOpen ? <div {...combobox.listProps} className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
      {matches.map((option, index) => <button key={option.value} type="button" {...combobox.getOptionProps(index)} className={cn("block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-secondary", index === combobox.activeIndex && "bg-secondary")}>
        {option.label}<span className="ml-2 text-muted-foreground">{option.aliases.join(", ")}</span>
      </button>)}
      {!matches.length && value.trim() ? <p className="px-3 py-2 text-sm text-muted-foreground">No matching measurement. “{value.trim()}” will be saved as a new measurement.</p> : null}
    </div> : null}
    {!hasExactMatch && value.trim() ? <span className="text-xs text-muted-foreground">New measurement</span> : null}
  </label>;
}

function ParsePageButton({ aiEnabled }: { aiEnabled: boolean }) {
  const { pending } = useFormStatus();

  return <Button type="submit" disabled={!aiEnabled || pending}>
    {pending ? "Parsing with AI..." : "Parse current page with AI"}
  </Button>;
}
