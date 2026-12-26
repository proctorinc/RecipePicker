"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { EmptyNote } from "@/components/settings-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { useCombobox } from "@/components/use-combobox";
import { cn } from "@/lib/utils";
import { mergeCanonicalIngredientsAction, removeUnusedProvisionalIngredientsAction, reparentCanonicalIngredientAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import type { CanonicalIngredientOption, IngredientCatalogItemView, IngredientCatalogPageView } from "@/types/view-models";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const idle: ActionState = { status: "idle", message: "" };

const OPTION_LIST_CLASS = "max-h-56 overflow-y-auto rounded-tile border border-input p-1";

function optionClass(isActive: boolean) {
  return cn("block min-h-11 w-full rounded-tile px-3 py-2 text-left hover:bg-secondary", isActive && "bg-secondary");
}

function notify(result: ActionState) {
  if (result.status === "success") toast.success(result.message);
  else toast.error(result.message);
}

export function IngredientCatalog({ catalog, recipeId }: { catalog: IngredientCatalogPageView; recipeId?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(catalog.query);
  const [cleanupState, cleanup] = useSafeActionState(removeUnusedProvisionalIngredientsAction, idle);
  useActionResult(cleanupState, notify);
  const navigate = (page: number) => {
    const params = new URLSearchParams();
    if (recipeId) params.set("recipeId", recipeId);
    if (query.trim()) params.set("catalogQuery", query.trim());
    if (page > 1) params.set("catalogPage", String(page));
    // The catalog sits below the review queue, so stay with it instead of jumping to the top.
    router.push(`/settings/ingredients${params.size ? `?${params.toString()}` : ""}`, { scroll: false });
    document.getElementById("catalog")?.scrollIntoView();
  };
  return (
    <div className="space-y-4">
      <form onSubmit={(event) => { event.preventDefault(); navigate(1); }} className="flex gap-2">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, alias or family" aria-label="Search ingredient catalog" />
        <Button type="submit" variant="secondary" className="h-12">Search</Button>
      </form>
      {catalog.items.length === 0 ? <EmptyNote>No ingredients found.</EmptyNote> : (
        <ul className="divide-y divide-border">
          {catalog.items.map((item) => <CatalogRow key={item.canonicalIngredientId} item={item} />)}
        </ul>
      )}
      {catalog.totalCount ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[0.9375rem] text-muted-foreground">
          <p>{(catalog.page - 1) * catalog.pageSize + 1}–{(catalog.page - 1) * catalog.pageSize + catalog.items.length} of {catalog.totalCount}</p>
          {catalog.totalPages > 1 ? (
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" disabled={catalog.page <= 1} onClick={() => navigate(catalog.page - 1)}>Previous</Button>
              <Button type="button" variant="secondary" disabled={catalog.page >= catalog.totalPages} onClick={() => navigate(catalog.page + 1)}>Next</Button>
            </div>
          ) : null}
        </div>
      ) : null}
      <form
        action={cleanup}
        onSubmit={(event) => { if (!window.confirm("Remove unused provisional ingredients? Confirmed ingredients and anything still used will be kept.")) event.preventDefault(); }}
        className="space-y-3 border-t border-border pt-4"
      >
        <p className="text-[0.9375rem] text-muted-foreground">
          <Link className="font-medium text-foreground underline underline-offset-4" href="/settings/recipes">Re-parse your recipes</Link> first, then clear out provisional ingredients nothing uses.
        </p>
        <Button type="submit" variant="secondary">Remove unused ingredients</Button>
      </form>
    </div>
  );
}

function CatalogRow({ item }: { item: IngredientCatalogItemView }) {
  const [mergeState, merge] = useSafeActionState(mergeCanonicalIngredientsAction, idle); const [parentState, reparent] = useSafeActionState(reparentCanonicalIngredientAction, idle);
  const [open, setOpen] = useState(false);
  const [familyQuery, setFamilyQuery] = useState(item.parentDisplayName ?? "");
  const [familyOptions, setFamilyOptions] = useState<CanonicalIngredientOption[]>([]);
  const [parentCanonicalIngredientId, setParentCanonicalIngredientId] = useState(item.parentCanonicalIngredientId ?? "");
  const [mergeQuery, setMergeQuery] = useState("");
  const [mergeOptions, setMergeOptions] = useState<CanonicalIngredientOption[]>([]);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const familyCombobox = useCombobox({
    options: familyOptions,
    getOptionId: (option) => option.canonicalIngredientId,
    onSelect: (family) => { setParentCanonicalIngredientId(family.canonicalIngredientId); setFamilyQuery(family.displayName); },
    label: "Families",
    closeOnBlur: false,
  });
  const mergeCombobox = useCombobox({
    options: mergeOptions,
    getOptionId: (option) => option.canonicalIngredientId,
    onSelect: (entry) => { setMergeTargetId(entry.canonicalIngredientId); setMergeQuery(entry.displayName); },
    label: "Ingredients",
    closeOnBlur: false,
  });
  useActionResult(mergeState, (result) => { notify(result); if (result.status === "success") setOpen(false); });
  useActionResult(parentState, notify);
  useEffect(() => {
    const query = familyQuery.trim();
    if (!query) { setFamilyOptions([]); return; }
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/ingredients/search?q=${encodeURIComponent(query)}&kind=family`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json() as { items: CanonicalIngredientOption[] };
        setFamilyOptions(data.items.filter((entry) => entry.canonicalIngredientId !== item.canonicalIngredientId));
      } catch { if (!controller.signal.aborted) setFamilyOptions([]); }
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [familyQuery, item.canonicalIngredientId]);
  useEffect(() => {
    const query = mergeQuery.trim();
    if (!query) { setMergeOptions([]); return; }
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/ingredients/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json() as { items: CanonicalIngredientOption[] };
        setMergeOptions(data.items.filter((entry) => entry.canonicalIngredientId !== item.canonicalIngredientId));
      } catch { if (!controller.signal.aborted) setMergeOptions([]); }
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [item.canonicalIngredientId, mergeQuery]);
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-semibold">
          {item.displayName}
          {item.catalogStatus === "provisional" ? <span className="text-sm font-medium text-warning"> Provisional</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {item.parentDisplayName ? `Family: ${item.parentDisplayName}` : "No family"} · {item.usageCount} {item.usageCount === 1 ? "recipe" : "recipes"}
          {item.aliases.length ? ` · Also ${item.aliases.join(", ")}` : ""}
        </p>
      </div>
      <Button type="button" variant="secondary" aria-label={`Edit ${item.displayName}`} onClick={() => setOpen(true)}>Edit</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit {item.displayName}</DialogTitle>
            <DialogDescription>Put it in a family, or merge it into another ingredient.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-6">
            {item.ingredientKind !== "family" ? (
              <form action={reparent} className="space-y-2">
                <input type="hidden" name="canonicalIngredientId" value={item.canonicalIngredientId} />
                <input type="hidden" name="parentCanonicalIngredientId" value={parentCanonicalIngredientId} />
                <p className="font-medium">Family</p>
                <div className="flex gap-2">
                  <Input value={familyQuery} onChange={(event) => { setFamilyQuery(event.target.value); setParentCanonicalIngredientId(""); }} placeholder="Search a family" aria-label="Family" {...familyCombobox.inputProps} />
                  <Button className="h-12" aria-label="Save family" disabled={Boolean(familyQuery.trim()) && !parentCanonicalIngredientId}>Save</Button>
                </div>
                {familyCombobox.isOpen && familyOptions.length ? (
                  <div {...familyCombobox.listProps} className={OPTION_LIST_CLASS}>
                    {familyOptions.map((family, index) => (
                      <button key={family.canonicalIngredientId} type="button" {...familyCombobox.getOptionProps(index)} className={optionClass(index === familyCombobox.activeIndex)}>{family.displayName}</button>
                    ))}
                  </div>
                ) : null}
                <Button type="button" variant="ghost" onClick={() => { setParentCanonicalIngredientId(""); setFamilyQuery(""); }}>Remove family</Button>
              </form>
            ) : null}
            <form
              action={merge}
              onSubmit={(event) => { if (!window.confirm(`Merge ${item.displayName} into ${mergeQuery}? This cannot be undone.`)) event.preventDefault(); }}
              className="space-y-2 border-t border-border pt-5"
            >
              <input type="hidden" name="sourceCanonicalIngredientId" value={item.canonicalIngredientId} />
              <input type="hidden" name="targetCanonicalIngredientId" value={mergeTargetId} />
              <p className="font-medium">Merge into</p>
              <div className="flex gap-2">
                <Input value={mergeQuery} onChange={(event) => { setMergeQuery(event.target.value); setMergeTargetId(""); }} placeholder="Search an ingredient" aria-label="Merge into" {...mergeCombobox.inputProps} />
                <Button className="h-12" disabled={!mergeTargetId}>Merge</Button>
              </div>
              {mergeCombobox.isOpen && mergeOptions.length ? (
                <div {...mergeCombobox.listProps} className={OPTION_LIST_CLASS}>
                  {mergeOptions.map((entry, index) => (
                    <button key={entry.canonicalIngredientId} type="button" {...mergeCombobox.getOptionProps(index)} className={optionClass(index === mergeCombobox.activeIndex)}>
                      {entry.displayName}{entry.parentDisplayName ? ` · ${entry.parentDisplayName}` : ""}
                    </button>
                  ))}
                </div>
              ) : null}
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}
