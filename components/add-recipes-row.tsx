"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Textarea } from "@/components/ui/textarea";
import type { RecipeImportItem } from "@/lib/recipe-import-list";

const statusBadges = {
  importing: { label: "Importing", variant: "secondary" },
  ready: { label: "Ready", variant: "success" },
  needs_review: { label: "Needs review", variant: "warning" },
  duplicate: { label: "Already in your library", variant: "outline" },
  failed: { label: "Couldn't import", variant: "destructive" },
} as const;

type PasteResult = { title: string | null; status: "ready" | "needs_review" };

export function AddRecipesRow({ item, onPasted }: { item: RecipeImportItem; onPasted: (result: PasteResult) => void }) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [isPasteOpen, setIsPasteOpen] = useState(false);
  const pasteId = useId();
  const badge = statusBadges[item.status];
  const name = item.title || shortenLink(item.url);
  const canOpen = item.status === "ready" || item.status === "needs_review" || item.status === "duplicate";
  const canPaste = item.status === "failed" && item.canPaste;

  function handlePasted(result: PasteResult) {
    setIsPasteOpen(false);
    onPasted(result);
    // The focused button is about to disappear, so keep keyboard users on this row.
    rowRef.current?.focus();
  }

  return (
    <li
      ref={rowRef}
      tabIndex={-1}
      className="animate-fade space-y-3 rounded-tile py-4 outline-none last:pb-0 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{name}</p>
          {item.title ? <p className="truncate text-sm text-muted-foreground">{shortenLink(item.url)}</p> : null}
          <Badge variant={badge.variant} className="gap-1.5">
            {item.status === "importing" ? <Icon icon={Loader2} size="xs" className="animate-spin motion-reduce:animate-none" /> : null}
            {badge.label}
          </Badge>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {canOpen ? (
            <AppTransitionLink
              href={`/recipe/${item.recipeId}`}
              aria-label={`Open ${name}`}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
              pendingClassName="opacity-75"
            >
              Open recipe
            </AppTransitionLink>
          ) : null}
          {canPaste ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={isPasteOpen}
              aria-controls={isPasteOpen ? pasteId : undefined}
              onClick={() => setIsPasteOpen((open) => !open)}
            >
              {isPasteOpen ? "Close" : "Paste the text"}
            </Button>
          ) : null}
        </div>
      </div>
      {item.message ? <p className="text-muted-foreground">{item.message}</p> : null}
      {canPaste && isPasteOpen ? <PasteRecipeForm id={pasteId} recipeId={item.recipeId} name={name} onPasted={handlePasted} /> : null}
    </li>
  );
}

function PasteRecipeForm({ id, recipeId, name, onPasted }: {
  id: string;
  recipeId: string;
  name: string;
  onPasted: (result: PasteResult) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (isSaving || !text.trim()) return;
    setIsSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/recipes/${encodeURIComponent(recipeId)}/paste`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body = await response.json().catch(() => null) as (Partial<PasteResult> & { message?: string }) | null;
      if (!response.ok || !body?.status) throw new Error(body?.message || "We couldn't read that recipe. Try again.");
      onPasted({ title: body.title ?? null, status: body.status });
    } catch (cause) {
      setError(cause instanceof TypeError
        ? "We couldn't reach the server. Check your connection and try again."
        : (cause as Error).message);
      setIsSaving(false);
    }
  }

  return (
    <form id={id} onSubmit={save} className="animate-rise space-y-3">
      <p id={`${id}-help`} className="text-muted-foreground">
        Copy the ingredients and steps from the page and paste them here.
      </p>
      <Textarea
        autoFocus
        aria-label={`Recipe text for ${name}`}
        aria-describedby={`${id}-help`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        readOnly={isSaving}
        className="min-h-40 leading-relaxed"
      />
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <Button type="submit" disabled={isSaving || !text.trim()}>
        {isSaving ? "Reading recipe…" : "Save recipe"}
      </Button>
    </form>
  );
}

function shortenLink(url: string) {
  return url.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "") || "Recipe";
}
