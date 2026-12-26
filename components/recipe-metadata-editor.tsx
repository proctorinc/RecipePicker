"use client";

import {
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import { Bookmark, Check, Hash, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useCombobox } from "@/components/use-combobox";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { RecipeDescription } from "@/components/recipe-description";
import {
  PHOTO_BUTTON_CLASS,
  RecipeHero,
  RecipeHeroTitle,
  RecipeStickyBar,
  recipeTitleClass,
  type RecipePhoto,
} from "@/components/recipe-hero";
import { useSettledPhoto } from "@/components/recipe-page-skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  saveRecipeMetadataAction,
  saveRecipeTagsAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { cn } from "@/lib/utils";
import { SAVE_FOR_LATER_TAG_NORMALIZED_NAME } from "@/lib/recipe-tags";

const initialActionState: ActionState = {
  status: "idle",
  message: "",
};

const TAG_SUGGESTION_LIMIT = 12;
const TAG_CLASS =
  "press inline-flex h-11 items-center gap-1.5 rounded-full bg-secondary px-4 text-sm font-semibold text-secondary-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

export const RecipeEditingContext = createContext({
  isEditing: false,
  formId: "",
  contentResetVersion: 0,
  setHasContentChanges: (_hasChanges: boolean) => {},
});

type RecipeMetadataEditorProps = {
  recipeId: string;
  title: string;
  description: string | null;
  tags: Array<{ tagId: string; name: string }>;
  availableTags: Array<{ tagId: string; name: string }>;
  photo: RecipePhoto;
  /** Buttons on the photo, beside the edit button. */
  photoControls?: React.ReactNode;
  photoBadge?: React.ReactNode;
  summary?: React.ReactNode;
  byline?: React.ReactNode;
  content?: React.ReactNode;
};

export function RecipeMetadataEditor({
  recipeId,
  title,
  description,
  tags,
  availableTags,
  photo,
  photoControls,
  photoBadge,
  summary,
  byline,
  content,
}: RecipeMetadataEditorProps) {
  useSettledPhoto();
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftDescription, setDraftDescription] = useState(description ?? "");
  const [displayTitle, setDisplayTitle] = useState(title);
  const [displayDescription, setDisplayDescription] = useState(
    description ?? "",
  );
  const [hasContentChanges, setHasContentChanges] = useState(false);
  const [contentResetVersion, setContentResetVersion] = useState(0);
  const [saveChoiceOpen, setSaveChoiceOpen] = useState(false);
  const [state, formAction, pending] = useSafeActionState(
    saveRecipeMetadataAction,
    initialActionState,
  );
  const [, startTransition] = useTransition();
  const submittedRef = useRef({ title, description: description ?? "" });
  const formId = `recipe-metadata-${recipeId}`;

  useEffect(() => {
    setDraftTitle(title);
    setDraftDescription(description ?? "");
    setDisplayTitle(title);
    setDisplayDescription(description ?? "");
    setHasContentChanges(false);
  }, [description, title]);

  useActionResult(state, (result) => {
    if (result.status !== "success") {
      toast.error(result.message);
      return;
    }

    setDisplayTitle(submittedRef.current.title);
    setDisplayDescription(submittedRef.current.description);
    setIsEditing(false);
    setHasContentChanges(false);
    toast.success(result.message);
  });

  useLayoutEffect(() => {
    if (!isEditing) {
      return;
    }

    for (const element of [titleRef.current, descriptionRef.current]) {
      if (!element) {
        continue;
      }

      element.style.height = "0px";
      element.style.height = `${element.scrollHeight}px`;
    }
  }, [draftDescription, draftTitle, isEditing]);

  const hasMetadataChanges =
    draftTitle.trim() !== displayTitle.trim() ||
    draftDescription.trim() !== displayDescription.trim();
  const hasChanges = hasMetadataChanges || hasContentChanges;

  function save(versionMode: "update" | "new") {
    const form = formRef.current;
    if (!form || !hasChanges || pending) return;
    const formData = new FormData(form);
    formData.set("versionMode", versionMode);
    if (!hasContentChanges) {
      formData.delete("ingredientsJson");
      formData.delete("stepsJson");
    }
    submittedRef.current = { title: draftTitle.trim(), description: draftDescription.trim() };
    startTransition(() => formAction(formData));
    setSaveChoiceOpen(false);
  }

  function startEditing() {
    setDraftTitle(displayTitle);
    setDraftDescription(displayDescription);
    setHasContentChanges(false);
    setIsEditing(true);
  }

  function cancelEditing() {
    setDraftTitle(displayTitle);
    setDraftDescription(displayDescription);
    setHasContentChanges(false);
    setContentResetVersion((version) => version + 1);
    setSaveChoiceOpen(false);
    setIsEditing(false);
  }

  return (
    <RecipeEditingContext.Provider
      value={{ isEditing, formId, contentResetVersion, setHasContentChanges }}
    >
      <form
        id={formId}
        ref={formRef}
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          if (hasChanges) setSaveChoiceOpen(true);
        }}
      >
        <input type="hidden" name="recipeId" value={recipeId} />
        <RecipeHero
          photo={photo}
          alt={title}
          showBack
          controls={
            isEditing ? null : (
              <>
                {photoControls}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={PHOTO_BUTTON_CLASS}
                  disabled={pending}
                  aria-label="Edit recipe"
                  title="Edit recipe"
                  onClick={startEditing}
                >
                  <Icon icon={Pencil} />
                </Button>
              </>
            )
          }
        >
          {photoBadge}
          {isEditing ? (
            <Textarea
              ref={titleRef}
              form={formId}
              name="title"
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              placeholder="Add a recipe title"
              aria-label="Recipe title"
              rows={2}
              className={cn(
                recipeTitleClass(displayTitle),
                "min-h-0 resize-none overflow-hidden rounded-tile border-2 border-dashed border-white/60 bg-transparent px-3 py-2 placeholder:text-white/70 focus-visible:ring-white",
              )}
            />
          ) : (
            <RecipeHeroTitle>{displayTitle}</RecipeHeroTitle>
          )}
        </RecipeHero>
      </form>
      <RecipeStickyBar photo={photo} title={displayTitle} showBack />

      <Dialog open={saveChoiceOpen} onOpenChange={setSaveChoiceOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save recipe changes</DialogTitle>
            <DialogDescription>
              Choose whether to save these changes to the current version or
              create a new version with them.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-6 flex flex-col gap-2.5">
            <Button
              type="button"
              size="lg"
              disabled={pending}
              onClick={() => save("update")}
            >
              Save current version
            </Button>
            <Button
              type="button"
              size="lg"
              variant="secondary"
              disabled={pending}
              onClick={() => save("new")}
            >
              Create a new version
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {summary}

      <div
        className="stagger animate-rise space-y-4 px-2 md:px-0"
        style={{ "--i": 2 } as CSSProperties}
      >
        {byline}
        {isEditing ? (
          <Textarea
            ref={descriptionRef}
            form={formId}
            name="description"
            value={draftDescription}
            onChange={(event) => setDraftDescription(event.target.value)}
            placeholder="Add a short description for this recipe."
            aria-label="Description"
            rows={4}
            className="min-h-[7.5rem] max-w-3xl resize-none overflow-hidden bg-card leading-relaxed"
          />
        ) : displayDescription.trim() ? (
          <div className="max-w-3xl">
            <RecipeDescription description={displayDescription} />
          </div>
        ) : null}

        <RecipeTags
          recipeId={recipeId}
          initialTags={tags}
          availableTags={availableTags}
        />
      </div>

      {content}

      {isEditing ? (
        <div className="pointer-events-none fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-40 md:bottom-6">
          <div
            role="group"
            aria-label="Editing recipe"
            className="pointer-events-auto mx-auto grid max-w-md animate-rise grid-cols-2 gap-1.5 rounded-full bg-card p-1.5 shadow-control"
          >
            <Button type="button" variant="secondary" disabled={pending} onClick={cancelEditing}>
              Cancel
            </Button>
            <Button type="button" disabled={pending || !hasChanges} onClick={() => setSaveChoiceOpen(true)}>
              {pending ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      ) : null}
    </RecipeEditingContext.Provider>
  );
}

function RecipeTags({
  recipeId,
  initialTags,
  availableTags,
}: {
  recipeId: string;
  initialTags: Array<{ tagId: string; name: string }>;
  availableTags: Array<{ tagId: string; name: string }>;
}) {
  const [tags, setTags] = useState(() => uniqueTagNames(initialTags));
  const [input, setInput] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [state, saveTags, pending] = useSafeActionState(
    saveRecipeTagsAction,
    initialActionState,
  );
  const [, startSaveTagsTransition] = useTransition();
  const normalizedTags = new Set(tags.map((tag) => tag.toLocaleLowerCase()));
  const suggestions = availableTags
    .filter(
      (tag) =>
        !normalizedTags.has(tag.name.toLocaleLowerCase()) &&
        tag.name.toLocaleLowerCase().includes(input.trim().toLocaleLowerCase()),
    )
    .slice(0, TAG_SUGGESTION_LIMIT);
  const combobox = useCombobox({
    options: suggestions,
    getOptionId: (tag) => tag.tagId,
    onSelect: (tag) => addTag(tag.name),
    label: "Existing tags",
    closeOnBlur: false,
  });

  useEffect(() => {
    setTags(uniqueTagNames(initialTags));
  }, [initialTags]);

  useActionResult(state, (result) => {
    if (result.status === "success") return;
    setTags(uniqueTagNames(initialTags));
    toast.error(result.message);
  });

  function save(nextTags: string[]) {
    const formData = new FormData();
    formData.set("recipeId", recipeId);
    formData.set("tagsJson", JSON.stringify(nextTags));
    setTags(nextTags);
    setSelectedTag(null);
    startSaveTagsTransition(() => {
      saveTags(formData);
    });
  }

  function addTag(raw: string) {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name || normalizedTags.has(name.toLocaleLowerCase())) {
      setInput("");
      return;
    }
    const existing = availableTags.find(
      (tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    save([...tags, existing?.name ?? name]);
    setInput("");
    setIsAdding(false);
  }

  return (
    <section aria-label="Recipe tags">
      <div className="flex flex-wrap items-center gap-2">
        {tags.map((tag) => (
          <button
            key={tag}
            type="button"
            disabled={pending}
            onClick={() =>
              selectedTag === tag
                ? save(tags.filter((value) => value !== tag))
                : setSelectedTag(tag)
            }
            className={cn(
              TAG_CLASS,
              selectedTag === tag && "bg-foreground text-background hover:bg-foreground",
            )}
            aria-label={
              selectedTag === tag ? `Remove ${tag} tag` : `Select ${tag} tag`
            }
          >
            <Icon
              icon={
                tag.toLocaleLowerCase() === SAVE_FOR_LATER_TAG_NORMALIZED_NAME
                  ? Bookmark
                  : Hash
              }
              size="xs"
              className={
                tag.toLocaleLowerCase() === SAVE_FOR_LATER_TAG_NORMALIZED_NAME
                  ? "fill-current"
                  : undefined
              }
            />
            {tag}
            {selectedTag === tag ? <Icon icon={X} size="sm" /> : null}
          </button>
        ))}
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setIsAdding((open) => !open);
            // Suggestions show right away, before anything is typed.
            combobox.open();
          }}
          className="press inline-flex h-11 items-center gap-1 rounded-full border border-dashed border-input px-4 text-sm font-semibold outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          aria-label="Add tag"
        >
          <Icon icon={Plus} size="sm" />
          Tag
        </button>
      </div>
      <Dialog
        open={isAdding}
        onOpenChange={(open) => {
          setIsAdding(open);
          if (!open) setInput("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a tag</DialogTitle>
            <DialogDescription>
              Choose an existing tag or create a new one for this recipe.
            </DialogDescription>
          </DialogHeader>
          <form
            className="mt-5 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              addTag(input);
            }}
          >
            <Input
              autoFocus
              {...combobox.inputProps}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === ",") {
                  event.preventDefault();
                  addTag(input);
                } else if (!pending) {
                  combobox.inputProps.onKeyDown(event);
                }
              }}
              placeholder="Add a tag"
              aria-label="Tag name"
            />
            {suggestions.length > 0 ? combobox.isOpen ? (
              <div {...combobox.listProps} className="flex flex-wrap gap-2">
                {suggestions.map((tag, index) => (
                  <button
                    key={tag.tagId}
                    type="button"
                    disabled={pending}
                    {...combobox.getOptionProps(index)}
                    className={cn(
                      TAG_CLASS,
                      index === combobox.activeIndex && "bg-foreground text-background hover:bg-foreground",
                    )}
                  >
                    <Icon
                      icon={
                        tag.name.toLocaleLowerCase() ===
                        SAVE_FOR_LATER_TAG_NORMALIZED_NAME
                          ? Bookmark
                          : Hash
                      }
                      size="xs"
                      className={
                        tag.name.toLocaleLowerCase() ===
                        SAVE_FOR_LATER_TAG_NORMALIZED_NAME
                          ? "fill-current"
                          : undefined
                      }
                    />
                    {tag.name}
                  </button>
                ))}
              </div>
            ) : null : input.trim() ? (
              <p className="text-sm text-muted-foreground">
                No existing tags match this search.
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" disabled={pending || !input.trim()}>
                <Icon icon={Check} size="sm" />
                Add tag
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function uniqueTagNames(tags: Array<{ name: string }>) {
  const names = new Set<string>();

  return tags.reduce<string[]>((uniqueNames, tag) => {
    const normalizedName = tag.name.toLocaleLowerCase();
    if (names.has(normalizedName)) return uniqueNames;

    names.add(normalizedName);
    uniqueNames.push(tag.name);
    return uniqueNames;
  }, []);
}
