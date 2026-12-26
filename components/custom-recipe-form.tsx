"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus } from "lucide-react";
import { toast } from "sonner";

import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";
import { createCustomRecipeAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { downscaleImageFile } from "@/lib/client-image";
import { toIso8601Duration } from "@/lib/recipe-duration";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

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
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const latestImageSelection = useRef(0);
  const [publishToPinterest, setPublishToPinterest] = useState(false);
  const [boardId, setBoardId] = useState("");
  const [hasLoadedDraft, setHasLoadedDraft] = useState(false);
  const canPublishNow = canPublish && boards.length > 0;
  const isPublishing = canPublishNow && publishToPinterest;
  const [state, formAction, pending] = useSafeActionState(createCustomRecipeAction, initialState);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<{ draft: RecipeDraft; publishToPinterest: boolean; boardId: string }>;
        if (parsed.draft) setDraft({ ...emptyDraft, ...parsed.draft });
        if (typeof parsed.publishToPinterest === "boolean") setPublishToPinterest(parsed.publishToPinterest);
        if (typeof parsed.boardId === "string") setBoardId(parsed.boardId);
      }
    } catch {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } finally {
      setHasLoadedDraft(true);
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedDraft) return;
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ draft, publishToPinterest, boardId }));
  }, [boardId, draft, hasLoadedDraft, publishToPinterest]);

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

  function removeImage() {
    latestImageSelection.current += 1;
    setIsPreparingImage(false);
    setFile(null);
    update("imageUrl", "");
  }

  // The file input is cleared once a photo is prepared, so the image is sent from state.
  function submit(formData: FormData) {
    if (file) formData.set("image", file);
    formAction(formData);
  }

  return (
    <form onSubmit={submitWithoutReset(submit)} className="space-y-6">
      <Card className="bg-white/85"><CardHeader><CardTitle>Recipe details</CardTitle></CardHeader><CardContent className="grid gap-4">
        <Input aria-label="Recipe title" name="title" value={draft.title} onChange={(event) => update("title", event.target.value)} placeholder="Recipe title" required />
        <Textarea aria-label="Description" name="description" value={draft.description} onChange={(event) => update("description", event.target.value)} placeholder="A short description (optional)" />
        <Input aria-label="Original recipe URL" name="sourceUrl" value={draft.sourceUrl} onChange={(event) => update("sourceUrl", event.target.value)} placeholder="Original recipe URL (optional)" type="url" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input aria-label="Servings" name="yieldText" value={draft.yieldText} onChange={(event) => update("yieldText", event.target.value)} placeholder="Servings" />
          <Input aria-label="Prep time" value={draft.prepTime} onChange={(event) => update("prepTime", event.target.value)} placeholder="Prep time (15 min)" /><input type="hidden" name="prepTime" value={toIso8601Duration(draft.prepTime) ?? draft.prepTime} />
          <Input aria-label="Cook time" value={draft.cookTime} onChange={(event) => update("cookTime", event.target.value)} placeholder="Cook time (30 min)" /><input type="hidden" name="cookTime" value={toIso8601Duration(draft.cookTime) ?? draft.cookTime} />
          <Input aria-label="Total time" value={draft.totalTime} onChange={(event) => update("totalTime", event.target.value)} placeholder="Total time (1 hr 15 min)" /><input type="hidden" name="totalTime" value={toIso8601Duration(draft.totalTime) ?? draft.totalTime} />
        </div>
      </CardContent></Card>

      <Card className="bg-white/85"><CardHeader><CardTitle>Image (optional)</CardTitle><CardDescription>JPG, PNG, or WebP images. Large photos are resized automatically.</CardDescription></CardHeader><CardContent className="space-y-3">
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-[22px] border border-dashed border-border bg-secondary/25 px-4 py-8 text-sm font-medium"><ImagePlus className="size-5" />{isPreparingImage ? "Preparing image…" : file ? file.name : "Choose an image"}<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void chooseImage(event.currentTarget)} /></label>
        <input type="hidden" name="imageUrl" value={draft.imageUrl} />
        {draft.imageUrl && !file ? <img src={draft.imageUrl} referrerPolicy="no-referrer" alt="Recipe" className="h-48 w-full rounded-[22px] object-cover" /> : null}
        {file || draft.imageUrl ? <Button type="button" variant="ghost" size="sm" onClick={removeImage}>Remove image</Button> : null}
      </CardContent></Card>

      <div className="grid gap-6 lg:grid-cols-2"><Card className="bg-white/85"><CardHeader><CardTitle>Ingredients</CardTitle><CardDescription>One ingredient per line.</CardDescription></CardHeader><CardContent><Textarea value={draft.ingredients} onChange={(event) => update("ingredients", event.target.value)} aria-label="Ingredients, one per line" className="min-h-64" placeholder={"2 cups flour\n1 tsp salt"} required /><input type="hidden" name="ingredientsJson" value={JSON.stringify(draft.ingredients.split("\n"))} /></CardContent></Card>
        <Card className="bg-white/85"><CardHeader><CardTitle>Instructions</CardTitle><CardDescription>One step per line.</CardDescription></CardHeader><CardContent><Textarea value={draft.steps} onChange={(event) => update("steps", event.target.value)} aria-label="Instructions, one step per line" className="min-h-64" placeholder={"Preheat the oven.\nMix the ingredients."} required /><input type="hidden" name="stepsJson" value={JSON.stringify(draft.steps.split("\n"))} /></CardContent></Card></div>

      {canPublishNow ? (
        <Card className="bg-white/85"><CardHeader><CardTitle>Pinterest</CardTitle><CardDescription>You can also post this recipe to one of your synced boards.</CardDescription></CardHeader><CardContent className="flex flex-col gap-4">
          <label className="flex items-center gap-3 text-sm font-medium"><input type="checkbox" checked={publishToPinterest} onChange={(event) => setPublishToPinterest(event.target.checked)} /> Publish to Pinterest</label>
          {isPublishing ? <select aria-label="Pinterest board" name="boardId" required value={boardId} onChange={(event) => setBoardId(event.target.value)} className="h-12 rounded-full border border-border bg-background px-5 text-sm"><option value="">Choose a synced board</option>{boards.map((board) => <option key={board.boardId} value={board.boardId}>{board.name}</option>)}</select> : null}
        </CardContent></Card>
      ) : null}
      <Button disabled={pending || isPreparingImage} className="w-full sm:w-auto">
        {isPublishing ? (pending ? "Publishing…" : "Publish recipe") : (pending ? "Saving…" : "Save recipe")}
      </Button>
    </form>
  );
}
