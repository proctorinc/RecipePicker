"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, ChevronRight, History, Plus, Search } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { CrossfadeGlow, RecipePickerPhotoStack, type PickerPhoto } from "@/components/recipe-picker-photo-stack";
import { RecipePickerResults } from "@/components/recipe-picker-results";
import { RecipeImage } from "@/components/recipe-image";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  RECIPE_PICKER_PROMPT_MAX_LENGTH,
  type RecipePickerCard,
  type RecipePickerChatMessage,
  type RecipePickerMessageSegment,
  type RecipePickerRequest,
  type RecipePickerResponse,
} from "@/types/recipe-picker";

type RecipePickerProps = {
  initialState: RecipePickerResponse;
  /** A few of the kitchen's photos, for the pile shown before and while the AI answers. */
  libraryPhotos: PickerPhoto[];
};

const promptExamples = [
  "easy weeknight chicken dinner",
  "healthy salad with protein",
  "more like the shrimp one",
];
const SHUFFLE_MS = 1100;
/** Longer answers start folded so the recipes stay in view. */
const LONG_ANSWER_LENGTH = 170;

type Turn = { question: RecipePickerChatMessage | null; answer: RecipePickerChatMessage | null };

export function RecipePicker({ initialState, libraryPhotos }: RecipePickerProps) {
  const [prompt, setPrompt] = useState("");
  const [picker, setPicker] = useState(initialState);
  const [selectedAssistantMessageId, setSelectedAssistantMessageId] = useState(
    initialState.activeMessageId,
  );
  const [visibleRecipes, setVisibleRecipes] = useState<RecipePickerCard[]>(
    initialState.recipes,
  );
  const [visiblePinnedRecipeIds, setVisiblePinnedRecipeIds] = useState<
    string[]
  >(initialState.pinnedRecipeIds);
  const [activeIndex, setActiveIndex] = useState(initialState.activeIndex);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const requestIdRef = useRef(0);
  /** Changes with each new set of recipes, so the row starts afresh at the right card. */
  const [setNumber, setSetNumber] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shuffleStep, setShuffleStep] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const threadSummaries = picker.threadSummaries;
  const activeRecipe = visibleRecipes[activeIndex] ?? null;
  const turns = useMemo(() => groupTurns(picker.messages), [picker.messages]);
  const selectedTurn = turns.find((turn) => turn.answer?.messageId === selectedAssistantMessageId) ?? turns.at(-1) ?? null;
  const answer = selectedTurn?.answer ?? null;
  const suggestions = answer?.suggestedPrompts ?? [];
  const isEmpty = turns.length === 0;
  const stackPhoto = libraryPhotos[shuffleStep % Math.max(1, libraryPhotos.length)];
  const glowPhoto = isPending ? stackPhoto : activeRecipe ?? stackPhoto;

  useEffect(() => {
    if (!isPending || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setShuffleStep((step) => step + 1), SHUFFLE_MS);
    return () => window.clearInterval(timer);
  }, [isPending]);

  function showRecipes(
    recipes: RecipePickerCard[],
    pinnedRecipeIds: string[],
    index: number,
  ) {
    setVisibleRecipes(recipes);
    setVisiblePinnedRecipeIds(pinnedRecipeIds);
    setActiveIndex(index);
    setSetNumber((current) => current + 1);
  }

  function showPicker(nextPicker: RecipePickerResponse) {
    setPicker(nextPicker);
    setSelectedAssistantMessageId(nextPicker.activeMessageId);
    showRecipes(
      nextPicker.recipes,
      nextPicker.pinnedRecipeIds,
      nextPicker.activeIndex,
    );
  }

  /** Only the latest request may change the page, so a slow reply cannot replace a chat opened since. */
  async function requestPicker(
    url: string,
    init: RequestInit | undefined,
    onFailure: (message: string) => void,
    fallbackMessage: string,
  ) {
    const requestId = ++requestIdRef.current;
    setIsPending(true);
    setMessage("");
    setRetry(null);

    try {
      const response = await fetch(url, init);
      const body = (await response.json().catch(() => null)) as
        | (RecipePickerResponse & { message?: string })
        | null;
      if (requestId !== requestIdRef.current) {
        return;
      }
      if (response.ok && body) {
        showPicker(body);
      } else {
        const isExplained = response.status === 404 || response.status === 429;
        onFailure((isExplained && body?.message) || fallbackMessage);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        onFailure("The connection was lost. Check your network and try again.");
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setIsPending(false);
        setPendingPrompt(null);
      }
    }
  }

  function submitPrompt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitSpecificPrompt(prompt);
  }

  function submitSpecificPrompt(nextPromptValue: string) {
    const trimmedPrompt = nextPromptValue.trim();

    if (isPending) {
      return;
    }

    if (picker.requiresAiSetup) {
      setMessage(
        "Connect your kitchen's AI in Settings first.",
      );
      return;
    }

    if (!trimmedPrompt) {
      setMessage("Type what you feel like eating.");
      return;
    }

    const payload: RecipePickerRequest = {
      prompt: trimmedPrompt,
      conversationId: picker.conversationId,
      currentSetRecipeIds: visibleRecipes.map((recipe) => recipe.recipeId),
      pinnedRecipeIds: visiblePinnedRecipeIds,
      activeRecipeId: activeRecipe?.recipeId ?? null,
    };

    sendPrompt(payload);
    window.scrollTo({ top: 0, behavior: smoothUnlessReduced() });
  }

  function sendPrompt(payload: RecipePickerRequest) {
    setPrompt((current) =>
      current.trim() === payload.prompt ? "" : current,
    );
    setPendingPrompt(payload.prompt);
    // Puts the phone keyboard away so the recipes can be seen.
    if (window.matchMedia("(pointer: coarse)").matches) inputRef.current?.blur();
    void requestPicker(
      "/api/recipe-picker",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
      (failure) => {
        setPrompt((current) => current || payload.prompt);
        setMessage(failure);
        setRetry(() => () => sendPrompt(payload));
      },
      "That didn't work. Try asking again.",
    );
  }

  function togglePin(recipeId: string) {
    setVisiblePinnedRecipeIds((current) =>
      current.includes(recipeId)
        ? current.filter((id) => id !== recipeId)
        : [...current, recipeId],
    );
    setVisibleRecipes((current) =>
      current.map((recipe) =>
        recipe.recipeId === recipeId
          ? {
              ...recipe,
              isPinned: !recipe.isPinned,
            }
          : recipe,
      ),
    );
  }

  function selectAssistantMessage(entry: RecipePickerChatMessage) {
    if (entry.role !== "assistant") {
      return;
    }

    const recipes = entry.recipeSnapshot ?? [];
    setSelectedAssistantMessageId(entry.messageId);
    showRecipes(
      recipes,
      entry.pinnedRecipeIds,
      Math.max(
        0,
        recipes.findIndex((recipe) => recipe.recipeId === entry.activeRecipeId),
      ),
    );
    setMessage("");
    setRetry(null);
    window.scrollTo({ top: 0, behavior: smoothUnlessReduced() });
  }

  function loadConversation(conversationId: string) {
    setHistoryOpen(false);
    setPendingPrompt(null);
    void requestPicker(
      `/api/recipe-picker/conversations/${conversationId}`,
      undefined,
      (failure) => {
        setMessage(failure);
        setRetry(() => () => loadConversation(conversationId));
      },
      "That chat couldn't be opened. Try again.",
    );
  }

  function startConversation() {
    requestIdRef.current += 1;
    setIsPending(false);
    setPendingPrompt(null);
    setPrompt("");
    setMessage("");
    setRetry(null);
    setHistoryOpen(false);
    showPicker({
      ...picker,
      conversationId: null,
      activeMessageId: null,
      recipes: [],
      pinnedRecipeIds: [],
      activeIndex: 0,
      messages: [],
    });
  }

  const setupCard = picker.requiresAiSetup ? (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <p>Connect your kitchen&apos;s AI for better picks.</p>
      <Button asChild variant="secondary">
        <AppTransitionLink href="/settings/ai">Open AI settings</AppTransitionLink>
      </Button>
    </Card>
  ) : null;

  return (
    <>
      <CrossfadeGlow imageUrl={glowPhoto?.previewImageUrl ?? glowPhoto?.imageUrl ?? null} />

      <header className="flex animate-rise items-start justify-between gap-3 px-1.5 pt-3 md:pt-6">
        <h1 className="text-[2.125rem] font-bold leading-[1.08] md:text-5xl">What should we cook?</h1>
        <div className="flex shrink-0 gap-2">
          {threadSummaries.length > 0 ? (
            <Button type="button" size="icon" variant="secondary" aria-label="Past chats" title="Past chats" onClick={() => setHistoryOpen(true)}>
              <Icon icon={History} size="md" />
            </Button>
          ) : null}
          {!isEmpty || isPending ? (
            <Button type="button" size="icon" variant="secondary" aria-label="New chat" title="New chat" onClick={startConversation}>
              <Icon icon={Plus} size="md" />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="animate-rise space-y-3">
        <form onSubmit={submitPrompt} className="relative">
          <Icon icon={Search} size="md" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={isEmpty ? "A dish, ingredient or mood" : "Ask for something else"}
            aria-label="Ask for a recipe"
            enterKeyHint="send"
            maxLength={RECIPE_PICKER_PROMPT_MAX_LENGTH}
            className="h-14 border-transparent bg-card pl-[3.25rem] pr-16 shadow-control md:h-16 md:text-lg"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Ask"
            className="absolute right-1.5 top-1.5 md:right-2.5 md:top-2.5"
            disabled={isPending}
          >
            <Icon icon={ArrowUp} size="md" />
          </Button>
        </form>

        {isEmpty && !isPending ? (
          <ChipRow>
            {promptExamples.map((example) => (
              <Button
                key={example}
                type="button"
                variant="secondary"
                className="shrink-0"
                onClick={() => {
                  setPrompt(example);
                  inputRef.current?.focus();
                }}
              >
                {example}
              </Button>
            ))}
          </ChipRow>
        ) : null}

        {isEmpty ? setupCard : null}
        {message ? (
          <Card role="status" className="flex animate-rise items-center justify-between gap-3 py-3 pl-5 pr-3">
            <p className="py-2">{message}</p>
            {retry ? (
              <Button type="button" variant="secondary" onClick={retry} disabled={isPending}>
                Retry
              </Button>
            ) : null}
          </Card>
        ) : null}
      </div>

      {isPending ? (
        <section key="pending" className="grid animate-fade gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-10">
          <div role="status" className="space-y-1.5 px-1.5 lg:pt-6">
            {pendingPrompt ? <h2 className="break-words text-2xl font-bold leading-tight">{pendingPrompt}</h2> : null}
            <p className="text-muted-foreground">
              {pendingPrompt ? "Looking through your recipes" : "Opening that chat"}
              <span aria-hidden="true" className="status-activity-dots ml-1.5 inline-flex gap-1">
                {[0, 1, 2].map((dot) => <span key={dot} className="size-1.5 rounded-full bg-current" />)}
              </span>
            </p>
          </div>
          <RecipePickerPhotoStack photos={libraryPhotos} step={shuffleStep} />
        </section>
      ) : isEmpty ? (
        <RecipePickerPhotoStack photos={libraryPhotos} step={shuffleStep} />
      ) : (
        <Fragment key={setNumber}>
          <RecipePickerResults
            recipes={visibleRecipes}
            activeIndex={activeIndex}
            onActiveIndexChange={setActiveIndex}
            onTogglePin={togglePin}
          >
            <div aria-live="polite" className="animate-rise space-y-1.5 px-1.5 lg:pt-6">
              {selectedTurn?.question ? (
                <h2 className="break-words text-2xl font-bold leading-tight">
                  <MessageSegments segments={selectedTurn.question.segments} />
                </h2>
              ) : null}
              {answer ? <Answer key={answer.messageId} segments={answer.segments} canFold={visibleRecipes.length > 0} /> : null}
            </div>
          </RecipePickerResults>
          {suggestions.length > 0 ? (
            <ChipRow>
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  variant="secondary"
                  className="shrink-0"
                  onClick={() => submitSpecificPrompt(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </ChipRow>
          ) : null}
        </Fragment>
      )}

      {isEmpty || isPending ? null : setupCard}

      {turns.length > 1 && !isPending ? (
        <Card className="p-5 md:p-6">
          <h2 className="text-2xl font-bold leading-tight">Earlier in this chat</h2>
          <ul className="mt-2 divide-y">
            {turns.map((turn, index) =>
              turn.answer && turn !== selectedTurn ? (
                <li key={turn.answer.messageId}>
                  <TurnButton turn={turn} fallbackLabel={`Answer ${index + 1}`} onSelect={selectAssistantMessage} />
                </li>
              ) : null,
            )}
          </ul>
        </Card>
      ) : null}

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Past chats</DialogTitle>
          </DialogHeader>
          <ul className="my-4 divide-y">
            {threadSummaries.map((thread) => {
              const isOpen = picker.conversationId === thread.conversationId;
              return (
                <li key={thread.conversationId}>
                  <button
                    type="button"
                    aria-current={isOpen || undefined}
                    onClick={() => loadConversation(thread.conversationId)}
                    className="press flex min-h-14 w-full items-center justify-between gap-3 rounded-tile py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className={cn("line-clamp-2", isOpen && "font-bold")}>{thread.title}</span>
                    <Icon icon={ChevronRight} size="md" className="text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
          <Button type="button" size="lg" className="w-full" onClick={startConversation}>
            <Icon icon={Plus} size="md" />
            New chat
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ChipRow({ children }: { children: ReactNode }) {
  return (
    <div className="scrollbar-none -mx-3 flex gap-2 overflow-x-auto px-3 py-0.5 md:mx-0 md:flex-wrap md:px-0">
      {children}
    </div>
  );
}

function Answer({ segments, canFold }: { segments: RecipePickerMessageSegment[]; canFold: boolean }) {
  const length = segments.reduce((total, segment) => total + (segment.type === "recipe" ? segment.label : segment.text).length, 0);
  const isLong = canFold && length > LONG_ANSWER_LENGTH;
  const [isFolded, setIsFolded] = useState(isLong);

  return (
    <div className="max-w-3xl">
      <p className={cn("whitespace-pre-line leading-relaxed text-muted-foreground", isFolded && "line-clamp-2")}>
        <MessageSegments segments={segments} />
      </p>
      {isLong ? (
        <button
          type="button"
          aria-expanded={!isFolded}
          onClick={() => setIsFolded(!isFolded)}
          className="-mb-2 min-h-11 rounded-full pr-4 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isFolded ? "Read more" : "Show less"}
        </button>
      ) : null}
    </div>
  );
}

/** An earlier question, with the photos it brought back. */
function TurnButton({
  turn,
  fallbackLabel,
  onSelect,
}: {
  turn: Turn;
  fallbackLabel: string;
  onSelect: (answer: RecipePickerChatMessage) => void;
}) {
  const { question, answer } = turn;
  if (!answer) return null;
  const photos = (answer.recipeSnapshot ?? []).filter((recipe) => recipe.imageUrl).slice(0, 3);

  return (
    <button
      type="button"
      onClick={() => onSelect(answer)}
      className="press flex min-h-[4.5rem] w-full items-center gap-3 rounded-tile py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="line-clamp-2 flex-1 font-semibold">
        {question ? question.segments.map((segment) => (segment.type === "recipe" ? segment.label : segment.text)).join("") : fallbackLabel}
      </span>
      <span aria-hidden="true" className="flex -space-x-3">
        {photos.map((recipe) => (
          <span key={recipe.recipeId} className="relative size-12 overflow-hidden rounded-tile border-2 border-card bg-secondary">
            <RecipeImage src={recipe.imageUrl!} previewSrc={recipe.previewImageUrl} alt="" fill sizes="96px" className="object-cover" />
          </span>
        ))}
      </span>
      <Icon icon={ChevronRight} size="md" className="text-muted-foreground" />
    </button>
  );
}

function MessageSegments({ segments }: { segments: RecipePickerMessageSegment[] }) {
  return segments.map((segment, index) =>
    segment.type === "recipe" ? (
      <AppTransitionLink
        key={`${segment.recipeId}-${index}`}
        href={`/recipe/${segment.recipeId}`}
        className="font-semibold text-foreground underline decoration-1 underline-offset-4"
      >
        {segment.label}
      </AppTransitionLink>
    ) : (
      <span key={`text-${index}`}>{segment.text}</span>
    ),
  );
}

/** Pairs each question with the answer that followed it. */
function groupTurns(messages: RecipePickerChatMessage[]) {
  const turns: Turn[] = [];
  for (const message of messages) {
    const lastTurn = turns.at(-1);
    if (message.role !== "assistant") turns.push({ question: message, answer: null });
    else if (lastTurn && !lastTurn.answer) lastTurn.answer = message;
    else turns.push({ question: null, answer: message });
  }
  return turns;
}

function smoothUnlessReduced(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
}
