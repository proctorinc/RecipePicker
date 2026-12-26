import { cache } from "react";

import { auth } from "@clerk/nextjs/server";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, lte, sql, sum, type SQL } from "drizzle-orm";

import {
  listHouseholdMembers,
  requireHouseholdContext,
} from "@/lib/server/auth";
import { getClerkUsersByIds } from "@/lib/server/clerk-users";
import { openDatabase } from "@/lib/server/database";
import {
  householdBoards,
  householdCanonicalIngredients,
  householdIngredientAliases,
  householdPins,
  householdRecipeEvents,
  householdRecipeExtractions,
  householdRecipeIngredientMeasurements,
  householdRecipeIngredients,
  householdRecipeInstructions,
  householdRecipeParseJobItems,
  householdRecipeReviews,
  householdRecipes,
  householdRecipeSteps,
  pinterestSyncRecipeChanges,
  recipeTagMemberships,
} from "@/lib/server/db";
import {
  normalizeIngredientKey,
  resolveIngredientSearchQuery,
} from "@/lib/server/ingredient-normalization";
import { getPinImageSources } from "@/lib/server/media";
import { listRemotePinterestBoards, parsePinterestScopes } from "@/lib/server/pinterest";
import { isPinterestSyncStale } from "@/lib/pinterest-sync-progress";
import { buildShoppingCartItems, findSavedCartItemState } from "@/lib/shopping-cart";
import { summarizeRecipeOps } from "@/lib/server/recipe-ops-summary";
import { derivePinStatus } from "@/lib/server/status";
import { resolveRecipeImageSources } from "@/lib/recipe-image-sources";
import { ensureSavedForLaterTag } from "@/lib/server/save-for-later";
import {
  LEGACY_SAVE_FOR_LATER_TAG_NORMALIZED_NAME,
  SAVE_FOR_LATER_TAG_NAME,
  SAVE_FOR_LATER_TAG_NORMALIZED_NAME,
} from "@/lib/recipe-tags";
import { defaultFeedFilters, hasActiveFeedFilters, type FeedFilters } from "@/lib/feed-filters";
import { MAX_REFRESHED_FEED_CARDS } from "@/lib/feed-client";
import {
  buildCalendarDays,
  expandDayRange,
  formatMonthLabel,
  getTodayDayString,
  isValidMonthString,
  parseJsonArray,
  parseJsonRecord,
  shiftMonth,
} from "@/lib/utils";
import type {
  BoardSyncSummary,
  CanonicalIngredientOption,
  DashboardSummary,
  FeedPinCard,
  FeedPinsPage,
  FeedSearchMatch,
  HouseholdMemberView,
  HouseholdCookRatingView,
  IngredientReviewQueuePageView,
  IngredientCatalogPageView,
  IngredientReviewSuggestionView,
  RecipeDetailView,
  RecipeHistoryDayView,
  RecipeHistoryEventView,
  RecipeHistoryPageView,
  RecipeHistoryRecipeOption,
  RecipeOpsDetail,
  RecipeOpsListItem,
  RecipeParseJobDetail,
  RecipeParseJobSummary,
  PublicRecipeDetailView,
  PublicRecipeVersionDetailView,
  RecipeReviewView,
  RecipeTagCollectionView,
  RecipeTagView,
  RecipeVersionView,
  ShoppingCartPageView,
} from "@/types/view-models";

type DatabaseHandle = Awaited<ReturnType<typeof openDatabase>>["db"];
type IngredientSearchQuery = Awaited<ReturnType<typeof resolveIngredientSearchQuery>>;
type FeedOrderRow = {
  recipeId: string;
  updatedAt: string;
  averageRating: number | null;
  searchMatchTier: number;
  searchMatches: FeedSearchMatch[];
};

type FeedCursor = {
  searchMatchTier: number;
  averageRating: number | null;
  updatedAt: string;
  recipeId: string;
  randomSeed: string | null;
};

const DEFAULT_FEED_PAGE_SIZE = 50;
const MAX_FEED_PAGE_SIZE = 100;
const PINTEREST_FOLDER_SOURCE = "pinterest";
const PIN_CONTENT_COLUMNS = {
  title: true,
  description: true,
  link: true,
  dominantColor: true,
  mediaJson: true,
  rawJson: true,
} as const;
const RECIPE_CONTENT_RELATION = {
  columns: { rawRecipeJson: false, nutritionJson: false } as const,
  with: {
    ingredients: {
      columns: { aiSuggestionsJson: false, aiParseReason: false } as const,
      orderBy: [asc(householdRecipeIngredients.position)],
      with: {
        canonicalIngredient: { columns: { displayName: true } as const },
        measurements: { orderBy: [asc(householdRecipeIngredientMeasurements.position)] },
      },
    },
    steps: { orderBy: [asc(householdRecipeSteps.position)] },
  },
};

export async function getCustomRecipeBoardOptions() {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const [rows, connection] = await Promise.all([
      db.query.boardSyncSubscriptions.findMany({
      where: (table, { and, eq }) => and(
        eq(table.householdId, context.householdId),
        eq(table.syncEnabled, true),
      ),
      orderBy: (table, { asc }) => [asc(table.boardName)],
      }),
      db.query.pinterestAccounts.findFirst({
        where: (table, { and, eq }) => and(
          eq(table.householdId, context.householdId),
          eq(table.provider, "pinterest"),
          eq(table.connectionStatus, "active"),
        ),
        columns: { scope: true },
      }),
    ]);
    const scopes = parsePinterestScopes(connection?.scope);
    return {
      canPublish: scopes.has("pins:write") && scopes.has("boards:read"),
      boards: rows.map((row) => ({
      boardId: row.pinterestBoardId,
      name: row.boardName || "Untitled Pinterest board",
      })),
    };
  } finally {
    await sqlite.close();
  }
}

export async function getFeedPinsPage({
  searchText,
  cursor,
  pageSize = DEFAULT_FEED_PAGE_SIZE,
  tagId,
  filters = defaultFeedFilters,
  randomSeed,
}: {
  searchText?: string;
  cursor?: string | null;
  pageSize?: number;
  tagId?: string;
  filters?: FeedFilters;
  /** Used by tests and callers continuing an existing randomized feed. */
  randomSeed?: string;
}): Promise<FeedPinsPage> {
  const context = await requireHouseholdContext();
  const generatedAt = Date.now();
  const { db, sqlite } = await openDatabase();

  try {
    const normalizedPageSize = Number.isInteger(pageSize)
      ? Math.min(Math.max(pageSize, 1), MAX_FEED_PAGE_SIZE)
      : DEFAULT_FEED_PAGE_SIZE;
    const decodedCursor = decodeFeedCursor(cursor);
    const shouldRandomize = !searchText?.trim() && !tagId && !hasActiveFeedFilters(filters);
    const activeRandomSeed = shouldRandomize
      ? decodedCursor?.randomSeed ?? randomSeed ?? crypto.randomUUID()
      : null;
    const orderedRows = activeRandomSeed
      ? await getRandomFeedOrder(db, context.householdId, activeRandomSeed)
      : await getSortedFeedOrder(db, {
          householdId: context.householdId,
          searchText,
          tagId,
          filters,
          isContinuation: decodedCursor !== null,
        });
    let startIndex = 0;
    if (decodedCursor) {
      const nextIndex = orderedRows.findIndex((row) =>
        activeRandomSeed
          ? compareRandomFeedOrder(activeRandomSeed, row.recipeId, decodedCursor.recipeId) > 0
          : isAfterCursor(row, decodedCursor),
      );
      startIndex = nextIndex === -1 ? orderedRows.length : nextIndex;
    }
    const pageRows = orderedRows.slice(startIndex, startIndex + normalizedPageSize);
    const hasMore = orderedRows.length > startIndex + normalizedPageSize;

    return {
      items: await loadFeedCards(db, context.householdId, pageRows),
      nextCursor: hasMore ? encodeFeedCursor(pageRows[pageRows.length - 1], activeRandomSeed) : null,
      hasMore,
      generatedAt,
    };
  } finally {
    await sqlite.close();
  }
}

/** Fresh cards for recipes already on screen. Removed recipes, and other kitchens' recipes, are left out. */
export async function getFeedCards(recipeIds: string[]): Promise<FeedPinCard[]> {
  const { householdId } = await requireHouseholdContext();
  const ids = [...new Set(recipeIds)].slice(0, MAX_REFRESHED_FEED_CARDS);
  if (ids.length === 0) return [];
  const { db, sqlite } = await openDatabase();

  try {
    const rows = await db.select({
      recipeId: householdRecipes.recipeId,
      householdId: householdRecipes.householdId,
      removedAt: householdRecipes.removedAt,
    })
      .from(householdRecipes)
      // Scoped below instead of here, so SQLite looks up these ids rather than walking the kitchen's index.
      .where(inArray(householdRecipes.recipeId, ids));
    const visible = rows.filter((row) => row.householdId === householdId && row.removedAt === null);
    return await loadFeedCards(db, householdId, visible.map(({ recipeId }) => ({
      recipeId, updatedAt: "", averageRating: null, searchMatchTier: getBestSearchMatchTier([]), searchMatches: [],
    })));
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeDetail(
  recipeId: string,
): Promise<RecipeDetailView | null> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const row = await db.query.householdRecipes
      .findFirst({
        where: (table, { and, eq, isNull }) =>
          and(
            eq(table.recipeId, recipeId),
            eq(table.householdId, context.householdId),
            isNull(table.removedAt),
          ),
        with: {
          pin: { columns: PIN_CONTENT_COLUMNS },
          recipeExtractions: {
            columns: {
              status: true,
              method: true,
              selected: true,
              sourceId: true,
              contentVariant: true,
              lowConfidence: true,
              failureReason: true,
              warningsJson: true,
            },
            orderBy: (table, { desc: orderDesc }) => [orderDesc(table.createdAt)],
          },
          folderMemberships: {
            where: (table, { eq }) => eq(table.source, PINTEREST_FOLDER_SOURCE),
            with: {
              folder: {
                with: {
                  parentFolder: true,
                },
              },
            },
          },
          tagMemberships: {
            with: {
              tag: true,
            },
          },
          recipeInstructions: RECIPE_CONTENT_RELATION,
          reviews: {
            orderBy: (table, { desc: orderDesc }) => [orderDesc(table.createdAt)],
            with: {
              event: true,
            },
          },
        },
      });

    if (!row) {
      return null;
    }

    const storedVersions = await db.query.householdRecipeVersions.findMany({
      where: (table, { and, eq }) => and(eq(table.recipeId, row.recipeId), eq(table.householdId, context.householdId)),
      orderBy: (table, { asc }) => [asc(table.versionNumber)],
    });
    const content = toRecipeContent(row);
    const versions = withLiveContent(row, content, storedVersions);
    const primaryVersion = versions[versions.length - 1];
    const primaryIngredientText = getVersionIngredientText(primaryVersion, content.ingredients);
    const latestExtraction = row.recipeExtractions[0];
    const selectedExtraction = row.recipeExtractions.find(
      (extraction) => extraction.selected && extraction.sourceId === row.recipeInstructions?.sourceId,
    ) ?? latestExtraction;
    const reviewerNames = await getReviewerNameMap(row.reviews);
    const reviews = row.reviews
      .map((review) => toRecipeReviewView(review, row, reviewerNames, context, versionNumberForReview(review.recipeVersionId, versions)))
      .sort(compareReviewsByDate);
    const aggregate = getRecipeReviewAggregate(row.reviews);
    const folderPath = buildRecipeFolderPath(row.folderMemberships[0]?.folder ?? null);
    const imageSources = resolveRecipeImageSources(
      row.imageUrl,
      row.recipeInstructions?.imageUrl,
      row.pin?.mediaJson,
      row.pin?.rawJson,
    );
    const status = derivePinStatus({
      removedAt: row.removedAt,
      hasRecipe: Boolean(row.recipeInstructions),
      latestExtractionStatus: latestExtraction?.status,
      latestExtractionLowConfidence: latestExtraction?.lowConfidence,
      ingredientReviewCount: getIngredientReviewCount(row.recipeInstructions?.ingredients),
    });
    const statusSummary = summarizeRecipeOps({
      status,
      hasRecipeContent: Boolean(row.recipeInstructions),
      latestExtractionStatus: latestExtraction?.status ?? null,
      latestFailureReason: latestExtraction?.failureReason ?? null,
      latestLowConfidence: latestExtraction?.lowConfidence ?? false,
      ingredientReviewCount: getIngredientReviewCount(row.recipeInstructions?.ingredients),
      latestWarnings: parseJsonArray(latestExtraction?.warningsJson),
    });
    return {
      recipeId: row.recipeId,
      tags: row.tagMemberships
        .map(({ tag }) => ({
          tagId: tag.tagId,
          name: tag.normalizedName === LEGACY_SAVE_FOR_LATER_TAG_NORMALIZED_NAME ? SAVE_FOR_LATER_TAG_NAME : tag.name,
        }))
        .sort((left, right) => left.name.localeCompare(right.name)),
      folderPath,
      canPublishToPinterest: row.pinId === null,
      title: content.title,
      imageUrl: content.imageUrl,
      previewImageUrl: imageSources.previewImageUrl,
      description: content.description,
      author: row.recipeInstructions?.author ?? null,
      siteName: row.recipeInstructions?.siteName ?? null,
      sourceUrl: row.recipeInstructions?.canonicalUrl ?? row.sourceUrl ?? row.pin?.link ?? null,
      status,
      isFlagged: row.isFlagged,
      dominantColor: row.pin?.dominantColor ?? null,
      yieldText: row.recipeInstructions?.yieldText ?? null,
      prepTime: row.recipeInstructions?.prepTime ?? null,
      cookTime: row.recipeInstructions?.cookTime ?? null,
      totalTime: row.recipeInstructions?.totalTime ?? null,
      averageRating: aggregate.averageRating,
      reviewCount: aggregate.reviewCount,
      reviews,
      primaryVersionNumber: primaryVersion.versionNumber,
      versions: toRecipeVersionViews(versions),
      ingredients: content.ingredients.map((ingredient) => {
        const text = primaryIngredientText.get(ingredient.id) ?? ingredient.originalText;
        return { ...ingredient, originalText: text, displayText: text };
      }),
      steps: content.steps,
      extractionProvenance:
        selectedExtraction?.contentVariant === "pin_image_ocr"
          ? "image"
          : selectedExtraction?.contentVariant === "pinterest_video"
            ? "video"
            : null,
      extractionSummary: latestExtraction
        ? `${latestExtraction.status.replaceAll("_", " ")}${latestExtraction.method ? ` via ${latestExtraction.method}` : ""}`
        : null,
      statusSummary: statusSummary.plainLanguageStatus,
      statusReason: statusSummary.latestAttentionReason,
    };
  } finally {
    await sqlite.close();
  }
}

/**
 * Loads only the fields safe to show to anyone who knows a recipe's public URL.
 * Unlike getRecipeDetail, this deliberately does not resolve a household or load
 * reviews, folders, extraction state, or raw Pinterest records. Cached per
 * request because the page and its metadata both need it.
 */
export const getPublicRecipeDetail = cache(async function getPublicRecipeDetail(
  recipeId: string,
  versionNumber = 1,
): Promise<PublicRecipeVersionDetailView | null> {
  if (!Number.isInteger(versionNumber) || versionNumber < 1) return null;
  const { db, sqlite } = await openDatabase();

  try {
    const recipe = await findPublicRecipe(db, recipeId);
    if (!recipe) return null;

    const [selected, latestVersion] = await Promise.all([
      db.query.householdRecipeVersions.findFirst({
        where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.versionNumber, versionNumber)),
        columns: { snapshotJson: true },
      }),
      findLatestVersionNumber(db, recipeId),
    ]);
    if (!selected && (latestVersion !== null || versionNumber !== 1)) return null;

    let content = selected ? parseRecipeSnapshot(selected.snapshotJson) : null;
    let previewImageUrl: string | null = null;
    if (!content || (isEmptyRecipeContent(content) && latestVersion === 1)) {
      const row = await db.query.householdRecipes.findFirst({
        where: (table, { eq }) => eq(table.recipeId, recipeId),
        with: { pin: { columns: PIN_CONTENT_COLUMNS }, recipeInstructions: RECIPE_CONTENT_RELATION },
      });
      const liveContent = row ? toRecipeContent(row) : null;
      if (row && liveContent && (!content || !isEmptyRecipeContent(liveContent))) {
        content = liveContent;
        previewImageUrl = resolveRecipeImageSources(
          row.imageUrl,
          row.recipeInstructions?.imageUrl,
          row.pin?.mediaJson,
          row.pin?.rawJson,
        ).previewImageUrl;
      }
    }
    if (!content) return null;

    return {
      recipeId,
      title: content.title,
      description: content.description ?? null,
      imageUrl: content.imageUrl ?? null,
      previewImageUrl,
      sourceUrl: content.sourceUrl ?? null,
      dominantColor: content.dominantColor ?? null,
      yieldText: content.yieldText ?? null,
      prepTime: content.prepTime ?? null,
      cookTime: content.cookTime ?? null,
      totalTime: content.totalTime ?? null,
      // Review state is for the kitchen only; visitors cannot act on it.
      ingredients: content.ingredients.map((ingredient) => ({ ...ingredient, normalizationStatus: "auto_matched" as const })),
      steps: content.steps,
      householdName: recipe.household.name || "A Food Picker kitchen",
      versionNumber,
      latestVersionNumber: latestVersion ?? 1,
    };
  } finally {
    await sqlite.close();
  }
});

export async function getLatestPublicRecipeVersion(recipeId: string): Promise<number | null> {
  const { db, sqlite } = await openDatabase();
  try {
    if (!(await findPublicRecipe(db, recipeId))) return null;
    return (await findLatestVersionNumber(db, recipeId)) ?? 1;
  } finally {
    await sqlite.close();
  }
}

async function findPublicRecipe(db: DatabaseHandle, recipeId: string) {
  return await db.query.householdRecipes.findFirst({
    where: (table, { and, eq, isNull }) => and(eq(table.recipeId, recipeId), isNull(table.removedAt)),
    columns: { recipeId: true },
    with: { household: { columns: { name: true } } },
  });
}

async function findLatestVersionNumber(db: DatabaseHandle, recipeId: string) {
  const latest = await db.query.householdRecipeVersions.findFirst({
    where: (table, { eq }) => eq(table.recipeId, recipeId),
    orderBy: (table, { desc: orderDesc }) => [orderDesc(table.versionNumber)],
    columns: { versionNumber: true },
  });
  return latest?.versionNumber ?? null;
}

/**
 * Checks access without provisioning a household, so public URLs remain safe
 * for visitors who are signed out or have not joined the recipe's household.
 */
export async function hasCurrentUserRecipeAccess(recipeId: string): Promise<boolean> {
  const { userId } = await auth();

  if (!userId) {
    return false;
  }

  const { db, sqlite } = await openDatabase();

  try {
    const membership = await db.query.householdMembers.findFirst({
      where: (table, { eq }) => eq(table.clerkUserId, userId),
      orderBy: (table, { asc }) => [asc(table.joinedAt), asc(table.membershipId)],
      columns: { householdId: true },
    });

    if (!membership) {
      return false;
    }

    const recipe = await db.query.householdRecipes.findFirst({
      where: (table, { and, eq, isNull }) =>
        and(
          eq(table.recipeId, recipeId),
          eq(table.householdId, membership.householdId),
          isNull(table.removedAt),
        ),
      columns: { recipeId: true },
    });

    return Boolean(recipe);
  } finally {
    await sqlite.close();
  }
}

type FolderPathRecord = {
  folderId: string;
  name: string | null;
  sourceType: string;
  parentFolder: {
    folderId: string;
    name: string | null;
    sourceType: string;
  } | null;
};

function buildRecipeFolderPath(folder: FolderPathRecord | null) {
  if (!folder) {
    return [];
  }

  const path: RecipeDetailView["folderPath"] = [
    {
      folderId: folder.folderId,
      name: folder.name,
      sourceType: folder.sourceType === "section" ? "section" : "board",
    },
  ];

  if (folder.parentFolder) {
    path.unshift({
      folderId: folder.parentFolder.folderId,
      name: folder.parentFolder.name,
      sourceType: folder.parentFolder.sourceType === "section" ? "section" : "board",
    });
  }

  return path;
}

export async function getRecipeHistoryPage(
  monthParam?: string,
  selectedRecipeId?: string,
): Promise<RecipeHistoryPageView> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  const today = getTodayDayString(new Date(), context.householdTimeZone);
  const month = isValidMonthString(monthParam ?? "")
    ? (monthParam as string)
    : today.slice(0, 7);
  const calendarDays = buildCalendarDays(month);

  try {
    const [eventRows, [selectedRecipe = null]] = await Promise.all([
      db.query.householdRecipeEvents.findMany({
        where: (table, { and, eq }) =>
          and(
            eq(table.householdId, context.householdId),
            gte(table.date, calendarDays[0].date),
            lte(table.date, calendarDays[calendarDays.length - 1].date),
          ),
        orderBy: (table, { asc: orderAsc }) => [
          orderAsc(table.date),
          orderAsc(table.createdAt),
        ],
        with: {
          recipe: {
            columns: { recipeId: true, title: true, imageUrl: true, description: true },
            with: {
              pin: { columns: { title: true, description: true, mediaJson: true, rawJson: true } },
              recipeInstructions: { columns: { title: true, description: true, siteName: true, imageUrl: true } },
            },
          },
          review: true,
        },
      }),
      selectedRecipeId
        ? loadRecipeOptions(db, context.householdId, selectedRecipeId)
        : [],
    ]);
    const [versionNumbers, reviewerNames] = await Promise.all([
      getVersionNumbers(db, eventRows.flatMap((event) => event.review?.recipeVersionId ?? [])),
      getReviewerNameMap(eventRows.flatMap((event) => event.review ?? [])),
    ]);

    const eventsByDate = new Map<string, RecipeHistoryEventView[]>();

    for (const event of eventRows) {
      const eventView = toRecipeHistoryEventView(event, reviewerNames, context, today, versionNumbers);
      const existing = eventsByDate.get(event.date) ?? [];
      existing.push(eventView);
      eventsByDate.set(event.date, existing);
    }

    const days: RecipeHistoryDayView[] = calendarDays.map((day) => ({
      date: day.date,
      dayNumber: day.dayNumber,
      inCurrentMonth: day.inCurrentMonth,
      isToday: day.date === today,
      isFuture: day.date > today,
      events: eventsByDate.get(day.date) ?? [],
    }));

    return {
      month,
      monthLabel: formatMonthLabel(month),
      today,
      previousMonth: shiftMonth(month, -1),
      nextMonth: shiftMonth(month, 1),
      days,
      selectedRecipe,
    };
  } finally {
    await sqlite.close();
  }
}

/** Every recipe a meal can be planned from. Loaded only when the recipe search opens. */
export async function getRecipeOptions(): Promise<RecipeHistoryRecipeOption[]> {
  const { householdId } = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    return await loadRecipeOptions(db, householdId);
  } finally {
    await sqlite.close();
  }
}

async function loadRecipeOptions(
  db: DatabaseHandle,
  householdId: string,
  recipeId?: string,
): Promise<RecipeHistoryRecipeOption[]> {
  const [recipes, ratings] = await Promise.all([
    selectRecipeSummaries(db, recipeId
      ? and(eq(householdRecipes.recipeId, recipeId), activeRecipesOf(householdId))
      : activeRecipesOf(householdId)),
    getRatingAggregates(db, householdId, recipeId ? [recipeId] : undefined),
  ]);
  const images = await resolveSummaryImages(db, recipes);
  return recipes
    .map((recipe) => ({
      recipeId: recipe.recipeId,
      recipeTitle: getSummaryTitle(recipe),
      recipeImageUrl: images.get(recipe.recipeId)?.imageUrl ?? null,
      recipePreviewImageUrl: images.get(recipe.recipeId)?.previewImageUrl ?? null,
      dominantColor: recipe.dominantColor,
      ...(ratings.get(recipe.recipeId) ?? UNRATED),
    }))
    .sort((left, right) => left.recipeTitle.localeCompare(right.recipeTitle));
}

export async function getShoppingCartPage(): Promise<ShoppingCartPageView> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const [activeCart, history, alwaysHaves] = await Promise.all([
      db.query.householdShoppingCarts.findFirst({
        where: (table, { and, eq: equals }) => and(equals(table.householdId, context.householdId), equals(table.status, "active")),
        orderBy: (table, { desc: orderDesc }) => [orderDesc(table.updatedAt)],
      }),
      db.query.householdShoppingCarts.findMany({
        where: (table, { and, eq: equals }) => and(equals(table.householdId, context.householdId), equals(table.status, "archived")),
        orderBy: (table, { desc: orderDesc }) => [orderDesc(table.updatedAt)],
        columns: { cartId: true, startDate: true, endDate: true, createdAt: true },
      }),
      db.query.householdAlwaysHaveIngredients.findMany({
        where: (table, { eq: equals }) => equals(table.householdId, context.householdId),
        with: { canonicalIngredient: true },
        orderBy: (table, { asc: orderAsc }) => [orderAsc(table.createdAt)],
      }),
    ]);
    const selectedDates = activeCart ? expandDayRange(activeCart.startDate, activeCart.endDate) : [];
    const [events, itemStates] = await Promise.all([
      selectedDates.length > 0
        ? db.query.householdRecipeEvents.findMany({
            where: (table, { and, eq: equals }) => and(equals(table.householdId, context.householdId), inArray(table.date, selectedDates)),
            orderBy: (table, { asc: orderAsc }) => [orderAsc(table.date), orderAsc(table.createdAt)],
            with: {
              recipe: {
                columns: { title: true, imageUrl: true },
                with: {
                  pin: { columns: { title: true, mediaJson: true, rawJson: true } },
                  recipeInstructions: {
                    columns: { title: true, imageUrl: true },
                    with: {
                      ingredients: {
                        columns: { aiSuggestionsJson: false, aiParseReason: false },
                        orderBy: (table, { asc: orderAsc }) => [orderAsc(table.position)],
                        with: {
                          canonicalIngredient: { columns: { displayName: true } },
                          measurements: { orderBy: (table, { asc: orderAsc }) => [orderAsc(table.position)] },
                          alternatives: {
                            orderBy: (table, { asc: orderAsc }) => [orderAsc(table.position)],
                            with: { canonicalIngredient: true },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      activeCart ? db.query.householdShoppingCartItemStates.findMany({ where: (table, { eq: equals }) => equals(table.cartId, activeCart.cartId) }) : Promise.resolve([]),
    ]);
    const sourceMeals = events.map((event) => ({
      eventId: event.eventId,
      date: event.date,
      recipeId: event.recipeId,
      recipeTitle: event.recipe.title ?? event.recipe.pin?.title ?? event.recipe.recipeInstructions?.title ?? "Untitled recipe",
      recipeImageUrl: resolveRecipeImageSources(
        event.recipe.imageUrl,
        event.recipe.recipeInstructions?.imageUrl,
        event.recipe.pin?.mediaJson,
        event.recipe.pin?.rawJson,
      ).imageUrl,
    }));
    const allItems = buildShoppingCartItems(events.flatMap((event) => {
      const sourceMeal = sourceMeals.find((meal) => meal.eventId === event.eventId)!;
      return (event.recipe.recipeInstructions?.ingredients ?? []).map((ingredient) => ({
        ingredientId: ingredient.ingredientId,
        canonicalIngredientId: ingredient.canonicalIngredientId,
        canonicalName: ingredient.canonicalIngredient?.displayName ?? null,
        originalText: ingredient.originalText,
        ingredientText: ingredient.ingredientText,
        amountText: ingredient.amountText,
        amountValue: ingredient.amountValue,
        amountMaxValue: ingredient.amountMaxValue,
        unit: ingredient.unit,
        measurements: ingredient.measurements.map((measurement) => ({ amountText: measurement.amountText, amountValue: measurement.amountValue, amountMaxValue: measurement.amountMaxValue, unit: measurement.unit })),
        normalizationStatus: ingredient.normalizationStatus,
        alternatives: ingredient.alternatives.map((alternative) => ({
          alternativeId: alternative.alternativeId,
          ingredientText: alternative.ingredientText,
          canonicalIngredientId: alternative.canonicalIngredientId,
          canonicalName: alternative.canonicalIngredient?.displayName ?? null,
          normalizationStatus: alternative.normalizationStatus,
        })),
        sourceMeal,
      }));
    }));
    const enabledAlwaysHaveIds = new Set(alwaysHaves.filter((item) => item.enabled).map((item) => item.canonicalIngredientId));
    const stateByItemId = new Map(itemStates.map((item) => [item.itemId, item]));
    return {
      cartId: activeCart?.cartId ?? null,
      startDate: activeCart?.startDate ?? null,
      endDate: activeCart?.endDate ?? null,
      selectedDates,
      sourceMeals,
      items: allItems
        .filter((item) => item.alternativeOptions
          ? !item.alternativeOptions.some((option) => option.canonicalIngredientId && enabledAlwaysHaveIds.has(option.canonicalIngredientId))
          : !item.canonicalIngredientId || !enabledAlwaysHaveIds.has(item.canonicalIngredientId))
        .map((item, index) => {
          const state = findSavedCartItemState(item, stateByItemId);
          return { ...item, isAlwaysHave: item.canonicalIngredientId ? alwaysHaves.some((alwaysHave) => alwaysHave.canonicalIngredientId === item.canonicalIngredientId) : false, checked: state?.checked ?? false, sortPosition: state?.sortPosition ?? index };
        })
        .sort((left, right) => Number(left.checked) - Number(right.checked) || left.sortPosition - right.sortPosition || left.displayName.localeCompare(right.displayName)),
      alwaysHaves: alwaysHaves.map((item) => ({ canonicalIngredientId: item.canonicalIngredientId, displayName: item.canonicalIngredient.displayName, enabled: item.enabled })),
      history,
    };
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeOpsList(
  searchText?: string,
): Promise<RecipeOpsListItem[]> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const where = eq(householdRecipes.householdId, context.householdId);
    const [rows, statuses] = await Promise.all([
      selectRecipeSummaries(db, where),
      getRecipeStatuses(db, context.householdId, where),
    ]);
    const images = await resolveSummaryImages(db, rows);
    const normalizedQuery = searchText?.trim().toLowerCase() ?? "";

    return rows
      .map((row) => {
        const state = statuses.get(row.recipeId);
        const status = state?.status ?? "not_extracted";
        const summary = summarizeRecipeOps({
          status,
          hasRecipeContent: state?.hasRecipe ?? false,
          latestExtractionStatus: state?.extractionStatus ?? null,
          latestFailureReason: state?.failureReason ?? null,
          latestLowConfidence: state?.lowConfidence ?? false,
          ingredientReviewCount: state?.ingredientReviewCount ?? 0,
          latestWarnings: parseJsonArray(state?.warningsJson),
        });

        return {
          recipeId: row.recipeId,
          title: getSummaryTitle(row),
          boardId: row.pinterestBoardId,
          status,
          isFlagged: row.isFlagged,
          updatedAt: row.updatedAt,
          imageUrl: images.get(row.recipeId)?.imageUrl ?? null,
          sourceUrl: row.canonicalUrl ?? row.link,
          statusSummary: summary.plainLanguageStatus,
          statusReason: summary.latestAttentionReason,
        } satisfies RecipeOpsListItem;
      })
      .filter(
        (row) =>
          !normalizedQuery ||
          `${row.title} ${row.boardId} ${row.sourceUrl ?? ""}`
            .toLowerCase()
            .includes(normalizedQuery),
      )
      .sort((left, right) =>
        (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""),
      );
  } finally {
    await sqlite.close();
  }
}

export async function getPinterestSyncHistory(limit = 25) {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const runs = await db.query.pinterestSyncRuns.findMany({
      where: (table, { eq }) => eq(table.householdId, context.householdId),
      orderBy: (table, { desc: orderDesc }) => [orderDesc(table.startedAt)],
      limit,
    });
    return await withPinterestSyncChangeCounts(db, await resolveUnfinishedSyncRuns(db, runs));
  } finally {
    await sqlite.close();
  }
}

export async function getPinterestSyncRunDetail(syncRunId: string) {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const run = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.syncRunId, syncRunId),
        eq(table.householdId, context.householdId),
      ),
    });
    if (!run) return null;
    const storedJob = await db.query.pinterestSyncJobs.findFirst({
      where: (table, { eq }) => eq(table.syncRunId, syncRunId),
      columns: SYNC_JOB_COLUMNS,
    });
    const resolvedRun = resolveSyncRunStatus(run, storedJob);
    const job = storedJob && resolvedRun.status === "error" && isUnfinishedSyncJob(storedJob)
      ? { ...storedJob, status: "error" }
      : storedJob;
    const latestRun = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { eq }) => eq(table.householdId, context.householdId),
      orderBy: (table, { desc: orderDesc }) => [orderDesc(table.startedAt)],
      columns: { syncRunId: true },
    });
    const changes = await db.query.pinterestSyncRecipeChanges.findMany({
      where: (table, { eq }) => eq(table.syncRunId, syncRunId),
      orderBy: (table, { asc: orderAsc }) => [orderAsc(table.createdAt)],
    });
    const recipeIds = changes.map((change) => change.recipeId);
    const recipes = recipeIds.length === 0 ? [] : await db.query.householdRecipes.findMany({
      where: (table, { and, eq, inArray }) => and(
        eq(table.householdId, context.householdId),
        inArray(table.recipeId, recipeIds),
      ),
      columns: { recipeId: true, title: true },
      with: { pin: { columns: { title: true } }, recipeInstructions: { columns: { title: true } } },
    });
    const recipeById = new Map(recipes.map((recipe) => [recipe.recipeId, recipe]));
    const [countedRun] = await withPinterestSyncChangeCounts(db, [resolvedRun]);
    return {
      run: countedRun,
      job,
      isLatestRun: latestRun?.syncRunId === syncRunId,
      changes: changes.map((change) => {
        const recipe = recipeById.get(change.recipeId);
        return {
          ...change,
          title: recipe?.title ?? recipe?.pin?.title ?? recipe?.recipeInstructions?.title ?? "Untitled recipe",
          recipeExists: Boolean(recipe),
        };
      }),
    };
  } finally {
    await sqlite.close();
  }
}

export async function getPinterestSyncRunProgress(syncRunId: string) {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const run = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.syncRunId, syncRunId),
        eq(table.householdId, context.householdId),
      ),
      columns: SYNC_PROGRESS_COLUMNS,
    });
    return run ? (await resolveUnfinishedSyncRuns(db, [run]))[0] : undefined;
  } finally {
    await sqlite.close();
  }
}

/** Returns the current household's active Pinterest sync, if there is one. */
export async function getActivePinterestSyncRunProgress() {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const run = await db.query.pinterestSyncRuns.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.householdId, context.householdId),
        eq(table.status, "running"),
      ),
      orderBy: (table, { desc: orderDesc }) => [orderDesc(table.startedAt)],
      columns: SYNC_PROGRESS_COLUMNS,
    });
    if (!run) return undefined;
    const [resolved] = await resolveUnfinishedSyncRuns(db, [run]);
    return resolved.status === "running" ? resolved : undefined;
  } finally {
    await sqlite.close();
  }
}

const SYNC_PROGRESS_COLUMNS = {
  syncRunId: true,
  status: true,
  trigger: true,
  startedAt: true,
  completedAt: true,
  expectedPinCount: true,
  processedPinCount: true,
  pinCount: true,
  message: true,
} as const;
const SYNC_JOB_COLUMNS = {
  jobId: true,
  syncRunId: true,
  status: true,
  lastError: true,
  lastHeartbeatAt: true,
  updatedAt: true,
  completedAt: true,
} as const;

type SyncRunState = {
  syncRunId: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  message: string | null;
};
type SyncJobState = {
  syncRunId: string;
  status: string;
  lastError: string | null;
  lastHeartbeatAt: string | null;
  updatedAt: string;
  completedAt: string | null;
};

function isUnfinishedSyncJob(job: SyncJobState) {
  return job.status === "queued" || job.status === "running";
}

async function resolveUnfinishedSyncRuns<TRun extends SyncRunState>(db: DatabaseHandle, runs: TRun[]): Promise<TRun[]> {
  const unfinishedIds = runs.filter((run) => run.status === "running").map((run) => run.syncRunId);
  if (unfinishedIds.length === 0) return runs;
  const jobs = await db.query.pinterestSyncJobs.findMany({
    where: (table, { inArray }) => inArray(table.syncRunId, unfinishedIds),
    columns: SYNC_JOB_COLUMNS,
  });
  const jobByRunId = new Map(jobs.map((job) => [job.syncRunId, job]));
  return runs.map((run) => resolveSyncRunStatus(run, jobByRunId.get(run.syncRunId)));
}

/**
 * Reports a run whose job finished or stopped sending heartbeats as finished,
 * without writing, so an interrupted sync never looks active.
 */
function resolveSyncRunStatus<TRun extends SyncRunState>(run: TRun, job: SyncJobState | undefined): TRun {
  if (run.status !== "running") return run;
  if (job && !isUnfinishedSyncJob(job)) {
    return { ...run, status: job.status, completedAt: job.completedAt ?? job.updatedAt, message: job.lastError };
  }

  const isStale = isPinterestSyncStale({
    runStatus: run.status,
    runStartedAt: run.startedAt,
    jobUpdatedAt: job?.updatedAt,
    jobLastHeartbeatAt: job?.lastHeartbeatAt,
  });
  if (!isStale) return run;

  return {
    ...run,
    status: "error",
    completedAt: job?.lastHeartbeatAt ?? job?.updatedAt ?? run.startedAt,
    message: "Pinterest sync was interrupted before it finished. You can retry it.",
  };
}

async function withPinterestSyncChangeCounts<TRun extends {
  syncRunId: string;
  createdRecipeCount: number;
  removedRecipeCount: number;
  restoredRecipeCount: number;
}>(db: DatabaseHandle, runs: TRun[]) {
  if (runs.length === 0) return runs;
  const changes = await db
    .select({
      syncRunId: pinterestSyncRecipeChanges.syncRunId,
      changeType: pinterestSyncRecipeChanges.changeType,
      total: count(),
    })
    .from(pinterestSyncRecipeChanges)
    .where(inArray(pinterestSyncRecipeChanges.syncRunId, runs.map((run) => run.syncRunId)))
    .groupBy(pinterestSyncRecipeChanges.syncRunId, pinterestSyncRecipeChanges.changeType);
  const countsByRunId = new Map<string, Record<"created" | "removed" | "restored", number>>();
  for (const { syncRunId, changeType, total } of changes) {
    if (changeType !== "created" && changeType !== "removed" && changeType !== "restored") continue;
    const counts = countsByRunId.get(syncRunId) ?? { created: 0, removed: 0, restored: 0 };
    counts[changeType] = total;
    countsByRunId.set(syncRunId, counts);
  }
  return runs.map((run) => {
    const counts = countsByRunId.get(run.syncRunId);
    return counts ? {
      ...run,
      createdRecipeCount: counts.created,
      removedRecipeCount: counts.removed,
      restoredRecipeCount: counts.restored,
    } : run;
  });
}

export async function getRecipeOpsDetail(
  recipeId: string,
): Promise<RecipeOpsDetail | null> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const row = await db.query.householdRecipes
      .findFirst({
        where: (table, { and, eq }) =>
          and(
            eq(table.recipeId, recipeId),
            eq(table.householdId, context.householdId),
          ),
        with: {
          pin: true,
          recipeExtractions: {
            orderBy: (table, { desc: orderDesc }) => [
              orderDesc(table.createdAt),
            ],
            with: {
              attempts: {
                orderBy: (table, { desc: orderDesc }) => [
                  orderDesc(table.qualityScore),
                  orderDesc(table.createdAt),
                ],
              },
              feedback: {
                orderBy: (table, { desc: orderDesc }) => [
                  orderDesc(table.createdAt),
                ],
              },
            },
          },
          recipeSources: {
            orderBy: (table, { desc: orderDesc }) => [
              orderDesc(table.fetchedAt),
            ],
            limit: 1,
          },
          recipeInstructions: {
            with: {
              ingredients: {
                orderBy: (table, { asc }) => [asc(table.position)],
                with: {
                  canonicalIngredient: {
                    with: {
                      parentCanonicalIngredient: true,
                    },
                  },
                  measurements: { orderBy: (table, { asc }) => [asc(table.position)] },
                },
              },
              steps: {
                orderBy: (table, { asc }) => [asc(table.position)],
              },
            },
          },
          feedback: true,
          extractionFeedback: {
            orderBy: (table, { desc: orderDesc }) => [
              orderDesc(table.createdAt),
            ],
          },
        },
      });

    if (!row) {
      return null;
    }

    const latestExtraction = row.recipeExtractions[0];
    const latestSource = row.recipeSources[0];
    const ingredientReviewCount = getIngredientReviewCount(
      row.recipeInstructions?.ingredients,
    );
    const hasRecipeContent =
      Boolean(row.recipeInstructions) &&
      ((row.recipeInstructions?.ingredients.length ?? 0) > 0 ||
        (row.recipeInstructions?.steps.length ?? 0) > 0);
    const status = derivePinStatus({
      removedAt: row.removedAt,
      hasRecipe: Boolean(row.recipeInstructions),
      latestExtractionStatus: latestExtraction?.status,
      latestExtractionLowConfidence: latestExtraction?.lowConfidence,
      ingredientReviewCount,
    });
    const summary = summarizeRecipeOps({
      status,
      hasRecipeContent,
      latestExtractionStatus: latestExtraction?.status ?? null,
      latestFailureReason: latestExtraction?.failureReason ?? null,
      latestLowConfidence: latestExtraction?.lowConfidence ?? false,
      ingredientReviewCount,
      latestWarnings: parseJsonArray(latestExtraction?.warningsJson),
    });

    return {
      recipeId: row.recipeId,
      title:
        row.title ??
        row.pin?.title ??
        row.recipeInstructions?.title ??
        "Untitled recipe",
      boardId: row.pin?.pinterestBoardId ?? null,
      status,
      imageUrl: resolveRecipeImageSources(
        row.imageUrl,
        row.recipeInstructions?.imageUrl,
        row.pin?.mediaJson,
        row.pin?.rawJson,
      ).imageUrl,
      sourceUrl: row.recipeInstructions?.canonicalUrl ?? row.sourceUrl ?? row.pin?.link ?? null,
      latestPagePreviewDataUrl: latestSource?.pagePreviewDataUrl ?? null,
      recipeSummary:
        row.description ??
        row.recipeInstructions?.description ??
        (latestExtraction
          ? `${latestExtraction.status.replaceAll("_", " ")}${latestExtraction.method ? ` via ${latestExtraction.method}` : ""}`
          : null),
      plainLanguageStatus: summary.plainLanguageStatus,
      actionableIssues: summary.actionableIssues,
      recommendedNextStep: summary.recommendedNextStep,
      latestAttentionReason: summary.latestAttentionReason,
      hasRecipeContent,
      ingredientReviewCount,
      latestFetchStatus: latestSource?.fetchStatus ?? null,
      latestFetchAt: latestSource?.fetchedAt ?? null,
      latestExtractionStatus: latestExtraction?.status ?? null,
      latestExtractionMethod: latestExtraction?.method ?? null,
      latestFetchStrategy: latestExtraction?.fetchStrategy ?? null,
      latestContentVariant: latestExtraction?.contentVariant ?? null,
      latestExtractionStrategy: latestExtraction?.extractionStrategy ?? null,
      latestQualityScore: latestExtraction?.qualityScore ?? null,
      latestConfidence: latestExtraction?.confidence ?? null,
      latestLowConfidence: latestExtraction?.lowConfidence ?? false,
      latestFailureReason: latestExtraction?.failureReason ?? null,
      latestQualitySignals: parseJsonRecord(
        latestExtraction?.qualitySignalsJson,
      ),
      latestExtractionWarnings: parseJsonArray(latestExtraction?.warningsJson),
      latestExtractionPayload: parseJsonRecord(latestExtraction?.payloadJson),
      recipeFeedback: row.feedback
        ? {
            feedbackId: row.feedback.feedbackId,
            summary: row.feedback.summary,
            note: row.feedback.note,
            updatedAt: row.feedback.updatedAt,
          }
        : null,
      latestRunFeedback: row.extractionFeedback.map((feedback) => ({
        feedbackId: feedback.feedbackId,
        extractionId: feedback.extractionId,
        category:
          feedback.category as RecipeOpsDetail["latestRunFeedback"][number]["category"],
        note: feedback.note,
        createdAt: feedback.createdAt,
      })),
      ingredients:
        row.recipeInstructions?.ingredients.map((ingredient) => ({
          id: ingredient.ingredientId,
          amount: ingredient.amountText,
          unit: ingredient.unit,
          originalText: ingredient.originalText,
          parsedText: ingredient.ingredientText,
          notes: ingredient.notes,
          canonicalIngredientId: ingredient.canonicalIngredientId,
          canonicalName: ingredient.canonicalIngredient?.displayName ?? null,
          parentCanonicalIngredientId:
            ingredient.canonicalIngredient?.parentCanonicalIngredientId ?? null,
          parentCanonicalName:
            ingredient.canonicalIngredient?.parentCanonicalIngredient
              ?.displayName ?? null,
          ingredientKind:
            ingredient.canonicalIngredient?.ingredientKind === "family" ||
            ingredient.canonicalIngredient?.ingredientKind === "base" ||
            ingredient.canonicalIngredient?.ingredientKind === "leaf"
              ? ingredient.canonicalIngredient.ingredientKind
              : null,
          attributes: parseJsonArray(ingredient.attributesJson),
          matchConfidence: ingredient.matchConfidence,
          matchedBy: ingredient.matchedBy,
          normalizationStatus: toIngredientStatus(
            ingredient.normalizationStatus,
          ),
        })) ?? [],
      steps:
        row.recipeInstructions?.steps.map((step) => ({
          id: step.stepId,
          section: step.section,
          text: step.text,
        })) ?? [],
      latestAttempts:
        latestExtraction?.attempts.map((attempt) => ({
          attemptId: attempt.attemptId,
          createdAt: attempt.createdAt,
          status: attempt.status,
          method: attempt.method,
          fetchStrategy: attempt.fetchStrategy,
          contentVariant: attempt.contentVariant,
          extractionStrategy: attempt.extractionStrategy,
          qualityScore: attempt.qualityScore,
          confidence: attempt.confidence,
          selected: attempt.selected,
          failureReason: attempt.failureReason,
          warnings: parseJsonArray(attempt.warningsJson),
          qualitySignals: parseJsonRecord(attempt.qualitySignalsJson),
          payload: parseJsonRecord(attempt.payloadJson),
        })) ?? [],
      history: row.recipeExtractions.map((extraction) => ({
        extractionId: extraction.extractionId,
        createdAt: extraction.createdAt,
        status: extraction.status,
        method: extraction.method,
        fetchStrategy: extraction.fetchStrategy,
        contentVariant: extraction.contentVariant,
        extractionStrategy: extraction.extractionStrategy,
        qualityScore: extraction.qualityScore,
        confidence: extraction.confidence,
        lowConfidence: extraction.lowConfidence,
        failureReason: extraction.failureReason,
        warnings: parseJsonArray(extraction.warningsJson),
        qualitySignals: parseJsonRecord(extraction.qualitySignalsJson),
        payload: parseJsonRecord(extraction.payloadJson),
        summary: describeExtractionSummary(
          extraction.status,
          extraction.failureReason,
          extraction.lowConfidence,
          extraction.method,
        ),
        feedback: extraction.feedback.map((feedback) => ({
          feedbackId: feedback.feedbackId,
          category:
            feedback.category as RecipeOpsDetail["history"][number]["feedback"][number]["category"],
          note: feedback.note,
          createdAt: feedback.createdAt,
        })),
        attempts: extraction.attempts.map((attempt) => ({
          attemptId: attempt.attemptId,
          createdAt: attempt.createdAt,
          status: attempt.status,
          method: attempt.method,
          fetchStrategy: attempt.fetchStrategy,
          contentVariant: attempt.contentVariant,
          extractionStrategy: attempt.extractionStrategy,
          qualityScore: attempt.qualityScore,
          confidence: attempt.confidence,
          selected: attempt.selected,
          failureReason: attempt.failureReason,
          warnings: parseJsonArray(attempt.warningsJson),
          qualitySignals: parseJsonRecord(attempt.qualitySignalsJson),
          payload: parseJsonRecord(attempt.payloadJson),
        })),
      })),
    };
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeParseJobSummaries(): Promise<RecipeParseJobSummary[]> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const jobs = await db.query.householdRecipeParseJobs.findMany({
      // Keep a short history alongside any in-flight work so people can see
      // the outcome of their recent bulk operations.
      where: (table, { eq }) => eq(table.householdId, context.householdId),
      orderBy: (table, { desc: orderDesc }) => [orderDesc(table.createdAt)],
      limit: 12,
      columns: { recipeIdsJson: false, filtersJson: false, workerToken: false },
    });
    if (jobs.length === 0) return [];
    const [cancelledRows, requesterNames] = await Promise.all([
      db.select({ jobId: householdRecipeParseJobItems.jobId, total: count() })
        .from(householdRecipeParseJobItems)
        .where(and(
          inArray(householdRecipeParseJobItems.jobId, jobs.map((job) => job.jobId)),
          eq(householdRecipeParseJobItems.status, "cancelled"),
        ))
        .groupBy(householdRecipeParseJobItems.jobId),
      getRequesterNames(jobs, context.clerkUserId),
    ]);
    const cancelledByJobId = new Map(cancelledRows.map((row) => [row.jobId, row.total]));

    return jobs.map((job) =>
      toRecipeParseJobSummary(job, cancelledByJobId.get(job.jobId) ?? 0, context.clerkUserId, requesterNames),
    );
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeParseJobDetail(jobId: string): Promise<RecipeParseJobDetail | null> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const job = await db.query.householdRecipeParseJobs.findFirst({
      where: (table, { and, eq }) => and(eq(table.householdId, context.householdId), eq(table.jobId, jobId)),
      columns: { recipeIdsJson: false, filtersJson: false, workerToken: false },
    });
    if (!job) return null;

    const [items, requesterNames] = await Promise.all([
      db.select({
        jobItemId: householdRecipeParseJobItems.jobItemId,
        recipeId: householdRecipeParseJobItems.recipeId,
        title: sql<string>`coalesce(${householdRecipes.title}, ${householdPins.title}, ${householdRecipeInstructions.title}, 'Untitled recipe')`,
        status: sql<RecipeParseJobDetail["items"][number]["status"]>`${householdRecipeParseJobItems.status}`,
        attemptCount: householdRecipeParseJobItems.attemptCount,
        startedAt: householdRecipeParseJobItems.startedAt,
        completedAt: householdRecipeParseJobItems.completedAt,
        lastError: householdRecipeParseJobItems.lastError,
        lastExtractionId: householdRecipeParseJobItems.lastExtractionId,
      })
        .from(householdRecipeParseJobItems)
        .innerJoin(householdRecipes, eq(householdRecipes.recipeId, householdRecipeParseJobItems.recipeId))
        .leftJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
        .leftJoin(householdRecipeInstructions, eq(householdRecipeInstructions.recipeId, householdRecipes.recipeId))
        .where(eq(householdRecipeParseJobItems.jobId, jobId))
        .orderBy(asc(householdRecipeParseJobItems.position)),
      getRequesterNames([job], context.clerkUserId),
    ]);
    const cancelledRecipes = items.filter((item) => item.status === "cancelled").length;

    return {
      ...toRecipeParseJobSummary(job, cancelledRecipes, context.clerkUserId, requesterNames),
      items,
    };
  } finally {
    await sqlite.close();
  }
}

/** Boards saved in this kitchen, without contacting Pinterest or counting pins. */
export async function getStoredBoards(): Promise<Array<Omit<BoardSyncSummary, "pinCount">>> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    return await loadStoredBoards(db, context.householdId);
  } finally {
    await sqlite.close();
  }
}

async function getBoardSummaries(householdId: string): Promise<BoardSyncSummary[]> {
  const { db, sqlite } = await openDatabase();

  try {
    const [boards, pinCounts] = await Promise.all([
      loadStoredBoards(db, householdId),
      db.select({ boardId: householdPins.pinterestBoardId, total: count() })
        .from(householdPins)
        .where(eq(householdPins.householdId, householdId))
        .groupBy(householdPins.pinterestBoardId),
    ]);
    const pinCountByBoardId = new Map(pinCounts.map((row) => [row.boardId, row.total]));
    return boards.map((board) => ({ ...board, pinCount: pinCountByBoardId.get(board.boardId) ?? 0 }));
  } finally {
    await sqlite.close();
  }
}

async function loadStoredBoards(db: DatabaseHandle, householdId: string) {
  const [subscriptions, syncedBoards] = await Promise.all([
    db.query.boardSyncSubscriptions.findMany({
      where: (table, { eq }) => eq(table.householdId, householdId),
      orderBy: (table, { asc }) => [asc(table.boardName)],
      columns: { pinterestBoardId: true, boardName: true, syncEnabled: true },
    }),
    db.select({
      pinterestBoardId: householdBoards.pinterestBoardId,
      name: householdBoards.name,
      lastSyncedAt: householdBoards.lastSyncedAt,
    }).from(householdBoards).where(eq(householdBoards.householdId, householdId)),
  ]);
  const syncedBoardById = new Map(syncedBoards.map((board) => [board.pinterestBoardId, board]));

  return subscriptions.map((subscription) => {
    const syncedBoard = syncedBoardById.get(subscription.pinterestBoardId);
    return {
      boardId: subscription.pinterestBoardId,
      name: syncedBoard?.name ?? subscription.boardName,
      syncEnabled: subscription.syncEnabled,
      lastSyncedAt: syncedBoard?.lastSyncedAt ?? null,
    };
  });
}

/** Contacts Pinterest. Use getStoredBoards when the saved boards are enough. */
export async function getBoardSyncOptions(): Promise<BoardSyncSummary[]> {
  const context = await requireHouseholdContext();
  const storedBoards = await getBoardSummaries(context.householdId);
  const storedById = new Map(
    storedBoards.map((board) => [board.boardId, board]),
  );

  let remoteBoards: Array<{ id: string; name?: string | null }> = [];

  try {
    remoteBoards = await listRemotePinterestBoards(context.householdId);
  } catch {
    remoteBoards = [];
  }

  const mergedBoards = new Map<string, BoardSyncSummary>();

  for (const board of remoteBoards) {
    const stored = storedById.get(board.id);
    mergedBoards.set(board.id, {
      boardId: board.id,
      name: board.name ?? stored?.name ?? null,
      syncEnabled: stored?.syncEnabled ?? false,
      pinCount: stored?.pinCount ?? 0,
      lastSyncedAt: stored?.lastSyncedAt ?? null,
    });
  }

  for (const board of storedBoards) {
    mergedBoards.set(board.boardId, mergedBoards.get(board.boardId) ?? board);
  }

  return [...mergedBoards.values()].sort((left, right) => {
    if (left.syncEnabled !== right.syncEnabled) {
      return Number(right.syncEnabled) - Number(left.syncEnabled);
    }

    const leftLabel = left.name ?? left.boardId;
    const rightLabel = right.name ?? right.boardId;
    return leftLabel.localeCompare(rightLabel);
  });
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const [statuses, pendingIngredients] = await Promise.all([
      getRecipeStatuses(db, context.householdId, activeRecipesOf(context.householdId)),
      db.$count(householdRecipeIngredients, pendingIngredientReviewsOf(context.householdId)),
    ]);
    const totals = new Map<string, number>();
    for (const { status } of statuses.values()) totals.set(status, (totals.get(status) ?? 0) + 1);

    return {
      pendingRecipes: totals.get("not_extracted") ?? 0,
      failedRecipes: totals.get("extraction_failed") ?? 0,
      reviewNeeded: totals.get("needs_review") ?? 0,
      pendingIngredients,
    };
  } finally {
    await sqlite.close();
  }
}

export async function isHouseholdRecipe(recipeId: string): Promise<boolean> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const row = await db.query.householdRecipes.findFirst({
      where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, context.householdId)),
      columns: { recipeId: true },
    });
    return Boolean(row);
  } finally {
    await sqlite.close();
  }
}

export async function getHouseholdMembersView(): Promise<
  HouseholdMemberView[]
> {
  const context = await requireHouseholdContext();
  const members = await listHouseholdMembers(context.householdId);
  const users = await getClerkUsersByIds(members.map((member) => member.clerkUserId));

  return members.map((member) => {
    const user = users.get(member.clerkUserId);
    return {
      clerkUserId: member.clerkUserId,
      name: user?.displayName ?? "Kitchen cook",
      imageUrl: user?.imageUrl ?? null,
      role: member.role as "owner" | "member",
      joinedAt: member.joinedAt,
      isCurrentUser: member.clerkUserId === context.clerkUserId,
    };
  });
}

export async function getHouseholdCookRatingsView(): Promise<
  HouseholdCookRatingView[]
> {
  const context = await requireHouseholdContext();
  const [members, database] = await Promise.all([
    getHouseholdMembersView(),
    openDatabase(),
  ]);

  try {
    const rows = await database.db
      .select({
        clerkUserId: householdRecipeReviews.reviewedByClerkUserId,
        total: sum(householdRecipeReviews.ratingValue).mapWith(Number),
        count: count(),
      })
      .from(householdRecipeReviews)
      .where(and(
        eq(householdRecipeReviews.householdId, context.householdId),
        isNotNull(householdRecipeReviews.reviewedByClerkUserId),
      ))
      .groupBy(householdRecipeReviews.reviewedByClerkUserId);
    const ratingsByCook = new Map(rows.map((row) => [row.clerkUserId, row]));

    return members.map((member) => {
      const ratings = ratingsByCook.get(member.clerkUserId);

      return {
        ...member,
        ratingCount: ratings?.count ?? 0,
        averageRating: ratings ? toAverageRating(ratings.total, ratings.count) : null,
      };
    });
  } finally {
    await database.sqlite.close();
  }
}

export async function getLatestInvite() {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    return await db.query.householdInvites
      .findFirst({
        where: (table, { and, eq, isNull, gt }) =>
          and(
            eq(table.householdId, context.householdId),
            isNull(table.consumedAt),
            gt(table.expiresAt, new Date().toISOString()),
          ),
        orderBy: (table, { desc: orderDesc }) => [orderDesc(table.createdAt)],
      });
  } finally {
    await sqlite.close();
  }
}

export async function getIngredientCatalog(
  page = 1,
  pageSize = 25,
  query = "",
): Promise<IngredientCatalogPageView> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const normalizedPageSize = Number.isInteger(pageSize) ? Math.min(Math.max(pageSize, 1), 100) : 25;
    const normalizedQuery = query.trim().slice(0, 100);
    const searchPattern = `%${normalizedQuery}%`;
    const where = and(
      eq(householdCanonicalIngredients.householdId, context.householdId),
      normalizedQuery
        ? sql`(
            ${householdCanonicalIngredients.displayName} LIKE ${searchPattern} COLLATE NOCASE
            OR EXISTS (
              SELECT 1 FROM ${householdIngredientAliases}
              WHERE ${householdIngredientAliases.canonicalIngredientId} = ${householdCanonicalIngredients.canonicalIngredientId}
                AND ${householdIngredientAliases.householdId} = ${context.householdId}
                AND ${householdIngredientAliases.aliasText} LIKE ${searchPattern} COLLATE NOCASE
            )
            OR EXISTS (
              SELECT 1 FROM ${householdCanonicalIngredients} AS parent_ingredient
              WHERE parent_ingredient.canonical_ingredient_id = ${householdCanonicalIngredients.parentCanonicalIngredientId}
                AND parent_ingredient.display_name LIKE ${searchPattern} COLLATE NOCASE
            )
          )`
        : undefined,
    );
    const totalCount = await db.$count(householdCanonicalIngredients, where);
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / normalizedPageSize);
    const currentPage = totalPages === 0 ? 1 : Math.min(Math.max(Math.trunc(page) || 1, 1), totalPages);
    // The relational API rewrites columns inside a raw EXISTS to the wrong
    // table, so matching IDs come from a plain select.
    const matches = await db
      .select({ id: householdCanonicalIngredients.canonicalIngredientId })
      .from(householdCanonicalIngredients)
      .where(where)
      .orderBy(asc(householdCanonicalIngredients.displayName))
      .limit(normalizedPageSize)
      .offset((currentPage - 1) * normalizedPageSize);
    const ids = matches.map((row) => row.id);
    const rows = ids.length === 0 ? [] : await db.query.householdCanonicalIngredients.findMany({
      where: (table, { inArray }) => inArray(table.canonicalIngredientId, ids),
      orderBy: (table, { asc }) => [asc(table.displayName)],
      with: {
        parentCanonicalIngredient: { columns: { displayName: true } },
        aliases: { columns: { aliasText: true } },
      },
    });
    const usageRows = ids.length === 0
      ? []
      : await db.all<{ canonicalIngredientId: string; count: number }>(sql`
          SELECT ${householdRecipeIngredients.canonicalIngredientId} AS canonicalIngredientId, count(*) AS count
          FROM ${householdRecipeIngredients}
          WHERE ${and(
            eq(householdRecipeIngredients.householdId, context.householdId),
            inArray(householdRecipeIngredients.canonicalIngredientId, ids),
          )}
          GROUP BY ${householdRecipeIngredients.canonicalIngredientId}
        `);
    const usageCountById = new Map(usageRows.map((row) => [row.canonicalIngredientId, Number(row.count)]));
    const items: IngredientCatalogPageView["items"] = rows.map((row) => ({
      canonicalIngredientId: row.canonicalIngredientId, displayName: row.displayName,
      ingredientKind: row.ingredientKind === "family" || row.ingredientKind === "base" ? row.ingredientKind as "family" | "base" : "leaf",
      catalogStatus: row.catalogStatus === "provisional" ? "provisional" : "confirmed",
      parentCanonicalIngredientId: row.parentCanonicalIngredientId,
      parentDisplayName: row.parentCanonicalIngredient?.displayName ?? null,
      aliases: row.aliases.map((alias) => alias.aliasText), usageCount: usageCountById.get(row.canonicalIngredientId) ?? 0,
    }));
    return { items, page: currentPage, pageSize: normalizedPageSize, totalCount, totalPages, query: normalizedQuery };
  } finally { await sqlite.close(); }
}

export async function searchCanonicalIngredients(
  query: string,
  { limit = 12, kind }: { limit?: number; kind?: "family" } = {},
): Promise<CanonicalIngredientOption[]> {
  const context = await requireHouseholdContext();
  const normalizedQuery = query.trim().slice(0, 100);
  if (!normalizedQuery) return [];
  const { db, sqlite } = await openDatabase();
  try {
    const searchPattern = `%${normalizedQuery}%`;
    const matches = await db
      .select({ id: householdCanonicalIngredients.canonicalIngredientId })
      .from(householdCanonicalIngredients)
      .where(and(
        eq(householdCanonicalIngredients.householdId, context.householdId),
        kind ? eq(householdCanonicalIngredients.ingredientKind, kind) : undefined,
        sql`(
          ${householdCanonicalIngredients.displayName} LIKE ${searchPattern} COLLATE NOCASE
          OR EXISTS (
            SELECT 1 FROM ${householdIngredientAliases}
            WHERE ${householdIngredientAliases.canonicalIngredientId} = ${householdCanonicalIngredients.canonicalIngredientId}
              AND ${householdIngredientAliases.householdId} = ${context.householdId}
              AND ${householdIngredientAliases.aliasText} LIKE ${searchPattern} COLLATE NOCASE
          )
        )`,
      ))
      .orderBy(asc(householdCanonicalIngredients.displayName))
      .limit(Math.min(Math.max(Math.trunc(limit) || 12, 1), 20));
    if (matches.length === 0) return [];
    const rows = await db.query.householdCanonicalIngredients.findMany({
      where: (table, { inArray }) => inArray(table.canonicalIngredientId, matches.map((row) => row.id)),
      orderBy: (table, { asc }) => [asc(table.displayName)],
      with: { parentCanonicalIngredient: { columns: { displayName: true } } },
    });
    return rows.map((ingredient) => ({
      canonicalIngredientId: ingredient.canonicalIngredientId,
      displayName: ingredient.displayName,
      ingredientKind: ingredient.ingredientKind === "family" || ingredient.ingredientKind === "base" ? ingredient.ingredientKind : "leaf",
      catalogStatus: ingredient.catalogStatus === "provisional" ? "provisional" : "confirmed",
      parentCanonicalIngredientId: ingredient.parentCanonicalIngredientId,
      parentDisplayName: ingredient.parentCanonicalIngredient?.displayName ?? null,
    }));
  } finally { await sqlite.close(); }
}

export async function getIngredientReviewQueue(
  page = 1,
  pageSize = 20,
  recipeId?: string,
): Promise<IngredientReviewQueuePageView> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const normalizedPageSize = Number.isInteger(pageSize)
      ? Math.min(Math.max(pageSize, 1), 100)
      : 20;
    const reviewWhere = and(
      pendingIngredientReviewsOf(context.householdId),
      recipeId ? eq(householdRecipeIngredients.recipeId, recipeId) : undefined,
    );
    const totalCount = await db.$count(householdRecipeIngredients, reviewWhere);
    const totalPages =
      totalCount === 0 ? 0 : Math.ceil(totalCount / normalizedPageSize);
    const currentPage =
      totalPages === 0
        ? 1
        : Math.min(Math.max(Math.trunc(page) || 1, 1), totalPages);
    const offset = (currentPage - 1) * normalizedPageSize;
    const rows = await db.query.householdRecipeIngredients
      .findMany({
        where: reviewWhere,
        orderBy: (table, { asc }) => [asc(table.recipeId), asc(table.position)],
        limit: normalizedPageSize,
        offset,
        with: {
          canonicalIngredient: {
            with: {
              parentCanonicalIngredient: true,
            },
          },
          measurements: {
            orderBy: (table, { asc }) => [asc(table.position)],
          },
          recipeInstructions: {
            columns: { title: true, canonicalUrl: true },
            with: {
              recipe: {
                columns: { title: true, sourceUrl: true },
                with: {
                  pin: { columns: { title: true, link: true } },
                },
              },
            },
          },
        },
      });

    const phraseKey = sql<string>`coalesce(${householdRecipeIngredients.normalizedIngredientPhrase}, ${householdRecipeIngredients.originalText})`;
    const pagePhrases = [...new Set(rows.map((row) => row.normalizedIngredientPhrase ?? row.originalText))];
    const occurrenceRows = pagePhrases.length === 0
      ? []
      : await db.select({ phrase: phraseKey, total: count() })
        .from(householdRecipeIngredients)
        .where(and(pendingIngredientReviewsOf(context.householdId), inArray(phraseKey, pagePhrases)))
        .groupBy(phraseKey);
    const occurrenceCountByPhrase = new Map(occurrenceRows.map((row) => [row.phrase, row.total]));

    const items = rows.map((ingredient) => {
      const aiSuggestions = parseIngredientReviewSuggestions(
        ingredient.aiSuggestionsJson,
      );
      const preferredSuggestion = aiSuggestions[0];

      return {
        ingredientId: ingredient.ingredientId,
        recipeId: ingredient.recipeId,
        recipeTitle:
          ingredient.recipeInstructions.recipe.title ??
          ingredient.recipeInstructions.recipe.pin?.title ??
          ingredient.recipeInstructions.title ??
          "Untitled recipe",
        originalText: ingredient.originalText,
        measurements: ingredient.measurements.map((measurement) => ({ id: measurement.ingredientMeasurementId, amountText: measurement.amountText, amountValue: measurement.amountValue, amountMaxValue: measurement.amountMaxValue, unit: measurement.unit })),
        amountText: ingredient.amountText,
        unit: ingredient.unit,
        notes: ingredient.notes,
        parsedIngredientText: ingredient.ingredientText,
        normalizedIngredientPhrase: ingredient.normalizedIngredientPhrase,
        suggestedCanonicalIngredientId:
          preferredSuggestion?.canonicalIngredientId ??
          ingredient.canonicalIngredientId,
        suggestedCanonicalName:
          preferredSuggestion?.canonicalName ??
          ingredient.canonicalIngredient?.displayName ??
          null,
        suggestedParentCanonicalIngredientId:
          preferredSuggestion?.parentCanonicalIngredientId ??
          ingredient.canonicalIngredient?.parentCanonicalIngredientId ??
          null,
        suggestedParentCanonicalName:
          preferredSuggestion?.parentCanonicalName ??
          ingredient.canonicalIngredient?.parentCanonicalIngredient
            ?.displayName ??
          null,
        suggestedAction:
          preferredSuggestion?.action ??
          (ingredient.canonicalIngredientId
            ? "match_existing"
            : "keep_unresolved"),
        suggestedIngredientKind:
          preferredSuggestion?.ingredientKind ??
          (ingredient.canonicalIngredient?.ingredientKind === "family" ||
          ingredient.canonicalIngredient?.ingredientKind === "base" ||
          ingredient.canonicalIngredient?.ingredientKind === "leaf"
            ? ingredient.canonicalIngredient.ingredientKind
            : null),
        suggestedAttributes:
          preferredSuggestion?.attributes ??
          parseJsonArray(ingredient.attributesJson),
        matchConfidence: ingredient.matchConfidence,
        matchedBy: ingredient.matchedBy,
        aiSuggestions,
        aiParseOutcome: toIngredientAiParseOutcome(ingredient.aiParseOutcome),
        aiParseReason: ingredient.aiParseReason,
        occurrenceCount:
          occurrenceCountByPhrase.get(
            ingredient.normalizedIngredientPhrase ?? ingredient.originalText,
          ) ?? 1,
        sourceUrl:
          ingredient.recipeInstructions.canonicalUrl ??
          ingredient.recipeInstructions.recipe.sourceUrl ??
          ingredient.recipeInstructions.recipe.pin?.link ??
          null,
      };
    });

    return {
      items,
      page: currentPage,
      pageSize: normalizedPageSize,
      totalCount,
      totalPages,
    };
  } finally {
    await sqlite.close();
  }
}

async function getRandomFeedOrder(db: DatabaseHandle, householdId: string, seed: string): Promise<FeedOrderRow[]> {
  const rows = await db
    .select({ recipeId: householdRecipes.recipeId })
    .from(householdRecipes)
    .where(activeRecipesOf(householdId));

  return rows
    .sort((left, right) => compareRandomFeedOrder(seed, left.recipeId, right.recipeId))
    .map(({ recipeId }) => ({
      recipeId,
      updatedAt: "",
      averageRating: null,
      searchMatchTier: getBestSearchMatchTier([]),
      searchMatches: [],
    }));
}

async function getSortedFeedOrder(
  db: DatabaseHandle,
  { householdId, searchText, tagId, filters, isContinuation }: {
    householdId: string;
    searchText?: string;
    tagId?: string;
    filters: FeedFilters;
    isContinuation: boolean;
  },
): Promise<FeedOrderRow[]> {
  const normalizedQuery = searchText ? normalizeIngredientKey(searchText) : "";
  const where = and(
    activeRecipesOf(householdId),
    tagId
      ? inArray(
          householdRecipes.recipeId,
          db.select({ recipeId: recipeTagMemberships.recipeId })
            .from(recipeTagMemberships)
            .where(and(eq(recipeTagMemberships.householdId, householdId), eq(recipeTagMemberships.tagId, tagId))),
        )
      : undefined,
  );
  const [candidates, ratings, eatenRecipeIds, statuses] = await Promise.all([
    normalizedQuery
      ? searchFeedRecipes(db, householdId, where, normalizedQuery, isContinuation)
      : listFeedRecipes(db, where),
    getRatingAggregates(db, householdId),
    filters.calendar === "all" ? null : getEatenRecipeIds(db, householdId),
    filters.readyOnly ? getRecipeStatuses(db, householdId, where) : null,
  ]);

  return candidates
    .map((candidate) => ({
      ...candidate,
      averageRating: ratings.get(candidate.recipeId)?.averageRating ?? null,
      searchMatchTier: getBestSearchMatchTier(candidate.searchMatches),
    }))
    .filter(({ recipeId, averageRating }) => {
      if (filters.rating === "rated" && averageRating === null) return false;
      if (filters.rating === "unrated" && averageRating !== null) return false;
      if (filters.minRating !== null && (averageRating === null || averageRating < filters.minRating)) return false;
      if (filters.maxRating !== null && (averageRating === null || averageRating > filters.maxRating)) return false;
      if (eatenRecipeIds && eatenRecipeIds.has(recipeId) !== (filters.calendar === "eaten")) return false;
      if (statuses && statuses.get(recipeId)?.status !== "recipe_ready") return false;
      return true;
    })
    .sort(compareFeedRows);
}

/** Pinned recipes sort by their pin's last change. Others keep the date they were added, so edits don't move them. */
const feedUpdatedAt = sql<string>`coalesce(${householdPins.updatedAt}, ${householdRecipes.createdAt})`;

type FeedCandidate = Pick<FeedOrderRow, "recipeId" | "updatedAt" | "searchMatches">;

async function listFeedRecipes(db: DatabaseHandle, where: SQL | undefined): Promise<FeedCandidate[]> {
  const rows = await db
    .select({ recipeId: householdRecipes.recipeId, updatedAt: feedUpdatedAt })
    .from(householdRecipes)
    .leftJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
    .where(where);
  return rows.map((row) => ({ ...row, searchMatches: [] }));
}

type FeedSearchRow = {
  title: string | null;
  description: string | null;
  pinTitle: string | null;
  pinDescription: string | null;
  link: string | null;
  instructionsTitle: string | null;
  instructionsDescription: string | null;
  siteName: string | null;
  canonicalUrl: string | null;
  ingredients: Array<{
    originalText: string;
    ingredientText: string | null;
    canonicalIngredientId: string | null;
    canonicalName: string | null;
    attributesJson: string | null;
  }>;
};

async function searchFeedRecipes(
  db: DatabaseHandle,
  householdId: string,
  where: SQL | undefined,
  normalizedQuery: string,
  isContinuation: boolean,
): Promise<FeedCandidate[]> {
  const [recipes, ingredients, canonicalIngredients] = await Promise.all([
    db.select({
      recipeId: householdRecipes.recipeId,
      updatedAt: feedUpdatedAt,
      title: householdRecipes.title,
      description: householdRecipes.description,
      pinTitle: householdPins.title,
      pinDescription: householdPins.description,
      link: sql<string | null>`coalesce(${householdRecipes.sourceUrl}, ${householdPins.link})`,
      instructionsTitle: householdRecipeInstructions.title,
      instructionsDescription: householdRecipeInstructions.description,
      siteName: householdRecipeInstructions.siteName,
      canonicalUrl: householdRecipeInstructions.canonicalUrl,
    })
      .from(householdRecipes)
      .leftJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
      .leftJoin(householdRecipeInstructions, eq(householdRecipeInstructions.recipeId, householdRecipes.recipeId))
      .where(where),
    db.select({
      recipeId: householdRecipeIngredients.recipeId,
      originalText: householdRecipeIngredients.originalText,
      ingredientText: householdRecipeIngredients.ingredientText,
      canonicalIngredientId: householdRecipeIngredients.canonicalIngredientId,
      attributesJson: householdRecipeIngredients.attributesJson,
    })
      .from(householdRecipeIngredients)
      .where(eq(householdRecipeIngredients.householdId, householdId))
      .orderBy(asc(householdRecipeIngredients.position)),
    db.select({
      id: householdCanonicalIngredients.canonicalIngredientId,
      displayName: householdCanonicalIngredients.displayName,
    })
      .from(householdCanonicalIngredients)
      .where(eq(householdCanonicalIngredients.householdId, householdId)),
  ]);
  const ingredientQuery = ingredients.length === 0
    ? null
    : await getIngredientSearchQuery(db, householdId, normalizedQuery, isContinuation);
  const canonicalNameById = new Map(canonicalIngredients.map((row) => [row.id, row.displayName]));
  const ingredientsByRecipeId = new Map<string, FeedSearchRow["ingredients"]>();
  for (const { recipeId, ...ingredient } of ingredients) {
    const recipeIngredients = ingredientsByRecipeId.get(recipeId) ?? [];
    recipeIngredients.push({
      ...ingredient,
      canonicalName: canonicalNameById.get(ingredient.canonicalIngredientId ?? "") ?? null,
    });
    ingredientsByRecipeId.set(recipeId, recipeIngredients);
  }

  return recipes
    .map((recipe) => ({
      recipeId: recipe.recipeId,
      updatedAt: recipe.updatedAt,
      searchMatches: getFeedSearchMatches(
        { ...recipe, ingredients: ingredientsByRecipeId.get(recipe.recipeId) ?? [] },
        normalizedQuery,
        ingredientQuery,
      ),
    }))
    .filter((recipe) => recipe.searchMatches.length > 0);
}

const INGREDIENT_QUERY_TTL_MS = 60_000;
const MAX_CACHED_INGREDIENT_QUERIES = 200;
const ingredientQueryCache = new Map<string, { expiresAt: number; value: IngredientSearchQuery }>();

/** Resolving a query re-checks the whole default catalog, so later pages of a search reuse the first page's answer. */
async function getIngredientSearchQuery(
  db: DatabaseHandle,
  householdId: string,
  normalizedQuery: string,
  isContinuation: boolean,
) {
  const key = `${householdId}:${normalizedQuery}`;
  const cached = ingredientQueryCache.get(key);
  if (isContinuation && cached && cached.expiresAt > Date.now()) return cached.value;

  const value = await resolveIngredientSearchQuery(db, householdId, normalizedQuery);
  if (ingredientQueryCache.size >= MAX_CACHED_INGREDIENT_QUERIES) ingredientQueryCache.clear();
  ingredientQueryCache.set(key, { expiresAt: Date.now() + INGREDIENT_QUERY_TTL_MS, value });
  return value;
}

async function getEatenRecipeIds(db: DatabaseHandle, householdId: string) {
  const rows = await db
    .selectDistinct({ recipeId: householdRecipeEvents.recipeId })
    .from(householdRecipeEvents)
    .where(eq(householdRecipeEvents.householdId, householdId));
  return new Set(rows.map((row) => row.recipeId));
}

async function loadFeedCards(db: DatabaseHandle, householdId: string, pageRows: FeedOrderRow[]): Promise<FeedPinCard[]> {
  if (pageRows.length === 0) return [];
  const recipeIds = pageRows.map((row) => row.recipeId);
  const where = inArray(householdRecipes.recipeId, recipeIds);
  const [recipes, statuses, ratings] = await Promise.all([
    selectRecipeSummaries(db, where),
    getRecipeStatuses(db, householdId, where, recipeIds),
    getRatingAggregates(db, householdId, recipeIds),
  ]);
  const images = await resolveSummaryImages(db, recipes);
  const recipeById = new Map(recipes.map((recipe) => [recipe.recipeId, recipe]));

  return pageRows.flatMap(({ recipeId, searchMatches }) => {
    const recipe = recipeById.get(recipeId);
    const state = statuses.get(recipeId);
    if (!recipe || !state) return [];
    return [{
      recipeId,
      pinId: recipe.pinterestPinId ?? recipeId,
      title: getSummaryTitle(recipe),
      imageUrl: images.get(recipeId)?.imageUrl ?? null,
      previewImageUrl: images.get(recipeId)?.previewImageUrl ?? null,
      dominantColor: recipe.dominantColor,
      destinationHref: `/recipe/${recipeId}`,
      siteName: recipe.siteName,
      status: state.status,
      hasRecipe: state.hasRecipe,
      ...(ratings.get(recipeId) ?? UNRATED),
      searchMatches,
    }];
  });
}

function compareFeedRows(left: FeedOrderRow, right: FeedOrderRow) {
  if (left.searchMatchTier !== right.searchMatchTier) {
    return left.searchMatchTier - right.searchMatchTier;
  }

  const leftHasAverageRating = left.averageRating !== null;
  const rightHasAverageRating = right.averageRating !== null;
  if (leftHasAverageRating !== rightHasAverageRating) {
    return Number(rightHasAverageRating) - Number(leftHasAverageRating);
  }

  if ((right.averageRating ?? 0) !== (left.averageRating ?? 0)) {
    return (right.averageRating ?? 0) - (left.averageRating ?? 0);
  }

  const updatedAtCompare = right.updatedAt.localeCompare(left.updatedAt);
  if (updatedAtCompare !== 0) {
    return updatedAtCompare;
  }

  return right.recipeId.localeCompare(left.recipeId);
}

function compareRandomFeedOrder(seed: string, leftRecipeId: string, rightRecipeId: string) {
  return getSeededFeedScore(seed, leftRecipeId) - getSeededFeedScore(seed, rightRecipeId)
    || leftRecipeId.localeCompare(rightRecipeId);
}

function getSeededFeedScore(seed: string, recipeId: string) {
  let hash = 2166136261;
  const value = `${seed}:${recipeId}`;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function encodeFeedCursor(row: FeedOrderRow, randomSeed: string | null) {
  return Buffer.from(
    JSON.stringify({
      searchMatchTier: row.searchMatchTier,
      averageRating: row.averageRating,
      updatedAt: row.updatedAt,
      recipeId: row.recipeId,
      randomSeed,
    }),
  ).toString("base64url");
}

function toRecipeParseJobSummary(
  job: {
    jobId: string;
    status: string;
    requestedByClerkUserId: string;
    totalRecipes: number;
    processedRecipes: number;
    succeededRecipes: number;
    reviewNeededRecipes: number;
    failedRecipes: number;
    rerun: boolean;
    createdAt: string;
    startedAt: string | null;
    completedAt: string | null;
    cancelRequestedAt: string | null;
    lastHeartbeatAt: string | null;
    lastError: string | null;
  },
  cancelledRecipes: number,
  currentClerkUserId: string,
  requesterNames: Map<string, string>,
): RecipeParseJobSummary {
  const attemptedRecipes = job.processedRecipes;
  const needsResume = job.status !== "completed"
    && job.status !== "cancelled"
    && (Boolean(job.lastError) || isRecipeParseJobHeartbeatStale({
      status: job.status,
      createdAt: job.createdAt,
      lastHeartbeatAt: job.lastHeartbeatAt,
    }));
  const percentComplete = job.totalRecipes > 0
    ? Math.min(100, Math.round((attemptedRecipes / job.totalRecipes) * 100))
    : 0;

  return {
    jobId: job.jobId,
    status: job.status as RecipeParseJobSummary["status"],
    requestedByLabel: job.requestedByClerkUserId === currentClerkUserId ? "You" : getReviewerName(job.requestedByClerkUserId, requesterNames),
    totalRecipes: job.totalRecipes,
    processedRecipes: job.processedRecipes,
    succeededRecipes: job.succeededRecipes,
    reviewNeededRecipes: job.reviewNeededRecipes,
    failedRecipes: job.failedRecipes,
    cancelledRecipes,
    percentComplete,
    rerun: job.rerun,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    cancelRequestedAt: job.cancelRequestedAt,
    lastHeartbeatAt: job.lastHeartbeatAt,
    lastError: job.lastError,
    currentPhase: describeRecipeParseJobPhase({
      status: job.status,
      cancelRequestedAt: job.cancelRequestedAt,
      processedRecipes: job.processedRecipes,
      totalRecipes: job.totalRecipes,
      cancelledRecipes,
      lastError: job.lastError,
      needsResume,
    }),
    canCancel: job.status === "queued" || job.status === "running" || job.status === "cancelling",
    canResume: needsResume,
  };
}

async function getRequesterNames(jobs: Array<{ requestedByClerkUserId: string }>, currentClerkUserId: string) {
  const otherIds = jobs.map((job) => job.requestedByClerkUserId).filter((id) => id !== currentClerkUserId);
  if (otherIds.length === 0) return new Map<string, string>();
  const users = await getClerkUsersByIds(otherIds);
  return new Map([...users].map(([id, user]) => [id, user.displayName]));
}

function describeRecipeParseJobPhase(input: {
  status: string;
  cancelRequestedAt: string | null;
  processedRecipes: number;
  totalRecipes: number;
  cancelledRecipes: number;
  lastError: string | null;
  needsResume: boolean;
}) {
  if (input.needsResume) {
    return input.lastError
      ? "Needs resume after a background job error"
      : "May be stalled. Resume to continue parsing";
  }

  if (input.status === "queued") {
    return "Queued";
  }

  if (input.status === "running") {
    return `Parsing ${input.processedRecipes} of ${input.totalRecipes}`;
  }

  if (input.status === "cancelling") {
    return "Cancelling immediately";
  }

  if (input.status === "cancelled") {
    return input.cancelledRecipes > 0
      ? `Cancelled after ${input.processedRecipes} recipes`
      : "Cancelled";
  }

  if (input.cancelRequestedAt) {
    return "Cancelled";
  }

  return "Completed";
}

function isRecipeParseJobHeartbeatStale(input: {
  status: string;
  createdAt: string;
  lastHeartbeatAt: string | null;
}) {
  if (input.status !== "queued" && input.status !== "running" && input.status !== "cancelling") {
    return false;
  }

  const timestamp = input.lastHeartbeatAt ?? input.createdAt;
  const heartbeatMs = new Date(timestamp).getTime();

  if (Number.isNaN(heartbeatMs)) {
    return true;
  }

  return Date.now() - heartbeatMs >= 2 * 60 * 1000;
}

function decodeFeedCursor(cursor: string | null | undefined): FeedCursor | null {
  if (!cursor) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as {
      searchMatchTier?: unknown;
      averageRating?: unknown;
      updatedAt?: unknown;
      recipeId?: unknown;
      randomSeed?: unknown;
    };

    if (
      typeof parsed.searchMatchTier !== "number"
      || (parsed.averageRating !== null && typeof parsed.averageRating !== "number")
      || typeof parsed.updatedAt !== "string"
      || typeof parsed.recipeId !== "string"
      || (parsed.randomSeed !== undefined
        && parsed.randomSeed !== null
        && typeof parsed.randomSeed !== "string")
    ) {
      return null;
    }

    return {
      searchMatchTier: parsed.searchMatchTier,
      averageRating: parsed.averageRating,
      updatedAt: parsed.updatedAt,
      recipeId: parsed.recipeId,
      randomSeed: parsed.randomSeed ?? null,
    };
  } catch {
    return null;
  }
}

function isAfterCursor(
  row: FeedOrderRow,
  cursor: FeedCursor,
) {
  if (row.searchMatchTier !== cursor.searchMatchTier) {
    return row.searchMatchTier > cursor.searchMatchTier;
  }

  const rowHasAverageRating = row.averageRating !== null;
  const cursorHasAverageRating = cursor.averageRating !== null;
  if (rowHasAverageRating !== cursorHasAverageRating) {
    return Number(rowHasAverageRating) < Number(cursorHasAverageRating);
  }

  if ((row.averageRating ?? 0) !== (cursor.averageRating ?? 0)) {
    return (row.averageRating ?? 0) < (cursor.averageRating ?? 0);
  }

  if (row.updatedAt !== cursor.updatedAt) {
    return row.updatedAt.localeCompare(cursor.updatedAt) < 0;
  }

  return row.recipeId.localeCompare(cursor.recipeId) < 0;
}

export async function getRecipeTags(): Promise<RecipeTagView[]> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    return (await loadRecipeTags(db, context.householdId)).map((tag) => ({ tagId: tag.tagId, name: tag.name }));
  } finally {
    await sqlite.close();
  }
}

export async function getRecipeTagCollections(): Promise<RecipeTagCollectionView[]> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();

  try {
    const tags = await loadRecipeTags(db, context.householdId);
    const ranked = db
      .select({
        tagId: recipeTagMemberships.tagId,
        recipeId: recipeTagMemberships.recipeId,
        total: sql<number>`count(*) OVER (PARTITION BY ${recipeTagMemberships.tagId})`.as("total"),
        position: sql<number>`row_number() OVER (PARTITION BY ${recipeTagMemberships.tagId} ORDER BY ${householdRecipes.updatedAt} DESC)`.as("position"),
      })
      .from(recipeTagMemberships)
      .innerJoin(householdRecipes, eq(householdRecipes.recipeId, recipeTagMemberships.recipeId))
      .where(and(eq(recipeTagMemberships.householdId, context.householdId), isNull(householdRecipes.removedAt)))
      .as("ranked");
    const previewRows = await db.select().from(ranked)
      .where(lte(ranked.position, TAG_PREVIEW_COUNT))
      .orderBy(asc(ranked.position));
    const recipes = previewRows.length === 0
      ? []
      : await selectRecipeSummaries(db, inArray(householdRecipes.recipeId, [...new Set(previewRows.map((row) => row.recipeId))]));
    const images = await resolveSummaryImages(db, recipes);
    const colorByRecipeId = new Map(recipes.map((recipe) => [recipe.recipeId, recipe.dominantColor]));

    return tags.map((tag) => {
      const previews = previewRows.filter((row) => row.tagId === tag.tagId);
      return {
        tagId: tag.tagId,
        name: tag.name,
        recipeCount: previews[0]?.total ?? 0,
        previewRecipes: previews.map(({ recipeId }) => ({
          recipeId,
          imageUrl: images.get(recipeId)?.imageUrl ?? null,
          previewImageUrl: images.get(recipeId)?.previewImageUrl ?? null,
          dominantColor: colorByRecipeId.get(recipeId) ?? null,
        })),
      };
    });
  } finally {
    await sqlite.close();
  }
}

/** Creates or renames the built-in collection only when the list shows it is needed. */
async function loadRecipeTags(db: DatabaseHandle, householdId: string) {
  const load = async () => await db.query.recipeTags.findMany({
    where: (table, { eq }) => eq(table.householdId, householdId),
    orderBy: (table, { asc }) => [asc(table.name)],
  });
  const tags = await load();
  const names = new Set(tags.map((tag) => tag.normalizedName));
  if (names.has(SAVE_FOR_LATER_TAG_NORMALIZED_NAME) && !names.has(LEGACY_SAVE_FOR_LATER_TAG_NORMALIZED_NAME)) return tags;

  await ensureSavedForLaterTag(db, householdId);
  return await load();
}

export async function getRecipeTag(tagId: string): Promise<RecipeTagView | null> {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const tag = await db.query.recipeTags.findFirst({
      where: (table, { and, eq }) => and(eq(table.tagId, tagId), eq(table.householdId, context.householdId)),
    });
    return tag ? { tagId: tag.tagId, name: tag.name } : null;
  } finally {
    await sqlite.close();
  }
}

function getIngredientReviewCount(
  ingredients: Array<{ normalizationStatus: string }> | null | undefined,
) {
  return (
    ingredients?.filter(
      (ingredient) => ingredient.normalizationStatus === "needs_review",
    ).length ?? 0
  );
}

function describeExtractionSummary(
  status: string,
  failureReason: string | null,
  lowConfidence: boolean,
  method: string | null,
) {
  if (failureReason) {
    return failureReason;
  }

  if (status === "multiple_recipes_needs_review") {
    return "Multiple recipe candidates were detected and need a human decision.";
  }

  if (lowConfidence) {
    return `The parser saved a result${method ? ` using ${method}` : ""}, but it was marked low confidence.`;
  }

  return `${status.replaceAll("_", " ")}${method ? ` via ${method}` : ""}`;
}

function getFeedSearchMatches(
  row: FeedSearchRow,
  normalizedQuery: string,
  ingredientQuery: IngredientSearchQuery,
): FeedSearchMatch[] {
  if (!normalizedQuery) {
    return [];
  }

  const matches: FeedSearchMatch[] = [];
  const matchesPhrase = (values: Array<string | null | undefined>) =>
    values.some((value) => hasNormalizedPhrase(value, normalizedQuery));
  const addMatch = (match: FeedSearchMatch) => {
    if (
      !matches.some(
        (existing) =>
          existing.field === match.field &&
          existing.matchedText === match.matchedText &&
          existing.relatedText === match.relatedText,
      )
    ) {
      matches.push(match);
    }
  };

  if (matchesPhrase([row.title, row.pinTitle, row.instructionsTitle])) {
    addMatch({
      tier: 1,
      field: "title",
      matchedText: null,
      relatedText: null,
    });
  }

  for (const ingredient of row.ingredients) {
    const ingredientLabel =
      ingredient.ingredientText ??
      ingredient.canonicalName ??
      ingredient.originalText;
    const attributeMatch = ingredientQuery?.attributes.every((attribute) =>
      parseJsonArray(ingredient.attributesJson).includes(attribute),
    );
    const hasResolvedCanonicalMatch = Boolean(
      ingredientQuery &&
        ingredient.canonicalIngredientId === ingredientQuery.canonicalIngredientId &&
        attributeMatch,
    );
    const isFamilyDescendant = Boolean(
      ingredientQuery?.ingredientKind === "family" &&
        ingredient.canonicalIngredientId &&
        ingredient.canonicalIngredientId !== ingredientQuery.canonicalIngredientId &&
        ingredientQuery.descendantCanonicalIngredientIds.includes(
          ingredient.canonicalIngredientId,
        ),
    );

    if (isFamilyDescendant) {
      addMatch({
        tier: 3,
        field: "family",
        matchedText: ingredientQuery?.canonicalDisplayName ?? normalizedQuery,
        relatedText: ingredientLabel,
      });
      continue;
    }

    const hasExactIngredientText = matchesPhrase([
      ingredient.originalText,
      ingredient.ingredientText,
      ingredient.canonicalName,
    ]);
    if (
      hasExactIngredientText ||
      (hasResolvedCanonicalMatch && ingredientQuery?.matchedBy !== "alias")
    ) {
      addMatch({
        tier: 1,
        field: "ingredient",
        matchedText: ingredientLabel,
        relatedText: null,
      });
      continue;
    }

    if (hasResolvedCanonicalMatch && ingredientQuery?.matchedBy === "alias") {
      addMatch({
        tier: 2,
        field: "alias",
        matchedText: ingredientQuery.normalizedIngredientPhrase,
        relatedText: ingredientLabel,
      });
    }
  }

  if (matchesPhrase([row.description, row.pinDescription, row.instructionsDescription])) {
    addMatch({ tier: 4, field: "description", matchedText: null, relatedText: null });
  }

  if (matchesPhrase([row.siteName])) {
    addMatch({ tier: 4, field: "site", matchedText: null, relatedText: null });
  }

  if (matchesPhrase([row.link, row.canonicalUrl])) {
    addMatch({ tier: 4, field: "website", matchedText: null, relatedText: null });
  }

  return matches.sort((left, right) => left.tier - right.tier);
}

function getBestSearchMatchTier(matches: FeedSearchMatch[]) {
  return matches[0]?.tier ?? Number.MAX_SAFE_INTEGER;
}

function hasNormalizedPhrase(value: string | null | undefined, normalizedQuery: string) {
  if (!value || !normalizedQuery) {
    return false;
  }

  const normalizedValue = normalizeIngredientKey(value);
  return ` ${normalizedValue} `.includes(` ${normalizedQuery} `);
}

function getRecipeReviewAggregate(
  reviews: Array<{
    ratingValue: number;
  }>,
) {
  if (reviews.length === 0) {
    return {
      averageRating: null,
      reviewCount: 0,
    };
  }

  return {
    averageRating: toAverageRating(reviews.reduce((total, review) => total + review.ratingValue, 0), reviews.length),
    reviewCount: reviews.length,
  };
}

function toAverageRating(total: number, reviewCount: number) {
  return Math.round((total / reviewCount) * 10) / 10;
}

/** Looks up the reviewers themselves, so cooks who have left the kitchen keep their names. */
async function getReviewerNameMap(reviews: Array<{ reviewedByClerkUserId: string | null }>) {
  const users = await getClerkUsersByIds(reviews.flatMap((review) => review.reviewedByClerkUserId ?? []));
  return new Map([...users].map(([id, user]) => [id, user.displayName]));
}

function toRecipeReviewView(
  review: {
    reviewId: string;
    recipeId: string;
    recipeVersionId?: string | null;
    eventId: string | null;
    reviewedByClerkUserId: string | null;
    ratingValue: number;
    eatenOn: string | null;
    note: string | null;
    imageUrl: string | null;
    event?: {
      eventId: string;
      date: string;
    } | null;
  },
  recipe: {
    recipeId: string;
    title: string | null;
    imageUrl: string | null;
    pin: {
      title: string | null;
      mediaJson: string | null;
      rawJson: string;
    } | null;
    recipeInstructions: {
      title: string | null;
      imageUrl: string | null;
    } | null;
  },
  reviewerNames: Map<string, string>,
  context: Awaited<ReturnType<typeof requireHouseholdContext>>,
  recipeVersionNumber = 1,
): RecipeReviewView {
  const recipeTitle =
    recipe.title ??
    recipe.pin?.title ??
    recipe.recipeInstructions?.title ??
    "Untitled recipe";
  const recipeImageSources = resolveRecipeImageSources(
    recipe.imageUrl,
    recipe.recipeInstructions?.imageUrl,
    recipe.pin?.mediaJson,
    recipe.pin?.rawJson,
  );
  const canManage = canManageReview(review.reviewedByClerkUserId, context);

  return {
    reviewId: review.reviewId,
    recipeId: recipe.recipeId,
    recipeVersionNumber,
    eventId: review.eventId,
    recipeTitle,
    recipeImageUrl: recipeImageSources.imageUrl,
    recipePreviewImageUrl: recipeImageSources.previewImageUrl,
    ratingValue: review.ratingValue,
    eatenOn: review.event?.date ?? review.eatenOn,
    imageUrl: review.imageUrl,
    note: review.note,
    reviewerName: getReviewerName(review.reviewedByClerkUserId, reviewerNames),
    reviewerClerkUserId: review.reviewedByClerkUserId,
    canEdit: canManage,
    canDelete: canManage,
  };
}

function parseVersionIngredientLines(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function versionNumberForReview(
  recipeVersionId: string | null,
  versions: RecipeVersionRecord[],
) {
  return versions.find((version) => version.recipeVersionId === recipeVersionId)?.versionNumber ?? 1;
}

function toRecipeVersionViews(records: RecipeVersionRecord[]): RecipeVersionView[] {
  return records.map((version, index) => {
    const ingredients = parseVersionIngredientLines(version.ingredientsJson);
    const prior = index > 0 ? parseVersionIngredientLines(records[index - 1].ingredientsJson) : [];
    return {
      recipeVersionId: version.recipeVersionId,
      versionNumber: version.versionNumber,
      createdAt: version.createdAt,
      note: version.note,
      isPrimary: index === records.length - 1,
      ingredients,
      changes: {
        added: ingredients.filter((ingredient) => !prior.includes(ingredient)),
        removed: prior.filter((ingredient) => !ingredients.includes(ingredient)),
      },
    };
  });
}

function toRecipeHistoryEventView(
  event: {
    eventId: string;
    recipeId: string;
    date: string;
    createdByClerkUserId: string | null;
    recipe: {
      recipeId: string;
      title: string | null;
      imageUrl: string | null;
      description: string | null;
      pin: {
        title: string | null;
        description: string | null;
        mediaJson: string | null;
        rawJson: string;
      } | null;
      recipeInstructions: {
        title: string | null;
        description: string | null;
        siteName: string | null;
        imageUrl: string | null;
      } | null;
    };
    review: {
      reviewId: string;
      recipeId: string;
      recipeVersionId: string | null;
      eventId: string | null;
      reviewedByClerkUserId: string | null;
      ratingValue: number;
      eatenOn: string | null;
      note: string | null;
      imageUrl: string | null;
    } | null;
  },
  reviewerNames: Map<string, string>,
  context: Awaited<ReturnType<typeof requireHouseholdContext>>,
  today: string,
  versionNumbers: Map<string, number>,
): RecipeHistoryEventView {
  const recipeTitle =
    event.recipe.title ??
    event.recipe.pin?.title ??
    event.recipe.recipeInstructions?.title ??
    "Untitled recipe";
  const recipeImageSources = resolveRecipeImageSources(
    event.recipe.imageUrl,
    event.recipe.recipeInstructions?.imageUrl,
    event.recipe.pin?.mediaJson,
    event.recipe.pin?.rawJson,
  );
  const detailText =
    event.recipe.recipeInstructions?.siteName ??
    event.recipe.description ??
    event.recipe.pin?.description ??
    event.recipe.recipeInstructions?.description ??
    null;
  const review = event.review
    ? toRecipeReviewView(
        {
          ...event.review,
          event: {
            eventId: event.eventId,
            date: event.date,
          },
        },
        event.recipe,
        reviewerNames,
        context,
        versionNumbers.get(event.review.recipeVersionId ?? "") ?? 1,
      )
    : null;

  return {
    eventId: event.eventId,
    recipeId: event.recipeId,
    recipeTitle,
    recipeImageUrl: recipeImageSources.imageUrl,
    recipePreviewImageUrl: recipeImageSources.previewImageUrl,
    date: event.date,
    isPlanned: event.date > today,
    detailText,
    review,
    canAddReview: event.date <= today && !review,
    canDelete: canManageRecipeEvent(
      event.createdByClerkUserId,
      event.review,
      context,
    ),
  };
}

function compareReviewsByDate(left: RecipeReviewView, right: RecipeReviewView) {
  const leftDate = left.eatenOn ?? "";
  const rightDate = right.eatenOn ?? "";

  if (leftDate !== rightDate) {
    return rightDate.localeCompare(leftDate);
  }

  return right.reviewId.localeCompare(left.reviewId);
}

function canManageReview(
  reviewedByClerkUserId: string | null,
  context: Awaited<ReturnType<typeof requireHouseholdContext>>,
) {
  if (context.role === "owner") {
    return true;
  }

  return Boolean(
    reviewedByClerkUserId && reviewedByClerkUserId === context.clerkUserId,
  );
}

function canManageRecipeEvent(
  createdByClerkUserId: string | null,
  review: {
    reviewedByClerkUserId: string | null;
  } | null,
  context: Awaited<ReturnType<typeof requireHouseholdContext>>,
) {
  if (context.role === "owner") {
    return true;
  }

  if (!createdByClerkUserId || createdByClerkUserId !== context.clerkUserId) {
    return false;
  }

  if (!review) {
    return true;
  }

  return review.reviewedByClerkUserId === context.clerkUserId;
}

function getReviewerName(
  reviewerClerkUserId: string | null,
  reviewerNames: Map<string, string>,
) {
  if (!reviewerClerkUserId) {
    return "Kitchen cook";
  }

  return reviewerNames.get(reviewerClerkUserId) ?? "Kitchen cook";
}

function toIngredientStatus(
  value: string,
): "auto_matched" | "needs_review" | "confirmed" {
  if (value === "confirmed") {
    return "confirmed";
  }

  if (value === "needs_review") {
    return "needs_review";
  }

  return "auto_matched";
}

function parseIngredientReviewSuggestions(
  value: string | null | undefined,
): IngredientReviewSuggestionView[] {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isIngredientReviewSuggestion);
  } catch {
    return [];
  }
}

function toIngredientAiParseOutcome(
  value: string | null | undefined,
): "parsed" | "not_ingredient" | "unresolved" | null {
  if (value === "parsed" || value === "not_ingredient" || value === "unresolved") {
    return value;
  }

  return null;
}

function isIngredientReviewSuggestion(
  value: unknown,
): value is IngredientReviewSuggestionView {
  if (!value || typeof value !== "object") {
    return false;
  }

  const suggestion = value as Record<string, unknown>;
  const action = suggestion.action;
  const confidence = suggestion.confidence;
  const reason = suggestion.reason;

  return (
    (action === "match_existing" ||
      action === "create_new" ||
      action === "keep_unresolved") &&
    typeof confidence === "number" &&
    typeof reason === "string"
  );
}

const TAG_PREVIEW_COUNT = 5;
const UNRATED = { averageRating: null, reviewCount: 0 };

function activeRecipesOf(householdId: string) {
  return and(eq(householdRecipes.householdId, householdId), isNull(householdRecipes.removedAt));
}

function pendingIngredientReviewsOf(householdId: string) {
  return and(
    eq(householdRecipeIngredients.householdId, householdId),
    eq(householdRecipeIngredients.normalizationStatus, "needs_review"),
    eq(householdRecipeIngredients.reviewDisposition, "pending"),
  );
}

type RecipeSummaryRow = Awaited<ReturnType<typeof selectRecipeSummaries>>[number];

/** The narrow columns shared by every recipe list. Avoids payloads and raw Pinterest JSON. */
async function selectRecipeSummaries(db: DatabaseHandle, where: SQL | undefined) {
  return await db.select({
    recipeId: householdRecipes.recipeId,
    title: householdRecipes.title,
    imageUrl: householdRecipes.imageUrl,
    isFlagged: householdRecipes.isFlagged,
    updatedAt: householdRecipes.updatedAt,
    pinId: householdPins.pinId,
    pinterestPinId: householdPins.pinterestPinId,
    pinterestBoardId: householdPins.pinterestBoardId,
    pinTitle: householdPins.title,
    link: sql<string | null>`coalesce(${householdRecipes.sourceUrl}, ${householdPins.link})`,
    dominantColor: householdPins.dominantColor,
    mediaJson: householdPins.mediaJson,
    instructionsTitle: householdRecipeInstructions.title,
    instructionsImageUrl: householdRecipeInstructions.imageUrl,
    siteName: householdRecipeInstructions.siteName,
    canonicalUrl: householdRecipeInstructions.canonicalUrl,
  })
    .from(householdRecipes)
    .leftJoin(householdPins, eq(householdPins.pinId, householdRecipes.pinId))
    .leftJoin(householdRecipeInstructions, eq(householdRecipeInstructions.recipeId, householdRecipes.recipeId))
    .where(where);
}

function getSummaryTitle(recipe: RecipeSummaryRow) {
  return recipe.title ?? recipe.pinTitle ?? recipe.instructionsTitle ?? "Untitled recipe";
}

/** Reads raw Pinterest JSON only for pins whose media holds no image. */
async function resolveSummaryImages(db: DatabaseHandle, recipes: RecipeSummaryRow[]) {
  const pinIds = recipes
    .filter((recipe) => getPinImageSources(recipe.mediaJson, null).imageUrl === null)
    .flatMap((recipe) => recipe.pinId ?? []);
  const rawRows = pinIds.length === 0
    ? []
    : await db.select({ pinId: householdPins.pinId, rawJson: householdPins.rawJson })
      .from(householdPins)
      .where(inArray(householdPins.pinId, pinIds));
  const rawJsonByPinId = new Map(rawRows.map((row) => [row.pinId, row.rawJson]));

  return new Map(recipes.map((recipe) => [
    recipe.recipeId,
    resolveRecipeImageSources(
      recipe.imageUrl,
      recipe.instructionsImageUrl,
      recipe.mediaJson,
      rawJsonByPinId.get(recipe.pinId ?? ""),
    ),
  ]));
}

async function getRatingAggregates(db: DatabaseHandle, householdId: string, recipeIds?: string[]) {
  const rows = await db
    .select({
      recipeId: householdRecipeReviews.recipeId,
      total: sum(householdRecipeReviews.ratingValue).mapWith(Number),
      reviewCount: count(),
    })
    .from(householdRecipeReviews)
    .where(recipeIds
      ? inArray(householdRecipeReviews.recipeId, recipeIds)
      : eq(householdRecipeReviews.householdId, householdId))
    .groupBy(householdRecipeReviews.recipeId);
  return new Map(rows.map((row) => [
    row.recipeId,
    { averageRating: toAverageRating(row.total, row.reviewCount), reviewCount: row.reviewCount },
  ]));
}

export async function getRecipeStatuses(
  db: DatabaseHandle,
  householdId: string,
  where: SQL | undefined,
  recipeIds?: string[],
) {
  const [rows, reviewRows] = await Promise.all([
    db.select({
      recipeId: householdRecipes.recipeId,
      removedAt: householdRecipes.removedAt,
      instructionsRecipeId: householdRecipeInstructions.recipeId,
      extractionStatus: householdRecipeExtractions.status,
      lowConfidence: householdRecipeExtractions.lowConfidence,
      failureReason: householdRecipeExtractions.failureReason,
      warningsJson: householdRecipeExtractions.warningsJson,
    })
      .from(householdRecipes)
      .leftJoin(householdRecipeInstructions, eq(householdRecipeInstructions.recipeId, householdRecipes.recipeId))
      .leftJoin(householdRecipeExtractions, sql`${householdRecipeExtractions.extractionId} = (
        SELECT latest.extraction_id FROM household_recipe_extractions AS latest
        WHERE latest.recipe_id = ${householdRecipes.recipeId}
        ORDER BY latest.created_at DESC LIMIT 1
      )`)
      .where(where),
    db.select({ recipeId: householdRecipeIngredients.recipeId, total: count() })
      .from(householdRecipeIngredients)
      .where(and(
        eq(householdRecipeIngredients.householdId, householdId),
        eq(householdRecipeIngredients.normalizationStatus, "needs_review"),
        recipeIds ? inArray(householdRecipeIngredients.recipeId, recipeIds) : undefined,
      ))
      .groupBy(householdRecipeIngredients.recipeId),
  ]);
  const reviewCountByRecipeId = new Map(reviewRows.map((row) => [row.recipeId, row.total]));

  return new Map(rows.map(({ recipeId, removedAt, instructionsRecipeId, ...extraction }) => {
    const hasRecipe = instructionsRecipeId !== null;
    const ingredientReviewCount = reviewCountByRecipeId.get(recipeId) ?? 0;
    const status = derivePinStatus({
      removedAt,
      hasRecipe,
      latestExtractionStatus: extraction.extractionStatus,
      latestExtractionLowConfidence: extraction.lowConfidence,
      ingredientReviewCount,
    });
    return [recipeId, { ...extraction, hasRecipe, ingredientReviewCount, status }] as const;
  }));
}

async function getVersionNumbers(db: DatabaseHandle, versionIds: string[]) {
  if (versionIds.length === 0) return new Map<string, number>();
  const rows = await db.query.householdRecipeVersions.findMany({
    where: (table, { inArray }) => inArray(table.recipeVersionId, versionIds),
    columns: { recipeVersionId: true, versionNumber: true },
  });
  return new Map(rows.map((row) => [row.recipeVersionId, row.versionNumber]));
}

type RecipeContent = Omit<PublicRecipeDetailView, "recipeId" | "previewImageUrl">;
type RecipeVersionRecord = {
  recipeVersionId: string | null;
  versionNumber: number;
  ingredientsJson: string;
  snapshotJson: string;
  note: string | null;
  createdAt: string;
};
type RecipeContentRow = {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  sourceUrl: string | null;
  createdAt: string;
  pin: {
    title: string | null;
    description: string | null;
    link: string | null;
    dominantColor: string | null;
    mediaJson: string | null;
    rawJson: string;
  } | null;
  recipeInstructions: {
    title: string | null;
    description: string | null;
    imageUrl: string | null;
    canonicalUrl: string | null;
    yieldText: string | null;
    prepTime: string | null;
    cookTime: string | null;
    totalTime: string | null;
    ingredients: Array<{
      ingredientId: string;
      originalText: string;
      amountText: string | null;
      amountValue: number | null;
      amountMaxValue: number | null;
      unit: string | null;
      ingredientText: string | null;
      notes: string | null;
      canonicalIngredientId: string | null;
      canonicalIngredient: { displayName: string } | null;
      attributesJson: string | null;
      normalizationStatus: string;
      measurements: Array<{
        ingredientMeasurementId: string;
        amountText: string;
        amountValue: number | null;
        amountMaxValue: number | null;
        unit: string;
      }>;
    }>;
    steps: Array<{ stepId: string; section: string | null; text: string }>;
  } | null;
};

function toRecipeContent(row: RecipeContentRow): RecipeContent {
  const instructions = row.recipeInstructions;
  return {
    title: row.title ?? row.pin?.title ?? instructions?.title ?? "Untitled recipe",
    description: row.description ?? row.pin?.description ?? instructions?.description ?? null,
    imageUrl: resolveRecipeImageSources(row.imageUrl, instructions?.imageUrl, row.pin?.mediaJson, row.pin?.rawJson).imageUrl,
    sourceUrl: instructions?.canonicalUrl ?? row.sourceUrl ?? row.pin?.link ?? null,
    dominantColor: row.pin?.dominantColor ?? null,
    yieldText: instructions?.yieldText ?? null,
    prepTime: instructions?.prepTime ?? null,
    cookTime: instructions?.cookTime ?? null,
    totalTime: instructions?.totalTime ?? null,
    ingredients: instructions?.ingredients.map((ingredient) => ({
      id: ingredient.ingredientId,
      originalText: ingredient.originalText,
      displayText: ingredient.originalText,
      measurements: ingredient.measurements.map(({ ingredientMeasurementId, amountText, amountValue, amountMaxValue, unit }) => ({
        id: ingredientMeasurementId, amountText, amountValue, amountMaxValue, unit,
      })),
      amount: ingredient.amountText,
      amountValue: ingredient.amountValue,
      amountMaxValue: ingredient.amountMaxValue,
      unit: ingredient.unit,
      parsedText: ingredient.ingredientText,
      notes: ingredient.notes,
      canonicalIngredientId: ingredient.canonicalIngredientId,
      canonicalName: ingredient.canonicalIngredient?.displayName ?? null,
      attributes: parseJsonArray(ingredient.attributesJson),
      normalizationStatus: toIngredientStatus(ingredient.normalizationStatus),
    })) ?? [],
    steps: instructions?.steps.map((step) => ({ id: step.stepId, section: step.section, text: step.text })) ?? [],
  };
}

function parseRecipeSnapshot(value: string): RecipeContent | null {
  const snapshot = parseJsonRecord(value) as Partial<RecipeContent> | null;
  return snapshot && typeof snapshot.title === "string" && Array.isArray(snapshot.ingredients) && Array.isArray(snapshot.steps)
    ? snapshot as RecipeContent
    : null;
}

function isEmptyRecipeContent(content: Pick<RecipeContent, "ingredients" | "steps">) {
  return content.ingredients.length === 0 && content.steps.length === 0;
}

/**
 * Recipes without saved versions are implicitly version 1. Opening a recipe
 * before it was parsed used to save an empty version 1, so that row also
 * shows the live content, unless a later version means the content was edited since.
 */
function withLiveContent(
  row: RecipeContentRow,
  content: RecipeContent,
  versions: RecipeVersionRecord[],
): RecipeVersionRecord[] {
  const live = {
    ingredientsJson: JSON.stringify(content.ingredients.map((ingredient) => ingredient.originalText)),
    snapshotJson: JSON.stringify(content),
  };
  if (versions.length === 0) {
    return [{ ...live, recipeVersionId: null, versionNumber: 1, note: "Original recipe", createdAt: row.createdAt }];
  }
  const [version] = versions;
  if (versions.length > 1 || version.versionNumber !== 1 || isEmptyRecipeContent(content)) return versions;
  const snapshot = parseRecipeSnapshot(version.snapshotJson);
  return snapshot && isEmptyRecipeContent(snapshot) ? [{ ...version, ...live }] : versions;
}

/**
 * Keyed by ingredient ID, because a re-parse replaces the ingredients a
 * version was saved from. Versions without a snapshot only have a list of lines.
 */
function getVersionIngredientText(version: RecipeVersionRecord, ingredients: RecipeContent["ingredients"]) {
  const snapshot = parseRecipeSnapshot(version.snapshotJson);
  if (snapshot) return new Map(snapshot.ingredients.map((ingredient) => [ingredient.id, ingredient.originalText]));

  const lines = parseJsonArray(version.ingredientsJson);
  return new Map(lines.length === ingredients.length ? ingredients.map((ingredient, index) => [ingredient.id, lines[index]]) : []);
}
