"use client";

import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { Loader2, Plus } from "lucide-react";

import { AddRecipesRow } from "@/components/add-recipes-row";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Textarea } from "@/components/ui/textarea";
import { nextPollDelay } from "@/lib/parse-job-polling";
import {
  addImportResults,
  applyImportUpdates,
  restoreImportItems,
  serializeImportItems,
  summarizeImports,
  toBatches,
  type RecipeImportItem,
  type RecipeImportResult,
  type RecipeImportUpdate,
} from "@/lib/recipe-import-list";
import { splitRecipeLinks } from "@/lib/recipe-links";

const STORAGE_KEY = "recipe-picker:recipe-imports:v1";
const FIRST_POLL_DELAY_MS = 2_000;

export function AddRecipesLinks({ initialText }: { initialText: string }) {
  const [text, setText] = useState(initialText);
  // Null until saved imports are loaded, so an empty list never overwrites them.
  const [savedItems, setItems] = useState<RecipeImportItem[] | null>(null);
  const [invalidLinks, setInvalidLinks] = useState<RecipeImportResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const items = savedItems ?? [];
  const links = splitRecipeLinks(text);

  useEffect(() => {
    setItems(restoreImportItems(readStorage()));
  }, []);

  useEffect(() => {
    if (savedItems) writeStorage(serializeImportItems(savedItems));
  }, [savedItems]);

  const isRetrying = useImportPolling(items, setItems);

  async function addRecipes(event: FormEvent) {
    event.preventDefault();
    if (isAdding || links.length === 0) return;
    setIsAdding(true);
    setError(null);
    setInvalidLinks([]);

    const results: RecipeImportResult[] = [];
    let unsent: string[] = [];
    const batches = toBatches(links);
    for (const [index, urls] of batches.entries()) {
      try {
        const response = await fetch("/api/recipes/import-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ urls }),
        });
        const body = await response.json().catch(() => null) as
          { results?: RecipeImportResult[]; queueError?: string | null; message?: string } | null;
        if (!response.ok || !body?.results) throw new Error(body?.message || "We couldn't add those links. Try again.");
        results.push(...body.results);
        if (body.queueError) setError(body.queueError);
      } catch (cause) {
        setError(cause instanceof TypeError
          ? "We couldn't reach the server. Check your connection and try again."
          : (cause as Error).message);
        unsent = batches.slice(index).flat();
        break;
      }
    }

    const invalid = results.filter((result) => result.status === "invalid");
    setItems((current) => addImportResults(current ?? [], results));
    setInvalidLinks(invalid);
    setText([...invalid.map((result) => result.url), ...unsent].join("\n"));
    setIsAdding(false);
    if (results.length > 0) removePrefillFromUrl();
  }

  return (
    <div className="space-y-6">
      <Card className="bg-white/85">
        <CardHeader>
          <CardTitle>Paste recipe links</CardTitle>
          <CardDescription id="recipe-links-help">
            Add one link or a whole list. We&apos;ll read each page and save the recipe for you.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={addRecipes} className="space-y-4">
            <Textarea
              aria-label="Recipe links"
              aria-describedby={invalidLinks.length > 0 ? "recipe-links-help recipe-links-invalid" : "recipe-links-help"}
              aria-invalid={invalidLinks.length > 0 || undefined}
              value={text}
              onChange={(event) => setText(event.target.value)}
              readOnly={isAdding}
              placeholder={"https://example.com/tomato-soup\nhttps://example.com/apple-pie"}
              className="min-h-36 break-all text-base sm:text-sm"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            {invalidLinks.length > 0 ? (
              <div id="recipe-links-invalid" role="alert" className="rounded-[18px] bg-destructive/10 px-4 py-3 text-sm text-destructive">
                <p className="font-medium">{invalidLinks.length === 1 ? "This link can't be used:" : "These links can't be used:"}</p>
                <ul className="mt-1 space-y-1">
                  {invalidLinks.map((link, index) => (
                    <li key={`${link.url}-${index}`} className="break-words [overflow-wrap:anywhere]">
                      {link.url}{link.message ? ` – ${link.message}` : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="rounded-[18px] bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p aria-live="polite" className="text-sm text-muted-foreground">
                {links.length > 0
                  ? `${links.length} ${links.length === 1 ? "link" : "links"} found`
                  : text.trim() ? "No links found yet" : null}
              </p>
              <Button type="submit" disabled={isAdding || links.length === 0} className="w-full sm:w-auto">
                <Icon icon={isAdding ? Loader2 : Plus} size="sm" className={isAdding ? "animate-spin" : undefined} />
                {isAdding ? "Adding…" : "Add recipes"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <section aria-label="Your imports" className="space-y-3">
        <p role="status" className="px-2 text-sm text-muted-foreground">
          {summarizeImports(items)}
          {isRetrying ? " We're having trouble checking progress and will keep trying." : null}
        </p>
        {items.length > 0 ? (
          <ul className="space-y-3">
            {items.map((item) => (
              <AddRecipesRow
                key={item.recipeId}
                item={item}
                onPasted={(result) => setItems((current) => (current ?? []).map((existing) =>
                  existing.recipeId === item.recipeId
                    ? { ...existing, ...result, canPaste: false, message: null }
                    : existing))}
              />
            ))}
          </ul>
        ) : null}
        {items.some((item) => item.status !== "importing") ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setItems(items.filter((item) => item.status === "importing"))}
          >
            Clear finished
          </Button>
        ) : null}
      </section>
    </div>
  );
}

/** Checks unfinished imports while the tab is visible, slowing down until something changes. */
function useImportPolling(
  items: RecipeImportItem[],
  setItems: Dispatch<SetStateAction<RecipeImportItem[] | null>>,
) {
  const [isRetrying, setIsRetrying] = useState(false);
  const activeIds = items.filter((item) => item.status === "importing").map((item) => item.recipeId).join(",");

  useEffect(() => {
    setIsRetrying(false);
    if (!activeIds) return;
    const controller = new AbortController();
    let delay = FIRST_POLL_DELAY_MS;
    let timer: number | undefined;
    let isPolling = false;

    function schedule() {
      window.clearTimeout(timer);
      if (controller.signal.aborted || document.visibilityState !== "visible") return;
      timer = window.setTimeout(poll, delay);
      delay = nextPollDelay(delay);
    }

    async function poll() {
      isPolling = true;
      try {
        for (const ids of toBatches(activeIds.split(","))) {
          const query = new URLSearchParams({ ids: ids.join(",") });
          const response = await fetch(`/api/recipes/import-batch?${query}`, { signal: controller.signal });
          if (!response.ok) throw new Error(`Import status returned ${response.status}.`);
          const { items: updates } = await response.json() as { items: RecipeImportUpdate[] };
          if (controller.signal.aborted) return;
          setItems((current) => applyImportUpdates(current ?? [], ids, updates));
        }
        setIsRetrying(false);
      } catch {
        if (controller.signal.aborted) return;
        setIsRetrying(true);
      }
      isPolling = false;
      schedule();
    }

    function handleVisibilityChange() {
      delay = FIRST_POLL_DELAY_MS;
      if (!isPolling) schedule();
    }

    schedule();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeIds, setItems]);

  return isRetrying;
}

/** Without this, a reload would put links that were already added back in the box. */
function removePrefillFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("url")) return;
  url.searchParams.delete("url");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function readStorage() {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(value: string) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Storage can be blocked or full. Imports still run; only the list is lost on reload.
  }
}
