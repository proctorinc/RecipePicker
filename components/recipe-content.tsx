"use client";

import { useContext, useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { RecipeIngredientList } from "@/components/recipe-ingredient-list";
import { RecipeEditingContext } from "@/components/recipe-metadata-editor";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { parseAmountText, type IngredientMeasurement } from "@/lib/ingredient-parsing";
import { composeIngredient, formatScaledIngredientParts, toEditableIngredient, toSubmittedIngredient, type EditableIngredient } from "@/lib/ingredient-scaling";
import type { PublicRecipeDetailView } from "@/types/view-models";

type RecipePanel = "ingredients" | "steps";
const PANEL_OPTIONS = [
  { value: "ingredients", label: "Ingredients" },
  { value: "steps", label: "Steps" },
] as const;
const PANEL_CLASS = "rounded-panel bg-card p-5 md:block md:p-6";
/** Height of RecipeStickyBar, which the panel switch sticks under. */
const STICKY_BAR_HEIGHT = 60;

type RecipeContentProps = {
  recipe: PublicRecipeDetailView;
  emptyIngredients?: ReactNode;
  emptySteps?: ReactNode;
  showEmptySteps?: boolean;
  canReviewIngredients?: boolean;
};

export function RecipeContent({
  recipe,
  emptyIngredients = <UnavailableContent />,
  emptySteps = <UnavailableContent />,
  showEmptySteps = true,
  canReviewIngredients = false,
}: RecipeContentProps) {
  const { isEditing, formId, contentResetVersion, setHasContentChanges } = useContext(RecipeEditingContext);
  const [ingredients, setIngredients] = useState<Array<RecipeIngredientDraft>>(recipe.ingredients);
  const [steps, setSteps] = useState<Array<RecipeStepDraft>>(recipe.steps);
  const [draggedStepId, setDraggedStepId] = useState<string | null>(null);
  const [editingIngredientId, setEditingIngredientId] = useState<string | null>(null);
  const [panel, setPanel] = useState<RecipePanel>("ingredients");
  const [doneStepIds, setDoneStepIds] = useState<ReadonlySet<string>>(new Set());
  const contentRef = useRef<HTMLDivElement>(null);
  const ingredientsRef = useRef<HTMLDivElement>(null);
  const ingredientsFit = useFitsViewport(ingredientsRef);
  const hasSteps = isEditing || recipe.steps.length > 0 || showEmptySteps;

  // Page data can refresh mid-edit (saving a tag does), so drafts reset only once editing ends.
  useEffect(() => {
    if (isEditing) return;
    setIngredients(recipe.ingredients);
    setSteps(recipe.steps);
    setEditingIngredientId(null);
  }, [contentResetVersion, isEditing, recipe.ingredients, recipe.steps]);

  useEffect(() => {
    const ingredientsChanged = JSON.stringify(ingredients.map(({ id, originalText, notes, isPendingDeletion }) => ({ id, originalText, notes, isPendingDeletion })))
      !== JSON.stringify(recipe.ingredients.map(({ id, originalText, notes }) => ({ id, originalText, notes })));
    const stepsChanged = JSON.stringify(steps.map(({ id, section, text, isPendingDeletion }) => ({ id, section, text, isPendingDeletion })))
      !== JSON.stringify(recipe.steps.map(({ id, section, text }) => ({ id, section, text })));

    setHasContentChanges(isEditing && (ingredientsChanged || stepsChanged));
  }, [ingredients, isEditing, recipe.ingredients, recipe.steps, setHasContentChanges, steps]);

  /** Starts the other panel at its top when the switch is stuck under the bar. */
  function showPanel(next: RecipePanel) {
    setPanel(next);
    const contentTop = (contentRef.current?.getBoundingClientRect().top ?? 0) - STICKY_BAR_HEIGHT;
    if (contentTop < 0) window.scrollTo({ top: window.scrollY + contentTop, behavior: "instant" });
  }

  function toggleStepDone(id: string) {
    setDoneStepIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function addIngredient() {
    const ingredient = createIngredientDraft();
    setIngredients((current) => [...current, ingredient]);
    setEditingIngredientId(ingredient.id);
  }

  function updateIngredient(id: string, edited: EditableIngredient) {
    const { ingredientText, measurements, ...values } = composeIngredient(edited);
    setIngredients((current) => current.map((item) => item.id === id
      ? { ...item, ...values, measurements: measurements.map((measurement, index) => ({ ...measurement, id: `edited-${index}` })), parsedText: ingredientText, amount: null, amountValue: null, amountMaxValue: null, unit: null }
      : item));
  }

  function deleteIngredient(id: string) {
    setIngredients((current) => current.map((item) => item.id === id ? { ...item, isPendingDeletion: !item.isPendingDeletion } : item));
  }

  const editingIngredient = ingredients.find((ingredient) => ingredient.id === editingIngredientId) ?? null;

  function closeIngredientEditor(open: boolean) {
    if (open) return;
    if (editingIngredient?.id.startsWith("new-") && !editingIngredient.parsedText?.trim()) {
      setIngredients((current) => current.filter((ingredient) => ingredient.id !== editingIngredient.id));
    }
    setEditingIngredientId(null);
  }

  function addStep() {
    setSteps((current) => [...current, { id: createDraftId(), section: null, text: "" }]);
  }

  function shiftStep(index: number, offset: -1 | 1) {
    const target = steps[index + offset];
    if (target) moveStep(steps[index].id, target.id);
  }

  function moveStep(draggedId: string, targetId: string) {
    if (draggedId === targetId) return;
    setSteps((current) => {
      const fromIndex = current.findIndex((step) => step.id === draggedId);
      const toIndex = current.findIndex((step) => step.id === targetId);
      if (fromIndex < 0 || toIndex < 0) return current;
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  return (
    <div
      ref={contentRef}
      className={cn("stagger animate-rise", isEditing && "pb-16")}
      style={{ "--i": 3 } as CSSProperties}
    >
      {hasSteps ? (
        <div className="sticky top-[calc(env(safe-area-inset-top)+3.75rem)] z-30 -mx-3 bg-background px-3 pb-2.5 pt-1 md:hidden">
          <SegmentedControl
            label="Recipe section"
            className="bg-card"
            value={panel}
            onChange={showPanel}
            options={PANEL_OPTIONS}
          />
        </div>
      ) : null}
      <div className={cn("grid items-start gap-5", hasSteps && "md:grid-cols-[5fr_7fr]")}>
        <div
          ref={ingredientsRef}
          className={cn(
            PANEL_CLASS,
            hasSteps && panel !== "ingredients" ? "hidden" : "max-md:animate-fade",
            ingredientsFit && "md:sticky md:top-[calc(var(--shell-top)+1rem)]",
          )}
        >
          {isEditing ? (
            <section>
              <h2 className="mb-2 text-2xl font-bold">Ingredients</h2>
              <input form={formId} type="hidden" name="ingredientsJson" value={serializeIngredients(ingredients)} />
              <ul>
                {ingredients.map((ingredient) => {
                  const parts = formatScaledIngredientParts(ingredient, 1);
                  const name = parts.description || "New ingredient";
                  return (
                    <li key={ingredient.id} className="flex items-center gap-1 border-b py-2">
                      <p className={cn("min-w-0 flex-1 break-words", ingredient.isPendingDeletion && "text-muted-foreground line-through")}>
                        {parts.amount ? <span className="font-bold">{parts.amount} </span> : null}
                        {name}
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={ingredient.isPendingDeletion}
                        aria-label={`Edit ${name}`}
                        onClick={() => setEditingIngredientId(ingredient.id)}
                      >
                        <Icon icon={Pencil} />
                      </Button>
                      <DeleteToggle
                        name={name}
                        isDeleted={ingredient.isPendingDeletion}
                        onToggle={() => deleteIngredient(ingredient.id)}
                      />
                    </li>
                  );
                })}
              </ul>
              <Button type="button" variant="secondary" className="mt-4" onClick={addIngredient}>
                <Icon icon={Plus} size="sm" />
                Add ingredient
              </Button>
            </section>
          ) : ingredients.length > 0 ? (
            <RecipeIngredientList
              ingredients={ingredients}
              recipeId={recipe.recipeId}
              recipeTitle={recipe.title}
              sourceUrl={recipe.sourceUrl}
              canReview={canReviewIngredients}
            />
          ) : (
            <>
              <h2 className="mb-3 text-2xl font-bold">Ingredients</h2>
              {emptyIngredients}
            </>
          )}
        </div>

        {hasSteps ? (
          <div className={cn(PANEL_CLASS, panel !== "steps" ? "hidden" : "max-md:animate-fade")}>
            <h2 className="mb-3 text-2xl font-bold">Steps</h2>
            {isEditing ? (
              <section>
                <input form={formId} type="hidden" name="stepsJson" value={JSON.stringify(steps.filter((step) => !step.isPendingDeletion && (step.text.trim() || !step.id.startsWith("new-"))).map(({ id, section, text }) => ({ id, section, text })))} />
                {steps.map((step, index) => (
                  <div
                    key={step.id}
                    onDragOver={(event: DragEvent<HTMLDivElement>) => event.preventDefault()}
                    onDrop={() => {
                      if (draggedStepId) moveStep(draggedStepId, step.id);
                      setDraggedStepId(null);
                    }}
                    className={cn(
                      "space-y-2 border-b py-4 transition-opacity",
                      (step.isPendingDeletion || draggedStepId === step.id) && "opacity-50",
                    )}
                  >
                    <div className="flex items-center">
                      <button
                        type="button"
                        draggable={!step.isPendingDeletion}
                        disabled={step.isPendingDeletion}
                        onDragStart={() => setDraggedStepId(step.id)}
                        onDragEnd={() => setDraggedStepId(null)}
                        aria-label={`Reorder step ${index + 1}`}
                        className="-ml-2.5 flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                      >
                        <Icon icon={GripVertical} size="lg" />
                      </button>
                      <span className="mr-auto font-semibold">Step {index + 1}</span>
                      <Button type="button" variant="ghost" size="icon" disabled={index === 0} aria-label={`Move step ${index + 1} up`} onClick={() => shiftStep(index, -1)}>
                        <Icon icon={ArrowUp} />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" disabled={index === steps.length - 1} aria-label={`Move step ${index + 1} down`} onClick={() => shiftStep(index, 1)}>
                        <Icon icon={ArrowDown} />
                      </Button>
                      <DeleteToggle
                        name={`step ${index + 1}`}
                        isDeleted={step.isPendingDeletion}
                        onToggle={() => setSteps((current) => current.map((item) => item.id === step.id ? { ...item, isPendingDeletion: !item.isPendingDeletion } : item))}
                      />
                    </div>
                    <Textarea
                      value={step.text}
                      disabled={step.isPendingDeletion}
                      onChange={(event) => setSteps((current) => current.map((item) => item.id === step.id ? { ...item, text: event.target.value } : item))}
                      aria-label={`Step ${index + 1}`}
                      className="min-h-32"
                    />
                  </div>
                ))}
                <Button type="button" variant="secondary" className="mt-4" onClick={addStep}>
                  <Icon icon={Plus} size="sm" />
                  Add step
                </Button>
              </section>
            ) : steps.length > 0 ? (
              <ol className="-mx-2 space-y-1">
                {steps.map((step, index) => (
                  <li key={step.id}>
                    {step.section && step.section !== steps[index - 1]?.section ? (
                      <h3 className="px-2 pb-1 pt-4 text-lg font-bold">{step.section}</h3>
                    ) : null}
                    <StepRow
                      number={index + 1}
                      text={step.text}
                      isDone={doneStepIds.has(step.id)}
                      onToggle={() => toggleStepDone(step.id)}
                    />
                  </li>
                ))}
              </ol>
            ) : emptySteps}
          </div>
        ) : null}
      </div>
      <IngredientEditorDialog
        ingredient={editingIngredient}
        open={Boolean(editingIngredient)}
        onOpenChange={closeIngredientEditor}
        onSave={(edited) => {
          if (editingIngredient) updateIngredient(editingIngredient.id, edited);
          setEditingIngredientId(null);
        }}
      />
    </div>
  );
}

/** Tapping a step ticks it off, so it's easy to find your place while cooking. */
function StepRow({ number, text, isDone, onToggle }: {
  number: number;
  text: string;
  isDone: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isDone}
      onClick={onToggle}
      className="flex w-full items-start gap-3 rounded-tile p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        className={cn(
          "flex size-[2.125rem] shrink-0 items-center justify-center rounded-full text-[0.9375rem] font-bold transition-colors duration-200",
          isDone ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
        )}
      >
        {isDone ? <Icon icon={Check} size="sm" className="animate-pop" /> : number}
      </span>
      <span className={cn("min-w-0 flex-1 whitespace-pre-wrap break-words pt-1 leading-relaxed transition-colors duration-200", isDone && "text-muted-foreground")}>
        {text}
      </span>
    </button>
  );
}

function DeleteToggle({ name, isDeleted, onToggle }: {
  name: string;
  isDeleted?: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={isDeleted ? undefined : "text-destructive hover:text-destructive"}
      aria-label={`${isDeleted ? "Restore" : "Delete"} ${name}`}
      onClick={onToggle}
    >
      <Icon icon={isDeleted ? RotateCcw : Trash2} />
    </Button>
  );
}

/** A panel taller than the window can't stick, because its end would be out of reach. */
function useFitsViewport(ref: RefObject<HTMLElement | null>) {
  const [fits, setFits] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setFits(element.offsetHeight < window.innerHeight - 128);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [ref]);

  return fits;
}

type RecipeIngredientDraft = PublicRecipeDetailView["ingredients"][number] & {
  isPendingDeletion?: boolean;
};

type RecipeStepDraft = PublicRecipeDetailView["steps"][number] & {
  isPendingDeletion?: boolean;
};

function createDraftId() {
  return `new-${crypto.randomUUID()}`;
}

function createIngredientDraft(): RecipeIngredientDraft {
  return {
    id: createDraftId(), originalText: "", displayText: "",
    measurements: [], amount: null, amountValue: null, amountMaxValue: null, unit: null, parsedText: null, notes: null,
    canonicalIngredientId: null, canonicalName: null, attributes: [], normalizationStatus: "needs_review",
  };
}

/** The server deletes any ingredient missing from this list, so only blank drafts are left out. */
function serializeIngredients(ingredients: RecipeIngredientDraft[]) {
  return JSON.stringify(ingredients
    .filter((ingredient) => !ingredient.isPendingDeletion)
    .map((ingredient) => {
      const { measurements, ...values } = toSubmittedIngredient(ingredient);
      return { id: ingredient.id, ...values, measurements: measurements.map(({ amountText, unit }) => ({ amountText, unit })) };
    })
    .filter((ingredient) => ingredient.ingredientText || !ingredient.id.startsWith("new-")));
}

function IngredientEditorDialog({ ingredient, open, onOpenChange, onSave }: {
  ingredient: RecipeIngredientDraft | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (edited: EditableIngredient) => void;
}) {
  const [measurements, setMeasurements] = useState<Array<IngredientMeasurement & { id: string }>>([]);
  const [parsedText, setParsedText] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    const editable = ingredient ? toEditableIngredient(ingredient) : null;
    setMeasurements((editable?.measurements ?? []).map((measurement, index) => ({ ...measurement, id: `measurement-${index}` })));
    setParsedText(editable?.ingredientText ?? "");
    setNotes(editable?.notes ?? "");
  }, [ingredient]);

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Edit ingredient</DialogTitle>
        <DialogDescription>Update the amount, ingredient description, and any notes.</DialogDescription>
      </DialogHeader>
      <form className="mt-5 space-y-5" onSubmit={(event) => {
        event.preventDefault();
        onSave({ measurements: measurements.map(({ amountText, unit }) => ({ amountText, unit, ...parseAmountText(amountText) })), ingredientText: parsedText, notes: notes || null });
      }}>
        {ingredient?.originalText ? (
          <div className="rounded-tile bg-secondary p-4">
            <p className="text-sm text-muted-foreground">Original recipe text</p>
            <p className="mt-1 font-semibold">{ingredient.originalText}</p>
          </div>
        ) : null}
        <div className="space-y-2.5">
          <p className="font-semibold">Measurements</p>
          {measurements.map((measurement, index) => (
            <div key={measurement.id} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
              <Input value={measurement.amountText} onChange={(event) => setMeasurements((current) => current.map((item) => item.id === measurement.id ? { ...item, amountText: event.target.value } : item))} placeholder="e.g. 1" aria-label={`Amount ${index + 1}`} />
              <Input value={measurement.unit} onChange={(event) => setMeasurements((current) => current.map((item) => item.id === measurement.id ? { ...item, unit: event.target.value } : item))} placeholder="e.g. cup" aria-label={`Unit ${index + 1}`} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove measurement ${index + 1}`} onClick={() => setMeasurements((current) => current.filter((item) => item.id !== measurement.id))}>
                <Icon icon={X} />
              </Button>
            </div>
          ))}
          <Button type="button" variant="secondary" onClick={() => setMeasurements((current) => [...current, { id: crypto.randomUUID(), amountText: "", amountValue: null, amountMaxValue: null, unit: "" }])}>
            <Icon icon={Plus} size="sm" />
            Add measurement
          </Button>
        </div>
        <IngredientField label="What is the ingredient?" value={parsedText} onChange={setParsedText} placeholder="e.g. yellow onion" required />
        <IngredientField label="Notes (optional)" value={notes} onChange={setNotes} placeholder="e.g. finely chopped" />
        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" disabled={!parsedText.trim()}>Save ingredient</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function IngredientField({ label, value, onChange, placeholder, required = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; required?: boolean }) {
  return <label className="block space-y-2"><span className="font-semibold">{label}</span><Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} required={required} /></label>;
}

function UnavailableContent() {
  return <p className="text-muted-foreground">Recipe content is not available yet.</p>;
}
