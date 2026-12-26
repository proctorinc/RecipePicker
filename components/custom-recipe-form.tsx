"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus } from "lucide-react";
import { toast } from "sonner";

import { ActivityIndicator } from "@/components/activity-indicator";
import { PageGlow } from "@/components/page-glow";
import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";
import { createCustomRecipeAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { downscaleImageFile } from "@/lib/client-image";
import { toIso8601Duration } from "@/lib/recipe-duration";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";
import { useObjectUrl } from "@/lib/use-object-url";
import { cn, formatIso8601Duration } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Board = { boardId: string; name: string };
type RecipeDraft = {
  title: string; description: string; sourceUrl: string; imageUrl: string;
  yieldText: string; prepTime: string; cookTime: string; totalTime: string;
  ingredients: string; steps: string;
};

const emptyDraft: RecipeDraft = {
  title: "", description: "", sourceUrl: "", imageUrl: "", yieldText: "", prepTime: "", cookTime: "", totalTime: "", ingredients: "", steps: "",
};
const initialState: ActionState = { status: "idle", message: "" };
const DRAFT_STORAGE_KEY = "recipe-picker:create-recipe-draft:v1";

export function CustomRecipeForm({ boards, canPublish }: { boards: Board[]; canPublish: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<RecipeDraft>(emptyDraft);
  const [file, setFile] = useState<File | null>(null);
  const fileUrl = useObjectUrl(file);
  const photoUrl = fileUrl ?? (draft.imageUrl || null);
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const latestImageSelection = useRef(0);
  const [importUrl, setImportUrl] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [publishToPinterest, setPublishToPinterest] = useState(false);
  const [boardId, setBoardId] = useState("");
  const hasLoadedDraft = useRef(false);
  const [state, formAction, pending] = useSafeActionState(createCustomRecipeAction, initialState);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<{ draft: RecipeDraft; importUrl: string; publishToPinterest: boolean; boardId: string }>;
        if (parsed.draft) setDraft({ ...emptyDraft, ...parsed.draft });
        if (typeof parsed.importUrl === "string") setImportUrl(parsed.importUrl);
        if (typeof parsed.publishToPinterest === "boolean") setPublishToPinterest(parsed.publishToPinterest);
        if (typeof parsed.boardId === "string") setBoardId(parsed.boardId);
      }
    } catch {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } finally {
      hasLoadedDraft.current = true;
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedDraft.current) return;
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ draft, importUrl, publishToPinterest, boardId }));
  }, [boardId, draft, importUrl, publishToPinterest]);

  useActionResult(state, (result) => {
    if (result.status === "error") toast.error(result.message);
    if (result.status === "success" && typeof result.data?.recipeId === "string") {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      toast.success(result.message);
      router.push(`/recipe/${result.data.recipeId}`);
    }
  });

  function update(field: keyof RecipeDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function chooseImage(input: HTMLInputElement) {
    const selected = input.files?.[0];
    if (!selected) return;
    const selection = ++latestImageSelection.current;
    setIsPreparingImage(true);
    const prepared = await downscaleImageFile(selected);
    if (selection !== latestImageSelection.current) return;
    setIsPreparingImage(false);
    input.value = "";
    if (prepared.size > MAX_UPLOAD_BYTES || !ALLOWED_UPLOAD_IMAGE_TYPES.includes(prepared.type)) {
      toast.error("That image can't be used. Choose a smaller JPG, PNG, or WebP.");
      return;
    }
    setFile(prepared);
  }

  // The file input is cleared once a photo is prepared, so the image is sent from state.
  function submit(formData: FormData) {
    if (file) formData.set("image", file);
    formAction(formData);
  }

  async function importRecipe() {
    const hasDraft = Object.values(draft).some((value) => value.trim()) || file !== null;
    if (hasDraft && !window.confirm("Replace the recipe you've started with the imported one?")) return;
    setIsImporting(true);
    try {
      const response = await fetch("/api/recipes/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: importUrl }),
      });
      const result = await response.json() as Partial<RecipeDraft> & { ingredients?: string[]; steps?: string[]; message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to import that recipe.");
      setDraft({
        ...emptyDraft,
        ...result,
        sourceUrl: result.sourceUrl || importUrl,
        prepTime: formatIso8601Duration(result.prepTime) ?? "",
        cookTime: formatIso8601Duration(result.cookTime) ?? "",
        totalTime: formatIso8601Duration(result.totalTime) ?? "",
        ingredients: result.ingredients?.join("\n") || "",
        steps: result.steps?.join("\n") || "",
      });
      latestImageSelection.current += 1;
      setIsPreparingImage(false);
      setFile(null);
      toast.success("Recipe imported. Check the details, then save it.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to import that recipe.");
    } finally {
      setIsImporting(false);
    }
  }

  const pinterestNote = !canPublish
    ? "Reconnect Pinterest with publishing permission to post recipes."
    : boards.length === 0
      ? "Turn on a Pinterest board in Settings to post recipes."
      : null;

  return (
    <>
      <PageGlow key={photoUrl} imageUrl={photoUrl} />
      <Tabs defaultValue="manual" className="space-y-2.5 md:space-y-5">
        <TabsList className="grid animate-rise grid-cols-2 md:inline-grid md:min-w-96">
          <TabsTrigger value="manual">Type it in</TabsTrigger>
          <TabsTrigger value="url">Import a link</TabsTrigger>
        </TabsList>
        {/* The recipe itself is always below, so typing it in needs no panel of its own. */}
        <TabsContent value="manual" className="sr-only">Fill in the recipe below.</TabsContent>
        <TabsContent value="url">
          <Card className="space-y-3 p-5 md:p-6">
            <Field label="Link to the recipe">
              <Input
                value={importUrl}
                onChange={(event) => setImportUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && importUrl.trim() && !isImporting) void importRecipe();
                }}
                placeholder="https://example.com/recipe"
                aria-label="Recipe URL to import"
                type="url"
                enterKeyHint="go"
              />
            </Field>
            <Button type="button" className="h-12 w-full sm:w-auto" onClick={importRecipe} disabled={isImporting || !importUrl.trim()} aria-busy={isImporting || undefined}>
              {isImporting ? <ActivityIndicator size="sm" /> : null}
              {isImporting ? "Importing…" : "Import"}
            </Button>
          </Card>
        </TabsContent>

        <form onSubmit={submitWithoutReset(submit)} className="grid gap-2.5 md:gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
          <div className="grid gap-2.5 md:gap-5 lg:sticky lg:top-[calc(var(--shell-top)+1rem)]">
            <label
              className={cn(
                "press stagger relative flex animate-rise cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-panel bg-card text-center focus-within:ring-2 focus-within:ring-ring lg:aspect-[4/3]",
                photoUrl ? "aspect-[4/3]" : "min-h-44",
              )}
              style={{ "--i": 1 } as CSSProperties}
            >
              {photoUrl ? (
                <>
                  {/* Imported photos can come from any site, which the image optimizer does not allow. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img key={photoUrl} src={photoUrl} referrerPolicy="no-referrer" alt={file ? "Chosen photo" : "Imported recipe"} className="absolute inset-0 size-full animate-fade object-cover" />
                  <span className="absolute bottom-3 right-3 flex h-11 items-center gap-2 rounded-full bg-card px-4 font-semibold">
                    <Icon icon={ImagePlus} size="sm" />
                    {isPreparingImage ? "Preparing…" : "Change photo"}
                  </span>
                </>
              ) : (
                <>
                  <span className="flex size-14 items-center justify-center rounded-full bg-secondary">
                    <Icon icon={ImagePlus} size="lg" />
                  </span>
                  <span className="text-lg font-bold">{isPreparingImage ? "Preparing photo…" : "Add a photo"}</span>
                  <span className="text-sm text-muted-foreground">Required. JPG, PNG or WebP.</span>
                </>
              )}
              <input className="sr-only" type="file" aria-label="Recipe photo" accept="image/jpeg,image/png,image/webp" onChange={(event) => void chooseImage(event.currentTarget)} />
            </label>
            <input type="hidden" name="imageUrl" value={draft.imageUrl} />
          </div>

          <div className="grid gap-2.5 md:gap-5">
            <Card className="stagger grid animate-rise gap-4 p-5 md:p-6" style={{ "--i": 2 } as CSSProperties}>
              <Field label="Name">
                <Input aria-label="Recipe title" name="title" value={draft.title} onChange={(event) => update("title", event.target.value)} placeholder="Creamy shrimp orzo" required />
              </Field>
              <Field label="Description" optional>
                <Textarea aria-label="Description" name="description" value={draft.description} onChange={(event) => update("description", event.target.value)} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Servings">
                  <Input aria-label="Servings" name="yieldText" value={draft.yieldText} onChange={(event) => update("yieldText", event.target.value)} placeholder="4" />
                </Field>
                <Field label="Prep time">
                  <Input aria-label="Prep time" value={draft.prepTime} onChange={(event) => update("prepTime", event.target.value)} placeholder="15 min" />
                </Field>
                <Field label="Cook time">
                  <Input aria-label="Cook time" value={draft.cookTime} onChange={(event) => update("cookTime", event.target.value)} placeholder="30 min" />
                </Field>
                <Field label="Total time">
                  <Input aria-label="Total time" value={draft.totalTime} onChange={(event) => update("totalTime", event.target.value)} placeholder="45 min" />
                </Field>
              </div>
              <input type="hidden" name="prepTime" value={toIso8601Duration(draft.prepTime) ?? draft.prepTime} />
              <input type="hidden" name="cookTime" value={toIso8601Duration(draft.cookTime) ?? draft.cookTime} />
              <input type="hidden" name="totalTime" value={toIso8601Duration(draft.totalTime) ?? draft.totalTime} />
              <Field label="Original link" optional>
                <Input aria-label="Original recipe URL" name="sourceUrl" value={draft.sourceUrl} onChange={(event) => update("sourceUrl", event.target.value)} type="url" />
              </Field>
            </Card>

            <Card className="stagger animate-rise p-5 md:p-6" style={{ "--i": 3 } as CSSProperties}>
              <h2 className="text-2xl font-bold leading-tight">Ingredients</h2>
              <p className="mb-3 mt-1 text-sm text-muted-foreground">One per line</p>
              <Textarea value={draft.ingredients} onChange={(event) => update("ingredients", event.target.value)} aria-label="Ingredients, one per line" className="min-h-52 leading-relaxed" placeholder={"2 cups flour\n1 tsp salt"} required />
              <input type="hidden" name="ingredientsJson" value={JSON.stringify(draft.ingredients.split("\n"))} />
            </Card>

            <Card className="stagger animate-rise p-5 md:p-6" style={{ "--i": 4 } as CSSProperties}>
              <h2 className="text-2xl font-bold leading-tight">Steps</h2>
              <p className="mb-3 mt-1 text-sm text-muted-foreground">One per line</p>
              <Textarea value={draft.steps} onChange={(event) => update("steps", event.target.value)} aria-label="Instructions, one step per line" className="min-h-52 leading-relaxed" placeholder={"Preheat the oven.\nMix the ingredients."} required />
              <input type="hidden" name="stepsJson" value={JSON.stringify(draft.steps.split("\n"))} />
            </Card>

            <Card className="stagger animate-rise space-y-3 p-5 md:p-6" style={{ "--i": 5 } as CSSProperties}>
              <label className="flex min-h-11 items-center justify-between gap-3 font-semibold">
                Also publish to Pinterest
                <Switch checked={publishToPinterest} onCheckedChange={setPublishToPinterest} disabled={!canPublish || boards.length === 0} />
              </label>
              {pinterestNote ? <p className="text-sm text-muted-foreground">{pinterestNote}</p> : null}
              {publishToPinterest ? (
                <select
                  aria-label="Pinterest board"
                  name="boardId"
                  required
                  value={boardId}
                  onChange={(event) => setBoardId(event.target.value)}
                  className="h-12 w-full animate-rise rounded-full border border-input bg-background px-5 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Choose a synced board</option>
                  {boards.map((board) => <option key={board.boardId} value={board.boardId}>{board.name}</option>)}
                </select>
              ) : (
                <input type="hidden" name="boardId" value="" />
              )}
            </Card>

            {/* On phones this sits just above the navigation bar, and hides the form passing behind both. */}
            <div className="pointer-events-none sticky bottom-0 z-[35] -mx-3 -mb-[5.5rem] bg-gradient-to-t from-background from-[80%] to-transparent px-3 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-8 md:static md:m-0 md:bg-none md:p-0">
              <Button
                size="lg"
                className="pointer-events-auto w-full md:float-right md:h-12 md:w-auto"
                disabled={pending || isPreparingImage}
                aria-busy={pending || undefined}
              >
                {pending ? <ActivityIndicator size="sm" /> : null}
                {pending ? (publishToPinterest ? "Publishing…" : "Saving…") : (publishToPinterest ? "Publish recipe" : "Save recipe")}
              </Button>
            </div>
          </div>
        </form>
      </Tabs>
    </>
  );
}

function Field({ label, optional = false, children }: { label: string; optional?: boolean; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="font-semibold">
        {label}
        {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
      </span>
      {children}
    </label>
  );
}
