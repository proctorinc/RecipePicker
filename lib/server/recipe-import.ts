import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, gte, inArray } from "drizzle-orm";

import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";
import { openDatabase } from "@/lib/server/database";
import { householdRecipeInstructions, householdRecipeParseJobItems, householdRecipeParseJobs, householdRecipes } from "@/lib/server/db";
import { UserFacingError, isUserFacingError } from "@/lib/server/errors";
import { persistExtractionResult } from "@/lib/server/extract";
import { getRecipeStatuses } from "@/lib/server/queries";
import { createRecipeParseJob } from "@/lib/server/recipe-parse-jobs";
import { extractRecipeFromPastedText } from "@/lib/server/recipe-parser";
import { findRecipesByUrlKey } from "@/lib/server/recipe-urls";
import { assertPublicUrl } from "@/lib/server/safe-fetch";
import { sendRecipeParseJobRequestedEvent } from "@/src/inngest/events";

export const MAX_IMPORT_URLS = 25;
export const MAX_PASTED_TEXT_LENGTH = 50_000;
const MAX_URL_LENGTH = 2_048;
const DAILY_IMPORT_LIMIT = 200;
const DAY_MS = 86_400_000;
const QUEUE_ERROR = "We could not start reading these pages. Add the links again in a few minutes.";

type Db = Awaited<ReturnType<typeof openDatabase>>["db"];

export type RecipeImportResult = {
  url: string;
  status: "queued" | "duplicate" | "invalid";
  recipeId: string | null;
  message: string | null;
};
export type RecipeImportStatus = {
  recipeId: string;
  title: string;
  sourceUrl: string | null;
  status: "importing" | "ready" | "needs_review" | "failed";
  canPaste: boolean;
  message: string | null;
};
export type RecipeImportOutcome =
  | { ok: true; results: RecipeImportResult[]; queueError: string | null }
  | { ok: false; message: string };

/** Adds a recipe for every new link and reads the pages in the background. */
export async function importRecipeUrls(args: {
  householdId: string;
  clerkUserId: string;
  urls: string[];
}): Promise<RecipeImportOutcome> {
  const checked = await Promise.all(args.urls.map(checkUrl));
  const { db, sqlite } = await openDatabase();
  let results: RecipeImportResult[];
  let recipeIds: string[];

  try {
    const saved = await sqlite.transaction(async (tx) => {
      const keys = [...new Set(checked.flatMap((entry) => entry.key ?? []))];
      const owners = await findRecipesByUrlKey(tx, args.householdId, keys);
      const newKeys = keys.filter((key) => !owners.has(key));
      if (newKeys.length > 0 && await countRecentImports(tx, args.householdId) + newKeys.length > DAILY_IMPORT_LIMIT) return null;

      const now = new Date().toISOString();
      const newRecipes = newKeys.map((key) => {
        const url = checked.find((entry) => entry.key === key)!.url;
        return {
          recipeId: createId(), householdId: args.householdId, addedVia: "url", sourceUrl: url, sourceUrlKey: key,
          title: titleFromUrl(url), createdAt: now, updatedAt: now,
        };
      });
      if (newRecipes.length > 0) await tx.insert(householdRecipes).values(newRecipes).run();
      const newIdByKey = new Map(newRecipes.map((recipe) => [recipe.sourceUrlKey, recipe.recipeId]));

      const ownerIds = [...owners.values()].map((owner) => owner.recipeId);
      const withContent = new Set(ownerIds.length === 0 ? [] : (await tx
        .select({ recipeId: householdRecipeInstructions.recipeId })
        .from(householdRecipeInstructions)
        .where(inArray(householdRecipeInstructions.recipeId, ownerIds))).map((row) => row.recipeId));
      if (ownerIds.length > 0) {
        // Asking for a recipe by link keeps it, even if its Pin goes away or already has.
        await tx.update(householdRecipes).set({ addedVia: "url", removedAt: null })
          .where(inArray(householdRecipes.recipeId, ownerIds)).run();
      }

      const queued = new Set<string>();
      const entries = checked.map(({ url, key, message }): RecipeImportResult => {
        if (!key) return { url, status: "invalid", recipeId: null, message };
        const owner = owners.get(key);
        const recipeId = owner?.recipeId ?? newIdByKey.get(key)!;
        if (queued.has(recipeId)) {
          return { url, status: "duplicate", recipeId, message: "This link is in your list twice." };
        }
        if (owner && withContent.has(recipeId)) {
          return {
            url, status: "duplicate", recipeId,
            message: owner.removedAt ? "This recipe was removed before. It is back in your library." : "Already in your library.",
          };
        }
        // New links, and earlier ones that never produced a recipe.
        queued.add(recipeId);
        return { url, status: "queued", recipeId, message: null };
      });
      return { entries, recipeIds: [...queued] };
    });
    if (!saved) {
      return { ok: false, message: `Your kitchen can import ${DAILY_IMPORT_LIMIT} links a day. Try again tomorrow.` };
    }
    results = saved.entries;
    recipeIds = saved.recipeIds;
  } finally {
    await sqlite.close();
  }

  return { ok: true, results, queueError: await queueRecipes(args, recipeIds) };
}

async function queueRecipes(args: { householdId: string; clerkUserId: string }, recipeIds: string[]) {
  if (recipeIds.length === 0) return null;
  const job = await createRecipeParseJob({
    householdId: args.householdId,
    requestedByClerkUserId: args.clerkUserId,
    recipeIds,
    // Lets a link that failed before be tried again. None of these have a recipe to replace.
    rerun: true,
    mode: "url_import",
  });
  if (!job.ok) return job.reason === "no_new_recipes" ? null : job.message;

  try {
    await sendRecipeParseJobRequestedEvent({ jobId: job.jobId, householdId: args.householdId, trigger: "create" });
    return null;
  } catch {
    // The sender logs the error. Cancelling frees these recipes, so adding the links again retries them.
    await cancelUnsentJob(job.jobId);
    return QUEUE_ERROR;
  }
}

async function cancelUnsentJob(jobId: string) {
  const { sqlite } = await openDatabase();
  try {
    const now = new Date().toISOString();
    const cancelled = { status: "cancelled", completedAt: now, updatedAt: now };
    await sqlite.transaction(async (tx) => {
      await tx.update(householdRecipeParseJobItems).set(cancelled).where(eq(householdRecipeParseJobItems.jobId, jobId)).run();
      await tx.update(householdRecipeParseJobs).set(cancelled).where(eq(householdRecipeParseJobs.jobId, jobId)).run();
    });
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeImportStatuses(householdId: string, recipeIds: string[]): Promise<RecipeImportStatus[]> {
  if (recipeIds.length === 0) return [];
  const { db, sqlite } = await openDatabase();
  try {
    return await loadImportStatuses(db, householdId, recipeIds);
  } finally {
    await sqlite.close();
  }
}

async function loadImportStatuses(db: Db, householdId: string, recipeIds: string[]): Promise<RecipeImportStatus[]> {
  const where = and(eq(householdRecipes.householdId, householdId), inArray(householdRecipes.recipeId, recipeIds));
  const [recipes, statuses, activeItems] = await Promise.all([
    db.query.householdRecipes.findMany({
      where,
      columns: { recipeId: true, title: true, sourceUrl: true },
      with: {
        pin: { columns: { title: true, link: true } },
        recipeInstructions: { columns: { title: true, canonicalUrl: true } },
      },
    }),
    getRecipeStatuses(db, householdId, where, recipeIds),
    db.select({ recipeId: householdRecipeParseJobItems.recipeId }).from(householdRecipeParseJobItems).where(and(
      inArray(householdRecipeParseJobItems.recipeId, recipeIds),
      inArray(householdRecipeParseJobItems.status, ["queued", "processing"]),
    )),
  ]);
  const active = new Set(activeItems.map((item) => item.recipeId));
  const recipeById = new Map(recipes.map((recipe) => [recipe.recipeId, recipe]));

  return recipeIds.flatMap((recipeId) => {
    const recipe = recipeById.get(recipeId);
    const state = statuses.get(recipeId);
    if (!recipe || !state) return [];
    const status = active.has(recipeId) ? "importing"
      : state.status === "recipe_ready" ? "ready"
        : state.status === "needs_review" ? "needs_review"
          : "failed";
    return [{
      recipeId,
      title: recipe.title ?? recipe.pin?.title ?? recipe.recipeInstructions?.title ?? "Untitled recipe",
      sourceUrl: recipe.recipeInstructions?.canonicalUrl ?? recipe.sourceUrl ?? recipe.pin?.link ?? null,
      status,
      canPaste: status !== "importing" && !state.hasRecipe,
      message: status === "failed" || status === "needs_review"
        ? state.failureReason ?? (status === "failed" ? "We could not read this page. Paste the recipe text instead." : null)
        : null,
    } satisfies RecipeImportStatus];
  });
}

/** Fills in a recipe whose page could not be read, from text the person copied off it. */
export async function savePastedRecipe(args: {
  householdId: string;
  recipeId: string;
  text: string;
  signal?: AbortSignal;
}) {
  const { db, sqlite } = await openDatabase();
  try {
    const [before] = await loadImportStatuses(db, args.householdId, [args.recipeId]);
    const row = await db.query.householdRecipes.findFirst({
      where: (table, { and, eq, isNull }) => and(
        eq(table.householdId, args.householdId),
        eq(table.recipeId, args.recipeId),
        isNull(table.removedAt),
      ),
      with: { pin: true, recipeInstructions: true },
    });
    if (!row || !before) throw new UserFacingError("This recipe is no longer in your library.");
    if (before.status === "importing") throw new UserFacingError("We are still reading this page. Try again in a moment.");
    if (!before.canPaste) throw new UserFacingError("This recipe already has ingredients and steps. Edit it instead.");

    const startedAt = Date.now();
    const sourceUrl = row.sourceUrl ?? row.pin?.link ?? null;
    const extraction = await extractRecipeFromPastedText({
      text: args.text, sourceUrl, householdId: args.householdId, signal: args.signal, database: db,
    });
    // A failed try is not saved, so the reason the page failed stays visible.
    if (!extraction.recipe) {
      throw new UserFacingError(extraction.failureReason ?? "We could not find a recipe in that text. Include the ingredients and steps.");
    }
    await persistExtractionResult(db, args.householdId, row, sourceUrl, extraction, startedAt, args.signal);

    const [after] = await loadImportStatuses(db, args.householdId, [args.recipeId]);
    if (after.canPaste) throw new Error("The pasted recipe was not saved.");
    return { recipeId: after.recipeId, title: after.title, status: after.status === "ready" ? "ready" as const : "needs_review" as const };
  } finally {
    await sqlite.close();
  }
}

async function checkUrl(value: string): Promise<{ url: string; key: string | null; message: string | null }> {
  const url = value.trim();
  const key = url.length > MAX_URL_LENGTH ? null : normalizeRecipeSourceUrl(url);
  if (!key) return { url, key: null, message: "This is not a web link." };
  try {
    await assertPublicUrl(url);
    return { url, key, message: null };
  } catch (error) {
    if (!isUserFacingError(error)) throw error;
    return { url, key: null, message: error.message };
  }
}

async function countRecentImports(db: Pick<Db, "select">, householdId: string) {
  const [row] = await db.select({ total: count() }).from(householdRecipes).where(and(
    eq(householdRecipes.householdId, householdId),
    eq(householdRecipes.addedVia, "url"),
    gte(householdRecipes.createdAt, new Date(Date.now() - DAY_MS).toISOString()),
  ));
  return row?.total ?? 0;
}

/** A readable stand-in until the page has been read, such as "Best chicken soup". */
function titleFromUrl(value: string) {
  const url = new URL(value);
  const slug = url.pathname.split("/").filter((part) => /[a-z]{3}/i.test(part)).pop() ?? "";
  let words = slug;
  try {
    words = decodeURIComponent(slug);
  } catch {
    // Keep the raw text when it is not valid encoding.
  }
  words = words.replace(/\.\w{2,5}$/, "").replace(/[-_+\s]+/g, " ").replace(/^\d+ | \d+$/g, "").trim();
  return words ? (words[0].toUpperCase() + words.slice(1)).slice(0, 200) : url.hostname.replace(/^www\./, "");
}
