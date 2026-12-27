"use client";

import { type ComponentProps, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { cancelRecipeParseJobAction, resumeRecipeParseJobAction } from "@/lib/actions/operations";
import { AppTransitionLink } from "@/components/app-transition-link";
import { RecipeImage } from "@/components/recipe-image";
import { EmptyNote, SettingsChevron, SettingsPanel } from "@/components/settings-panel";
import { StatusBadge } from "@/components/status-badge";
import { LocalDateTime } from "@/components/local-date-time";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { useParseJobUpdates } from "@/components/use-parse-job-updates";
import { ActivityIndicator } from "@/components/activity-indicator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { rerunRecipesAction } from "@/lib/actions/operations";
import { ADDED_HERE_BOARD } from "@/lib/recipe-board-filter";
import { formatStatusLabel } from "@/lib/server/status";
import type { ActionState } from "@/lib/actions/types";
import type { PinStatus, RecipeOpsListItem, RecipeParseJobSummary } from "@/types/view-models";

const initialState: ActionState = {
  status: "idle",
  message: "",
};

const RECIPES_PER_PAGE = 25;

function notify(result: ActionState) {
  if (result.status === "success") toast.success(result.message);
  else toast.error(result.message);
}

type BoardOption = {
  value: string;
  label: string;
};

const statusOptions: Array<{ value: PinStatus | "flagged"; label: string }> = [
  { value: "flagged", label: "Flagged" },
  { value: "recipe_ready", label: formatStatusLabel("recipe_ready") },
  { value: "not_extracted", label: formatStatusLabel("not_extracted") },
  { value: "needs_review", label: formatStatusLabel("needs_review") },
  { value: "extraction_failed", label: formatStatusLabel("extraction_failed") },
  { value: "not_recipe", label: formatStatusLabel("not_recipe") },
  { value: "removed", label: formatStatusLabel("removed") },
];

export function RecipeOpsTable({
  items,
  boardOptions,
  jobs: initialJobs,
}: {
  items: RecipeOpsListItem[];
  boardOptions: BoardOption[];
  jobs: RecipeParseJobSummary[];
}) {
  const [boardFilter, setBoardFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [titleFilter, setTitleFilter] = useState("");
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);
  const [selectedRecipeIds, setSelectedRecipeIds] = useState<string[]>([]);
  const [state, formAction] = useSafeActionState(rerunRecipesAction, initialState);
  const [cancelState, cancelFormAction] = useSafeActionState(cancelRecipeParseJobAction, initialState);
  const [resumeState, resumeFormAction] = useSafeActionState(resumeRecipeParseJobAction, initialState);
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const jobs = useParseJobUpdates(initialJobs, () => startRefresh(() => router.refresh()));

  const filteredItems = useMemo(() => {
    const normalizedTitleFilter = titleFilter.trim().toLocaleLowerCase();

    return items.filter((item) => {
      if (normalizedTitleFilter && !item.title.toLocaleLowerCase().includes(normalizedTitleFilter)) {
        return false;
      }

      if (boardFilter !== "all" && (item.boardId ?? ADDED_HERE_BOARD) !== boardFilter) {
        return false;
      }

      if (statusFilter === "all" && item.status === "removed") {
        return false;
      }

      if (statusFilter === "flagged" && !item.isFlagged) {
        return false;
      }

      if (statusFilter !== "all" && statusFilter !== "flagged" && item.status !== statusFilter) {
        return false;
      }

      return true;
    });
  }, [boardFilter, items, statusFilter, titleFilter]);

  const filteredIds = filteredItems.map((item) => item.recipeId);
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / RECIPES_PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const firstItemIndex = (currentPage - 1) * RECIPES_PER_PAGE;
  const pageItems = filteredItems.slice(firstItemIndex, firstItemIndex + RECIPES_PER_PAGE);
  const allFilteredSelected =
    filteredIds.length > 0 &&
    filteredIds.every((id) => selectedRecipeIds.includes(id));
  const selectedCount = selectedRecipeIds.length;
  const targetRecipeIds = selectedCount > 0 ? selectedRecipeIds : filteredIds;

  useActionResult(state, (result) => {
    notify(result);
    if (result.status === "success") setSelectedRecipeIds([]);
  });

  useActionResult(cancelState, notify);

  useActionResult(resumeState, notify);

  useEffect(() => {
    setPage(1);
  }, [boardFilter, statusFilter, titleFilter]);

  function toggleRecipe(recipeId: string, checked: boolean) {
    setSelectedRecipeIds((current) => {
      if (checked) {
        return current.includes(recipeId) ? current : [...current, recipeId];
      }

      return current.filter((id) => id !== recipeId);
    });
  }

  function toggleFilteredRecipes(checked: boolean) {
    setSelectedRecipeIds((current) => {
      if (checked) {
        return Array.from(new Set([...current, ...filteredIds]));
      }

      return current.filter((id) => !filteredIds.includes(id));
    });
  }

  return (
    <>
      <RecipeParseJobsPanel
        jobs={jobs}
        onRefresh={() => startRefresh(() => router.refresh())}
        refreshing={isRefreshing}
        cancelFormAction={cancelFormAction}
        resumeFormAction={resumeFormAction}
      />
      <SettingsPanel order={1}>
        <div className="grid gap-2 sm:grid-cols-3">
          <label>
            <span className="sr-only">Filter by recipe title</span>
            <Input
              type="search"
              value={titleFilter}
              onChange={(event) => setTitleFilter(event.target.value)}
              placeholder="Search recipes"
            />
          </label>
          <Select
            aria-label="Filter by board"
            value={boardFilter}
            onChange={(event) => setBoardFilter(event.target.value)}
          >
            <option value="all">All boards</option>
            {boardOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="all">All statuses</option>
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <form
            action={formAction}
            onSubmit={(event) => {
              if (selectedCount > 0) return;
              const count = targetRecipeIds.length;
              if (!window.confirm(`Nothing is selected. Re-parse all ${count} ${count === 1 ? "recipe" : "recipes"} matching these filters? This uses AI credits.`)) event.preventDefault();
            }}
          >
            <input
              type="hidden"
              name="recipeIds"
              value={JSON.stringify(targetRecipeIds)}
            />
            <BulkRerunButton disabled={targetRecipeIds.length === 0}>
              {selectedCount > 0
                ? `Re-parse ${selectedCount} selected`
                : `Re-parse all ${filteredItems.length}`}
            </BulkRerunButton>
          </form>
          <RecentJobsDialog jobs={jobs.filter((job) => !isActiveJob(job))} />
        </div>

        <div ref={listRef} className="mt-3 flex scroll-mt-[calc(var(--shell-top)+1rem)] items-center justify-between gap-4 border-b border-border">
          <label className="flex min-h-12 cursor-pointer items-center gap-4 font-medium">
            <Checkbox
              checked={allFilteredSelected}
              onChange={(event) => toggleFilteredRecipes(event.target.checked)}
              disabled={filteredItems.length === 0}
            />
            Select all
          </label>
          <span className="text-[0.9375rem] text-muted-foreground" aria-live="polite">
            {selectedCount > 0 ? `${selectedCount} selected` : `${filteredItems.length} ${filteredItems.length === 1 ? "recipe" : "recipes"}`}
          </span>
        </div>

        {filteredItems.length === 0 ? <EmptyNote>No recipes match these filters.</EmptyNote> : (
          <ul className="divide-y divide-border">
            {pageItems.map((item) => (
              <RecipeOpsRow
                key={item.recipeId}
                item={item}
                boardLabel={boardOptions.find((option) => option.value === (item.boardId ?? ADDED_HERE_BOARD))?.label ?? item.boardId ?? "Added here"}
                selected={selectedRecipeIds.includes(item.recipeId)}
                onSelectedChange={(checked) => toggleRecipe(item.recipeId, checked)}
              />
            ))}
          </ul>
        )}

        {filteredItems.length > 0 ? (
          <RecipeListPagination
            currentPage={currentPage}
            firstItemIndex={firstItemIndex}
            onPageChange={(nextPage) => {
              setPage(nextPage);
              listRef.current?.scrollIntoView();
            }}
            totalItems={filteredItems.length}
            totalPages={totalPages}
          />
        ) : null}
      </SettingsPanel>
    </>
  );
}

function RecipeListPagination({
  currentPage,
  firstItemIndex,
  onPageChange,
  totalItems,
  totalPages,
}: {
  currentPage: number;
  firstItemIndex: number;
  onPageChange: (page: number) => void;
  totalItems: number;
  totalPages: number;
}) {
  const lastItemIndex = Math.min(firstItemIndex + RECIPES_PER_PAGE, totalItems);

  return (
    <div className="flex items-center justify-between gap-3 border-t border-border pt-4 text-[0.9375rem] text-muted-foreground">
      <p>
        {firstItemIndex + 1}–{lastItemIndex} of {totalItems}
      </p>
      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" disabled={currentPage === 1} onClick={() => onPageChange(currentPage - 1)}>
            Previous
          </Button>
          <Button type="button" variant="secondary" disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function RecipeOpsRow({
  item,
  boardLabel,
  selected,
  onSelectedChange,
}: {
  item: RecipeOpsListItem;
  boardLabel: string;
  selected: boolean;
  onSelectedChange: (checked: boolean) => void;
}) {
  return (
    <li className="flex items-start gap-1 py-2">
      <label className="-ml-3 flex size-11 shrink-0 cursor-pointer items-center justify-center self-center">
        <Checkbox
          checked={selected}
          onChange={(event) => onSelectedChange(event.target.checked)}
          aria-label={`Select recipe ${item.title}`}
        />
      </label>
      <AppTransitionLink
        href={`/settings/recipes/${item.recipeId}`}
        className="group flex min-w-0 flex-1 items-center gap-3.5 rounded-tile py-1 outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring active:opacity-60"
        pendingClassName="opacity-60"
      >
        <span className="relative size-14 shrink-0 overflow-hidden rounded-tile bg-secondary">
          {item.imageUrl ? <RecipeImage src={item.imageUrl} alt="" fill sizes="112px" className="object-cover" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-semibold leading-snug">{item.title || "Untitled recipe"}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {boardLabel} · <LocalDateTime value={item.updatedAt} />
          </span>
          <span className="hidden truncate text-sm text-muted-foreground md:block">{item.sourceUrl ?? "No source link"}</span>
          {item.status !== "recipe_ready" ? (
            <span className="line-clamp-3 text-sm text-muted-foreground">{item.statusReason ?? item.statusSummary}</span>
          ) : null}
          <span className="mt-1.5 flex md:hidden"><StatusBadge status={item.status} /></span>
        </span>
        <span className="hidden shrink-0 md:flex"><StatusBadge status={item.status} /></span>
        <SettingsChevron />
      </AppTransitionLink>
    </li>
  );
}

function Checkbox(props: Omit<ComponentProps<"input">, "type" | "className">) {
  return <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-primary" {...props} />;
}

function isActiveJob(job: RecipeParseJobSummary) {
  return job.canCancel || job.canResume || ["queued", "running", "cancelling"].includes(job.status);
}

function BulkRerunButton({
  children,
  disabled,
}: {
  children: string;
  disabled: boolean;
}) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending || disabled}>
      {pending ? <><ActivityIndicator label="Starting parse job" />Starting job...</> : children}
    </Button>
  );
}

function RecipeParseJobsPanel({
  jobs,
  onRefresh,
  refreshing,
  cancelFormAction,
  resumeFormAction,
}: {
  jobs: RecipeParseJobSummary[];
  onRefresh: () => void;
  refreshing: boolean;
  cancelFormAction: (payload: FormData) => void;
  resumeFormAction: (payload: FormData) => void;
}) {
  const activeJobs = jobs.filter(isActiveJob);
  if (activeJobs.length === 0) return null;

  return (
    <SettingsPanel
      title="Reading recipes"
      description="Progress updates while this page is open."
      actions={(
        <Button type="button" variant="secondary" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? <><ActivityIndicator label="Refreshing jobs" />Refreshing...</> : "Refresh"}
        </Button>
      )}
    >
      <ul className="divide-y divide-border">
        {activeJobs.map((job) => (
          <li key={job.jobId} className="space-y-3 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">Job {job.jobId.slice(0, 8)}</span>
              <StatusPill status={job.status} />
              <JobPhase status={job.status} phase={job.currentPhase} />
            </div>
            <div
              role="progressbar"
              aria-label="Recipes processed"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={job.percentComplete}
              className="h-2 overflow-hidden rounded-full bg-secondary"
            >
              <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-kitchen" style={{ width: `${job.percentComplete}%` }} />
            </div>
            <div className="space-y-0.5 text-[0.9375rem] text-muted-foreground">
              <p className="font-medium text-foreground">
                {job.processedRecipes} of {job.totalRecipes} recipes ({job.percentComplete}%)
              </p>
              <p>{describeJobResults(job)}</p>
              <p>Requested by {job.requestedByLabel} on <LocalDateTime value={job.createdAt} /></p>
              {job.lastHeartbeatAt ? <p>Last update <LocalDateTime value={job.lastHeartbeatAt} /></p> : null}
              {job.lastError ? <p className="text-destructive">{job.lastError}</p> : null}
            </div>
            {job.canResume || job.canCancel ? (
              <div className="flex flex-wrap gap-2">
                {job.canResume ? (
                  <form action={resumeFormAction}>
                    <input type="hidden" name="jobId" value={job.jobId} />
                    <Button type="submit">Resume job</Button>
                  </form>
                ) : null}
                {job.canCancel ? (
                  <form action={cancelFormAction}>
                    <input type="hidden" name="jobId" value={job.jobId} />
                    <Button type="submit" variant="secondary">
                      {job.status === "cancelling" ? "Cancelling..." : "Cancel job now"}
                    </Button>
                  </form>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </SettingsPanel>
  );
}

function RecentJobsDialog({ jobs }: { jobs: RecipeParseJobSummary[] }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary">
          Recent jobs{jobs.length > 0 ? ` (${jobs.length})` : ""}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Recent jobs</DialogTitle>
          <DialogDescription>Finished and cancelled re-parses.</DialogDescription>
        </DialogHeader>
        {jobs.length === 0 ? <EmptyNote>No finished jobs yet.</EmptyNote> : (
          <ul className="mt-3 divide-y divide-border">
            {jobs.map((job) => (
              <li key={job.jobId} className="flex items-center justify-between gap-4 py-3.5">
                <div>
                  <p className="font-semibold">{job.totalRecipes} {job.totalRecipes === 1 ? "recipe" : "recipes"}</p>
                  <p className="text-sm text-muted-foreground"><LocalDateTime value={job.startedAt ?? job.createdAt} /></p>
                  <p className="text-sm text-muted-foreground">{describeJobResults(job)}</p>
                </div>
                <StatusPill status={job.status} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function describeJobResults(job: RecipeParseJobSummary) {
  return [
    `${job.succeededRecipes} succeeded`,
    `${job.reviewNeededRecipes} to review`,
    `${job.failedRecipes} failed`,
    ...(job.cancelledRecipes > 0 ? [`${job.cancelledRecipes} cancelled`] : []),
  ].join(" · ");
}

function StatusPill({ status }: { status: RecipeParseJobSummary["status"] }) {
  const words = status.replaceAll("_", " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  const active = ["queued", "running", "cancelling"].includes(status);

  return (
    <Badge variant="secondary" className="shrink-0">
      {active ? <ActivityIndicator label={`${label} parse job`} className="mr-1.5" /> : null}
      {label}
    </Badge>
  );
}

function JobPhase({ status, phase }: { status: RecipeParseJobSummary["status"]; phase: string }) {
  const active = ["queued", "running", "cancelling"].includes(status);

  return (
    <span className="inline-flex items-center text-[0.9375rem] text-muted-foreground">
      {phase}
      {active ? (
        <span className="status-activity-dots ml-1 inline-flex gap-0.5" aria-hidden="true">
          <span>•</span><span>•</span><span>•</span>
        </span>
      ) : null}
    </span>
  );
}
