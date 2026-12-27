"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { CheckCircle2, ChevronDown, Circle, CircleDot, XCircle } from "lucide-react";
import { toast } from "sonner";

import {
  saveExtractionFeedbackAction,
  saveRecipeContentAction,
  saveRecipeFeedbackAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { formatIngredientUnit } from "@/lib/ingredient-units";
import { formatStatusLabel } from "@/lib/server/status";
import type { RecipeExtractionFeedbackCategory, RecipeOpsDetail } from "@/types/view-models";
import { LocalDateTime } from "@/components/local-date-time";
import { EmptyNote, Fact, FactList, Notice, SettingsPanel } from "@/components/settings-panel";
import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const initialActionState: ActionState = {
  status: "idle",
  message: "",
};

const feedbackCategoryOptions: Array<{
  value: RecipeExtractionFeedbackCategory;
  label: string;
  description: string;
}> = [
  { value: "missing_ingredients", label: "Missing ingredients", description: "The ingredient list was incomplete or skipped items." },
  { value: "missing_steps", label: "Missing steps", description: "Instructions were incomplete or sections were dropped." },
  { value: "wrong_order", label: "Wrong order", description: "Ingredients or steps were present but out of order." },
  { value: "wrong_recipe_selected", label: "Wrong recipe selected", description: "The parser chose the wrong recipe candidate." },
  { value: "formatting_only", label: "Formatting only", description: "The content is mostly right but needs cleanup." },
  { value: "source_problem", label: "Source problem", description: "The source page itself blocked or confused extraction." },
  { value: "other", label: "Other", description: "Anything else worth capturing for future runs." },
];

export function RecipeSettingsWorkspace({ detail }: { detail: RecipeOpsDetail }) {
  return (
    <Tabs defaultValue="content" className="space-y-2.5 md:space-y-4">
      <TabsList className="grid w-full max-w-xl grid-cols-4 rounded-full">
        <TabsTrigger className="px-1 text-sm sm:text-[0.9375rem]" value="content">Content</TabsTrigger>
        <TabsTrigger className="px-1 text-sm sm:text-[0.9375rem]" value="feedback">Feedback</TabsTrigger>
        <TabsTrigger className="px-1 text-sm sm:text-[0.9375rem]" value="history">History</TabsTrigger>
        <TabsTrigger className="px-1 text-sm sm:text-[0.9375rem]" value="diagnostics">Details</TabsTrigger>
      </TabsList>

      <TabsContent value="content" className="space-y-2.5 md:space-y-4">
        <RecipeContentEditor detail={detail} />
      </TabsContent>

      <TabsContent value="feedback" className="space-y-2.5 md:space-y-4">
        <RecipeFeedbackEditor detail={detail} />
        <SettingsPanel title="Latest run" description="Say what went wrong, so the next run does better.">
          <RunFeedbackForm recipeId={detail.recipeId} extractionId={detail.history[0]?.extractionId ?? null} />
          <FeedbackList feedback={detail.latestRunFeedback} />
        </SettingsPanel>
      </TabsContent>

      <TabsContent value="history" className="space-y-2.5 md:space-y-4">
        {detail.history.length === 0 ? (
          <SettingsPanel><EmptyNote>No runs yet.</EmptyNote></SettingsPanel>
        ) : (
          detail.history.map((entry) => <HistoryEntryCard key={entry.extractionId} recipeId={detail.recipeId} entry={entry} />)
        )}
      </TabsContent>

      <TabsContent value="diagnostics">
        <DiagnosticsPanel detail={detail} />
      </TabsContent>
    </Tabs>
  );
}

function RecipeContentEditor({ detail }: { detail: RecipeOpsDetail }) {
  const [steps, setSteps] = useState(detail.steps);
  const [saveChoiceOpen, setSaveChoiceOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, isSaving] = useSafeActionState(saveRecipeContentAction, initialActionState);
  const [, startTransition] = useTransition();

  useEffect(() => {
    setSteps(detail.steps);
  }, [detail.steps]);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
    } else {
      toast.error(result.message);
    }
  });

  const hasContent = detail.ingredients.length > 0 || steps.length > 0;

  function save(versionMode: "update" | "new") {
    const form = formRef.current;
    if (!form || isSaving) return;
    const data = new FormData(form);
    data.set("versionMode", versionMode);
    startTransition(() => formAction(data));
    setSaveChoiceOpen(false);
  }

  return (
    <>
      <SettingsPanel
        title="Ingredients"
        description="How each ingredient was read and matched for search."
        actions={(
          <Button asChild variant="secondary">
            <Link href={`/settings/ingredients?recipeId=${encodeURIComponent(detail.recipeId)}`}>
              Manage matches
            </Link>
          </Button>
        )}
      >
        {detail.ingredients.length > 0 ? (
          <ul className="divide-y divide-border">
            {detail.ingredients.map((ingredient) => (
              <li key={ingredient.id} className="flex flex-col gap-2 py-3.5 last:pb-0 md:flex-row md:items-center md:gap-6">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{ingredient.originalText}</p>
                  <p className="text-sm text-muted-foreground">
                    {[
                      formatParsedAmount(ingredient.amount, ingredient.unit),
                      ingredient.parsedText,
                      ingredient.attributes.join(", "),
                      ingredient.notes,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="min-w-0 md:w-56">
                  <p>{ingredient.canonicalName ?? "No match yet"}</p>
                  <p className="text-sm text-muted-foreground">
                    {[
                      ingredient.parentCanonicalName ? `Family: ${ingredient.parentCanonicalName}` : null,
                      ingredient.ingredientKind,
                      ingredient.matchConfidence ? `${ingredient.matchConfidence}% sure` : null,
                      ingredient.matchedBy ? formatMatchSource(ingredient.matchedBy) : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap md:w-36 md:justify-end">
                  {ingredient.normalizationStatus === "needs_review" ? (
                    <Link
                      href={`/settings/ingredients?recipeId=${encodeURIComponent(detail.recipeId)}`}
                      className={buttonVariants({ variant: "secondary" })}
                    >
                      Resolve
                    </Link>
                  ) : null}
                  <Badge variant={ingredient.normalizationStatus === "needs_review" ? "warning" : "secondary"}>
                    {formatIngredientStatus(ingredient.normalizationStatus)}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyNote>No ingredients yet. {detail.recommendedNextStep}</EmptyNote>
        )}
      </SettingsPanel>

      <SettingsPanel
        title="Steps"
        actions={hasContent ? <Badge variant="secondary">{steps.length} {steps.length === 1 ? "step" : "steps"}</Badge> : null}
      >
        {hasContent ? (
          <>
            <form ref={formRef} onSubmit={(event) => { event.preventDefault(); setSaveChoiceOpen(true); }}>
              <input type="hidden" name="recipeId" value={detail.recipeId} />
              <input type="hidden" name="stepsJson" value={JSON.stringify(steps)} />
              <ol className="divide-y divide-border">
                {steps.map((step, index) => (
                  <li key={step.id} className="space-y-2 py-4 first:pt-0">
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary font-semibold">{index + 1}</span>
                      <Input
                        value={step.section ?? ""}
                        aria-label={`Step ${index + 1} section`}
                        placeholder="Section (optional)"
                        onChange={(event) => {
                          const next = [...steps];
                          next[index] = {
                            ...step,
                            section: event.target.value || null,
                          };
                          setSteps(next);
                        }}
                      />
                    </div>
                    <Textarea
                      value={step.text}
                      aria-label={`Step ${index + 1} instruction`}
                      onChange={(event) => {
                        const next = [...steps];
                        next[index] = {
                          ...step,
                          text: event.target.value,
                        };
                        setSteps(next);
                      }}
                    />
                  </li>
                ))}
              </ol>
              <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={isSaving}>{isSaving ? "Saving..." : "Save recipe edits"}</Button>
            </form>
            <Dialog open={saveChoiceOpen} onOpenChange={setSaveChoiceOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Save recipe edits</DialogTitle>
                  <DialogDescription>Update this version, or keep it and start a new one.</DialogDescription>
                </DialogHeader>
                <div className="mt-5 flex flex-col gap-2">
                  <Button type="button" size="lg" disabled={isSaving} onClick={() => save("update")}>Save current version</Button>
                  <Button type="button" size="lg" variant="secondary" disabled={isSaving} onClick={() => save("new")}>Create a new version</Button>
                </div>
              </DialogContent>
            </Dialog>
          </>
        ) : (
          <EmptyNote>No steps yet.</EmptyNote>
        )}
      </SettingsPanel>
    </>
  );
}

function RecipeFeedbackEditor({ detail }: { detail: RecipeOpsDetail }) {
  const [summary, setSummary] = useState(detail.recipeFeedback?.summary ?? "");
  const [note, setNote] = useState(detail.recipeFeedback?.note ?? "");
  const [state, formAction] = useSafeActionState(saveRecipeFeedbackAction, initialActionState);

  useEffect(() => {
    setSummary(detail.recipeFeedback?.summary ?? "");
    setNote(detail.recipeFeedback?.note ?? "");
  }, [detail.recipeFeedback]);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
    } else {
      toast.error(result.message);
    }
  });

  return (
    <SettingsPanel title="Advice for every run" description="Used each time this recipe is read again.">
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="recipeId" value={detail.recipeId} />
        <label className="block space-y-2">
          <span className="font-medium">Short summary</span>
          <Input
            name="summary"
            value={summary}
            placeholder="The full ingredient list is further down"
            onChange={(event) => setSummary(event.target.value)}
          />
        </label>
        <label className="block space-y-2">
          <span className="font-medium">Detailed guidance</span>
          <Textarea
            name="note"
            value={note}
            placeholder="What to keep, fix or watch for"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {detail.recipeFeedback?.updatedAt ? (
          <p className="text-sm text-muted-foreground">Last updated <LocalDateTime value={detail.recipeFeedback.updatedAt} /></p>
        ) : null}
        <FormSubmitButton>Save advice</FormSubmitButton>
      </form>
    </SettingsPanel>
  );
}

function RunFeedbackForm({
  recipeId,
  extractionId,
}: {
  recipeId: string;
  extractionId: string | null;
}) {
  const [category, setCategory] = useState<RecipeExtractionFeedbackCategory>("missing_steps");
  const [note, setNote] = useState("");
  const [state, formAction, pending] = useSafeActionState(saveExtractionFeedbackAction, initialActionState);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
      setNote("");
    } else {
      toast.error(result.message);
    }
  });

  return (
    <form onSubmit={submitWithoutReset(formAction)} className="space-y-4">
      <input type="hidden" name="recipeId" value={recipeId} />
      <input type="hidden" name="extractionId" value={extractionId ?? ""} />
      <label className="block space-y-2">
        <span className="font-medium">Issue type</span>
        <Select
          name="category"
          value={category}
          onChange={(event) => setCategory(event.target.value as RecipeExtractionFeedbackCategory)}
        >
          {feedbackCategoryOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <p className="text-sm text-muted-foreground">
          {feedbackCategoryOptions.find((option) => option.value === category)?.description}
        </p>
      </label>
      <label className="block space-y-2">
        <span className="font-medium">What should future runs know?</span>
        <Textarea
          name="note"
          value={note}
          placeholder="It skipped the steps after the video"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save feedback"}</Button>
    </form>
  );
}

function HistoryEntryCard({
  recipeId,
  entry,
}: {
  recipeId: string;
  entry: RecipeOpsDetail["history"][number];
}) {
  const selectedAttempt = entry.attempts.find((attempt) => attempt.selected) ?? entry.attempts[0] ?? null;
  const pipelineSteps = buildPipelineSteps(entry.attempts);

  return (
    <SettingsPanel
      title={<LocalDateTime value={entry.createdAt} />}
      description={entry.summary}
      actions={<Badge variant="secondary">{formatStatusLabel(toHistoryStatus(entry.status))}</Badge>}
    >
      <div className="divide-y divide-border [&>*]:py-5 [&>:first-child]:pt-0 [&>:last-child]:pb-0">
        <FactList>
          <Fact label="Confidence">{entry.confidence ?? "n/a"}{entry.lowConfidence ? " (low)" : ""}</Fact>
          <Fact label="Score">{entry.qualityScore !== null ? entry.qualityScore : "n/a"}</Fact>
          <Fact label="Warnings">{entry.warnings.length > 0 ? entry.warnings.length : "None"}</Fact>
          <Fact label="Fetched with"><span className="break-all">{selectedAttempt?.fetchStrategy ?? entry.fetchStrategy ?? "n/a"}</span></Fact>
          <Fact label="Method"><span className="break-all">{selectedAttempt?.method ?? entry.method ?? "n/a"}</span></Fact>
        </FactList>

        <PipelineProgress steps={pipelineSteps} />

        <div>
          <h3 className="mb-4 text-lg font-semibold">Feedback</h3>
          <RunFeedbackForm recipeId={recipeId} extractionId={entry.extractionId} />
          <FeedbackList feedback={entry.feedback} />
        </div>

        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-tile font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            Diagnostics
            <Icon icon={ChevronDown} size="md" className="transition-transform duration-200 ease-kitchen group-open:rotate-180" />
          </summary>
          <div className="mt-3 space-y-5">
            {entry.failureReason ? <Notice tone="destructive">{entry.failureReason}</Notice> : null}
            <JsonBlock title="Quality signals" value={entry.qualitySignals} />
            <JsonBlock title="Saved payload" value={entry.payload} />
            <AttemptList attempts={entry.attempts} />
          </div>
        </details>
      </div>
    </SettingsPanel>
  );
}

function AttemptList({ attempts }: { attempts: RecipeOpsDetail["latestAttempts"] }) {
  if (attempts.length === 0) return <EmptyNote>No attempts yet.</EmptyNote>;

  return (
    <ul className="space-y-6">
      {attempts.map((attempt) => (
        <li key={attempt.attemptId} className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={attempt.selected ? "default" : "secondary"}>
              {attempt.selected ? "Selected" : "Candidate"}
            </Badge>
            <Badge variant="outline">{attempt.fetchStrategy}</Badge>
            <Badge variant="outline">{attempt.method ?? "No method"}</Badge>
            {attempt.confidence ? <Badge variant="outline">{attempt.confidence} confidence</Badge> : null}
            <Badge variant="outline">Score {attempt.qualityScore ?? "n/a"}</Badge>
          </div>
          {attempt.failureReason ? <p className="text-[0.9375rem] text-muted-foreground">{attempt.failureReason}</p> : null}
          <JsonBlock title="Attempt payload" value={attempt.payload} />
        </li>
      ))}
    </ul>
  );
}

function DiagnosticsPanel({ detail }: { detail: RecipeOpsDetail }) {
  const selectedAttempt = useMemo(
    () => detail.latestAttempts.find((attempt) => attempt.selected) ?? detail.latestAttempts[0] ?? null,
    [detail.latestAttempts],
  );

  return (
    <SettingsPanel title="Raw data" description="What the latest run saved.">
      <Tabs defaultValue="payload" className="space-y-5">
        <TabsList className="grid w-full max-w-md grid-cols-3 rounded-full">
          <TabsTrigger className="px-2" value="payload">Payload</TabsTrigger>
          <TabsTrigger className="px-2" value="attempts">Attempts</TabsTrigger>
          <TabsTrigger className="px-2" value="signals">Signals</TabsTrigger>
        </TabsList>
        <TabsContent value="payload" className="space-y-5">
          <JsonBlock title="Latest payload" value={detail.latestExtractionPayload} />
          {selectedAttempt ? <JsonBlock title="Selected attempt payload" value={selectedAttempt.payload} /> : null}
        </TabsContent>
        <TabsContent value="attempts">
          <AttemptList attempts={detail.latestAttempts} />
        </TabsContent>
        <TabsContent value="signals" className="space-y-5">
          <JsonBlock title="Latest quality signals" value={detail.latestQualitySignals} />
          {selectedAttempt ? <JsonBlock title="Selected attempt quality signals" value={selectedAttempt.qualitySignals} /> : null}
        </TabsContent>
      </Tabs>
    </SettingsPanel>
  );
}

function PipelineProgress({
  steps,
}: {
  steps: Array<{
    key: string;
    label: string;
    description: string | null;
    state: "selected" | "succeeded" | "failed" | "not_tried";
  }>;
}) {
  return (
    <div>
      <h3 className="text-lg font-semibold">How it was read</h3>
      <p className="text-[0.9375rem] text-muted-foreground">Later stages only run when earlier ones fall short.</p>
      <ol className="mt-2 divide-y divide-border">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-3 py-3 last:pb-0">
            {renderStepIcon(step.state)}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{step.label}</p>
              {step.description ? <p className="break-words text-sm text-muted-foreground">{step.description}</p> : null}
            </div>
            <Badge className="shrink-0" variant={pipelineBadgeVariant(step.state)}>{pipelineStateLabel(step.state)}</Badge>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FeedbackList({
  feedback,
}: {
  feedback: Array<{
    feedbackId: string;
    category?: RecipeExtractionFeedbackCategory;
    note: string;
    createdAt: string;
  }>;
}) {
  if (feedback.length === 0) return null;

  return (
    <ul className="mt-5 divide-y divide-border border-t border-border">
      {feedback.map((item) => (
        <li key={item.feedbackId} className="py-4 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            {item.category ? <Badge variant="secondary">{formatFeedbackCategory(item.category)}</Badge> : null}
            <span className="text-sm text-muted-foreground"><LocalDateTime value={item.createdAt} /></span>
          </div>
          <p className="mt-2">{item.note}</p>
        </li>
      ))}
    </ul>
  );
}

function JsonBlock({ title, value }: { title: string; value: Record<string, unknown> | null }) {
  return (
    <div className="space-y-2">
      <p className="font-medium">{title}</p>
      <pre className="max-h-96 overflow-auto rounded-tile bg-secondary p-4 text-sm leading-6">
        {JSON.stringify(value, null, 2) ?? "null"}
      </pre>
    </div>
  );
}

function FormSubmitButton({ children }: { children: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving..." : children}
    </Button>
  );
}

function formatFeedbackCategory(category: RecipeExtractionFeedbackCategory) {
  return feedbackCategoryOptions.find((option) => option.value === category)?.label ?? category;
}

function formatParsedAmount(amount: string | null, unit: string | null) {
  if (!amount && !unit) {
    return "Not parsed";
  }

  return [amount, formatIngredientUnit(unit)].filter(Boolean).join(" ");
}

function formatIngredientStatus(status: RecipeOpsDetail["ingredients"][number]["normalizationStatus"]) {
  switch (status) {
    case "needs_review":
      return "Needs review";
    case "confirmed":
      return "Confirmed";
    case "auto_matched":
    default:
      return "Auto-matched";
  }
}

function formatMatchSource(value: string) {
  return value.replaceAll("_", " ");
}

function buildPipelineSteps(
  attempts: RecipeOpsDetail["history"][number]["attempts"],
) {
  const directAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "direct_http_html");
  const anchorAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "recipe_anchor_follow");
  const browserAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "browser_rendered_html");
  const readerAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "browser_reader_text");
  const aiAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "ai_extraction");
  const pinterestTextAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "pinterest_description");
  const imageOcrAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "pin_image_ocr");
  const videoAttempts = attempts.filter((attempt) => attempt.fetchStrategy === "pinterest_video");

  return [
    describePipelineStep("direct_html", "HTML fetch + parser", directAttempts),
    describePipelineStep("anchor_html", "Jump-to-recipe focus", anchorAttempts),
    describePipelineStep("browser_html", "Browser render", browserAttempts),
    describePipelineStep("reader_text", "Visible text pass", readerAttempts),
    describePipelineStep("ai_structured", "AI extraction", aiAttempts),
    describePipelineStep("pinterest_text", "Pinterest text", pinterestTextAttempts),
    describePipelineStep("image_ocr", "Image OCR", imageOcrAttempts),
    describePipelineStep("video_ai", "Video + audio AI", videoAttempts),
  ];
}

function describePipelineStep(
  key: string,
  label: string,
  attempts: RecipeOpsDetail["history"][number]["attempts"],
) {
  if (attempts.length === 0) {
    return {
      key,
      label,
      description: null,
      state: "not_tried" as const,
    };
  }

  if (attempts.some((attempt) => attempt.selected)) {
    return {
      key,
      label,
      description: "This stage produced the selected result for this run.",
      state: "selected" as const,
    };
  }

  if (attempts.some((attempt) => attempt.status === "recipe_extracted")) {
    return {
      key,
      label,
      description: "This stage produced a candidate recipe, but another stage ranked higher.",
      state: "succeeded" as const,
    };
  }

  return {
    key,
    label,
    description: attempts[0]?.failureReason ?? "This stage was tried but did not produce a usable recipe result.",
    state: "failed" as const,
  };
}

function renderStepIcon(state: "selected" | "succeeded" | "failed" | "not_tried") {
  if (state === "selected") {
    return <Icon icon={CheckCircle2} size="md" className="mt-0.5 text-success" />;
  }

  if (state === "succeeded") {
    return <Icon icon={CircleDot} size="md" className="mt-0.5 text-warning" />;
  }

  if (state === "failed") {
    return <Icon icon={XCircle} size="md" className="mt-0.5 text-destructive" />;
  }

  return <Icon icon={Circle} size="md" className="mt-0.5 text-muted-foreground" />;
}

function pipelineStateLabel(state: "selected" | "succeeded" | "failed" | "not_tried") {
  switch (state) {
    case "selected":
      return "Selected";
    case "succeeded":
      return "Candidate";
    case "failed":
      return "Tried";
    case "not_tried":
    default:
      return "Not tried";
  }
}

function pipelineBadgeVariant(state: "selected" | "succeeded" | "failed" | "not_tried") {
  switch (state) {
    case "selected":
      return "default" as const;
    case "succeeded":
      return "warning" as const;
    case "failed":
      return "destructive" as const;
    case "not_tried":
    default:
      return "outline" as const;
  }
}

function toHistoryStatus(status: string) {
  if (status === "recipe_extracted") {
    return "recipe_ready";
  }

  if (status === "multiple_recipes_needs_review") {
    return "needs_review";
  }

  if (status === "extraction_failed") {
    return "extraction_failed";
  }

  if (status === "not_recipe" || status === "unsupported_page") {
    return "not_recipe";
  }

  return "not_extracted";
}
