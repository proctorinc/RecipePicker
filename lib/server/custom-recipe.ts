import { put } from "@vercel/blob";
import { createId } from "@paralleldrive/cuid2";
import { and, eq, isNull, lt, ne } from "drizzle-orm";

import { openDatabase } from "@/lib/server/database";
import {
  householdPins,
  householdRecipeIngredients,
  householdRecipeIngredientMeasurements,
  householdRecipeInstructions,
  householdRecipes,
  householdRecipeSteps,
} from "@/lib/server/db";
import { parseIngredientLine } from "@/lib/ingredient-parsing";
import { isAuthenticationError, isAuthorizationError, isUserFacingError, UserFacingError } from "@/lib/server/errors";
import { logError } from "@/lib/server/logger";
import { deleteUploadedImage, getBlobCredentials } from "@/lib/server/media";
import {
  createPinterestPin,
  parsePinterestScopes,
  withPinterestAccessToken,
  type PinterestPin,
} from "@/lib/server/pinterest";
import { deleteDuplicateData, isRecipeTouchedByUsers } from "@/lib/server/pinterest-source-remediation";
import { safeFetch } from "@/lib/server/safe-fetch";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/upload-limits";
import { getPublicRecipeUrl } from "@/lib/public-recipe-url";
import { findRecipesByUrlKey, releaseRemovedRecipeUrls } from "@/lib/server/recipe-urls";
import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
const PUBLISH_CLAIM_TTL_MS = 5 * 60 * 1000;
type DatabaseHandle = Awaited<ReturnType<typeof openDatabase>>;
type Database = DatabaseHandle["db"];
type RecipeImage = { bytes: Buffer; contentType: string };

export type CustomRecipeInput = {
  householdId: string;
  boardId: string | null;
  title: string;
  description: string | null;
  sourceUrl: string | null;
  yieldText: string | null;
  prepTime: string | null;
  cookTime: string | null;
  totalTime: string | null;
  ingredients: string[];
  steps: string[];
  imageFile?: File | null;
  imageUrl?: string | null;
};

export type CreateCustomRecipeResult = {
  recipeId: string;
  published: boolean;
  /** Set when the recipe was saved but could not be published. Retrying the save would duplicate it. */
  publishError: string | null;
};

/**
 * Saves the recipe first and publishes second, so a failure can never leave a
 * live Pin that points at a recipe which does not exist.
 */
export async function createCustomRecipe(input: CustomRecipeInput): Promise<CreateCustomRecipeResult> {
  const handle = await openDatabase();
  const { db, sqlite } = handle;

  try {
    if (input.boardId) await requirePublishableBoard(db, input.householdId, input.boardId);
    const urlKey = normalizeRecipeSourceUrl(input.sourceUrl);
    if (urlKey && (await findRecipesByUrlKey(db, input.householdId, [urlKey])).get(urlKey)?.removedAt === null) {
      throw new UserFacingError("A recipe with that link is already in your library.");
    }

    const image = input.imageFile || input.imageUrl || input.boardId
      ? await loadRecipeImage(input.imageFile, input.imageUrl)
      : null;
    const imageUrl = image ? await uploadRecipeImage(image) : null;
    let recipeId: string;
    try {
      recipeId = await savePersonalRecipe(sqlite, input, imageUrl, urlKey);
    } catch (error) {
      if (imageUrl) await deleteUploadedImage(imageUrl);
      throw error;
    }

    if (!input.boardId || !image) return { recipeId, published: false, publishError: null };

    try {
      await publishRecipe(handle, { householdId: input.householdId, recipeId, boardId: input.boardId, image });
      return { recipeId, published: true, publishError: null };
    } catch (error) {
      if (!isUserFacingError(error)) logError("recipe.publish_after_save_failed", error, { target: { recipeId } });
      return {
        recipeId,
        published: false,
        publishError: isUserFacingError(error) ? error.message : "Pinterest could not publish this recipe.",
      };
    }
  } finally {
    await sqlite.close();
  }
}

async function savePersonalRecipe(
  sqlite: DatabaseHandle["sqlite"],
  input: CustomRecipeInput,
  imageUrl: string | null,
  urlKey: string | null,
) {
  const recipeId = createId();
  const now = new Date().toISOString();
  const rawRecipe = {
    source: input.sourceUrl ? "url_import" : "manual",
    createdInApp: true,
  };

  await sqlite.transaction(async (transaction) => {
    const tx = transaction as unknown as Database;
    if (urlKey) await releaseRemovedRecipeUrls(tx, input.householdId, [urlKey]);
    await tx.insert(householdRecipes).values({
      recipeId,
      householdId: input.householdId,
      addedVia: input.sourceUrl ? "url" : "manual",
      sourceUrl: input.sourceUrl,
      sourceUrlKey: urlKey,
      title: input.title,
      description: input.description,
      imageUrl,
      titleOverridden: true,
      descriptionOverridden: true,
      imageUrlOverridden: imageUrl !== null,
      createdAt: now,
      updatedAt: now,
    }).run();

    await tx.insert(householdRecipeInstructions).values({
      recipeId,
      householdId: input.householdId,
      sourceId: null,
      title: input.title,
      description: input.description,
      author: null,
      canonicalUrl: input.sourceUrl,
      siteName: input.sourceUrl ? new URL(input.sourceUrl).hostname : null,
      imageUrl,
      yieldText: input.yieldText,
      prepTime: input.prepTime,
      cookTime: input.cookTime,
      totalTime: input.totalTime,
      categoriesJson: "[]",
      cuisine: null,
      keywordsJson: "[]",
      nutritionJson: null,
      rawRecipeJson: JSON.stringify(rawRecipe),
      createdAt: now,
      updatedAt: now,
    }).run();

    const ingredients = input.ingredients.map((originalText, position) => ({
      ingredientId: createId(),
      position,
      originalText,
      parsed: parseIngredientLine(originalText),
    }));
    if (ingredients.length > 0) {
      await tx.insert(householdRecipeIngredients).values(ingredients.map(({ ingredientId, position, originalText, parsed }) => ({
        ingredientId,
        householdId: input.householdId,
        recipeId,
        position,
        originalText,
        amountText: null,
        amountValue: null,
        amountMaxValue: null,
        unit: null,
        ingredientText: parsed.ingredientText,
        notes: parsed.notes,
        normalizedIngredientPhrase: null,
        canonicalIngredientId: null,
        attributesJson: "[]",
        matchConfidence: null,
        matchedBy: "manual_entry",
        aiSuggestionsJson: null,
        normalizationStatus: "needs_review",
      }))).run();
    }

    const measurements = ingredients.flatMap(({ ingredientId, parsed }) =>
      parsed.measurements.map((measurement, index) => ({
        householdId: input.householdId,
        recipeId,
        ingredientId,
        position: index + 1,
        ...measurement,
      })));
    if (measurements.length > 0) {
      await tx.insert(householdRecipeIngredientMeasurements).values(measurements).run();
    }

    if (input.steps.length > 0) {
      await tx.insert(householdRecipeSteps).values(input.steps.map((text, position) => ({
        householdId: input.householdId,
        recipeId,
        position,
        section: null,
        rawText: text,
        text,
      }))).run();
    }
  });
  return recipeId;
}

export async function publishPersonalRecipe(args: {
  householdId: string;
  recipeId: string;
  boardId: string;
}) {
  const handle = await openDatabase();
  try {
    await publishRecipe(handle, args);
    return { recipeId: args.recipeId };
  } finally {
    await handle.sqlite.close();
  }
}

async function publishRecipe({ db, sqlite }: DatabaseHandle, args: {
  householdId: string;
  recipeId: string;
  boardId: string;
  image?: RecipeImage;
}) {
  const board = await requirePublishableBoard(db, args.householdId, args.boardId);
  const recipe = await db.query.householdRecipes.findFirst({
    where: (table, { and, eq, isNull }) => and(
      eq(table.householdId, args.householdId),
      eq(table.recipeId, args.recipeId),
      isNull(table.removedAt),
    ),
    with: { recipeInstructions: true },
  });
  if (!recipe?.recipeInstructions) throw new UserFacingError("This recipe is unavailable for publishing.");
  if (recipe.pinId) throw new UserFacingError("This recipe is already published to Pinterest.");
  const imageUrl = recipe.imageUrl ?? recipe.recipeInstructions.imageUrl;
  if (!imageUrl) throw new UserFacingError("Add a photo to this recipe before publishing it to Pinterest.");

  const link = getPublicRecipeUrl(recipe.recipeId);
  // An earlier attempt may have created the Pin without us hearing back. Once a
  // sync has imported it, use that Pin instead of making a second one.
  const importedPinterestPinId = await findImportedPin(db, args.householdId, link);
  if (importedPinterestPinId) {
    await linkPublishedPin(sqlite, { ...args, pinterestPinId: importedPinterestPinId });
    return;
  }

  const image = args.image ?? await loadRecipeImage(null, imageUrl);
  const title = recipe.title || recipe.recipeInstructions.title || "Untitled recipe";
  const description = recipe.description || recipe.recipeInstructions.description;

  const claim = await claimPublishing(db, { ...args, boardKey: board.boardId, title });
  let publishedPin: PinterestPin;
  try {
    // Only a 401 is retried, and Pinterest creates nothing when it answers 401.
    publishedPin = await withPinterestAccessToken(args.householdId, (accessToken) => createPinterestPin({
      boardId: args.boardId,
      title,
      description,
      link,
      imageBase64: image.bytes.toString("base64"),
      contentType: image.contentType,
    }, accessToken));
    if (!publishedPin.id) throw new Error("Pinterest did not return an ID for the new Pin.");
  } catch (error) {
    await db.delete(householdPins).where(claim).run();
    if (isUserFacingError(error) || isAuthenticationError(error) || isAuthorizationError(error)) throw error;
    logError("recipe.pinterest_publish_failed", error, { target: { recipeId: recipe.recipeId } });
    throw new UserFacingError("Pinterest did not confirm the new Pin. Check your board before trying again.", { cause: error });
  }

  await linkPublishedPin(sqlite, {
    ...args,
    pinterestPinId: publishedPin.id,
    values: {
      boardSectionId: publishedPin.board_section_id ?? null,
      description,
      link: publishedPin.link ?? link,
      dominantColor: publishedPin.dominant_color ?? null,
      createdAt: publishedPin.created_at ?? new Date().toISOString(),
      mediaJson: publishedPin.media ? JSON.stringify(publishedPin.media) : null,
      creatorJson: publishedPin.creator ? JSON.stringify(publishedPin.creator) : null,
      boardOwnerJson: publishedPin.board_owner ? JSON.stringify(publishedPin.board_owner) : null,
      rawJson: JSON.stringify(publishedPin),
      updatedAt: new Date().toISOString(),
    },
  });
}

const publishingPinId = (recipeId: string) => `app:${recipeId}`;

/**
 * Reserves the recipe's pin row, so two people can't publish it twice. Returns
 * the condition that matches the reservation. Abandoned ones can be taken over.
 */
async function claimPublishing(db: Database, args: {
  householdId: string;
  recipeId: string;
  boardId: string;
  boardKey: string;
  title: string;
}) {
  const now = new Date().toISOString();
  const pinId = publishingPinId(args.recipeId);
  const pinterestPinId = `publishing:${args.recipeId}`;
  const claim = and(eq(householdPins.pinId, pinId), eq(householdPins.pinterestPinId, pinterestPinId));
  const values = { boardId: args.boardKey, pinterestBoardId: args.boardId, title: args.title, updatedAt: now };

  const inserted = await db.insert(householdPins)
    .values({ ...values, pinId, pinterestPinId, householdId: args.householdId, rawJson: "{}" })
    .onConflictDoNothing()
    .returning();
  if (inserted.length > 0) return claim;

  const expiredBefore = new Date(Date.now() - PUBLISH_CLAIM_TTL_MS).toISOString();
  const takenOver = await db.update(householdPins).set(values)
    .where(and(claim, lt(householdPins.updatedAt, expiredBefore)))
    .returning();
  if (takenOver.length > 0) return claim;
  throw new UserFacingError("This recipe is already being published. Refresh in a moment to see it.");
}

/** An imported, still visible Pin that leads to this recipe's public page. */
async function findImportedPin(db: Database, householdId: string, link: string) {
  const sourceUrlKey = normalizeRecipeSourceUrl(link);
  if (!sourceUrlKey) return null;
  const [row] = await db.select({ pinterestPinId: householdPins.pinterestPinId })
    .from(householdPins)
    .innerJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
    .where(and(
      eq(householdPins.householdId, householdId),
      eq(householdPins.sourceUrlKey, sourceUrlKey),
      isNull(householdRecipes.removedAt),
    ));
  return row?.pinterestPinId ?? null;
}

type PublishedPinLink = {
  householdId: string;
  recipeId: string;
  pinterestPinId: string;
  /** Written to the reserved pin row, unless a sync has imported the Pin already. */
  values?: Partial<typeof householdPins.$inferInsert>;
};

/** The Pin is already live here, so a brief database problem is worth retrying. */
async function linkPublishedPin(sqlite: DatabaseHandle["sqlite"], args: PublishedPinLink) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      if (await sqlite.transaction((tx) => writePublishedPin(tx as unknown as Database, args))) return;
      break;
    } catch (error) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
        continue;
      }
      logError("recipe.published_pin_not_recorded", error, {
        target: { recipeId: args.recipeId, pinterestPinId: args.pinterestPinId },
      });
      throw new UserFacingError("The Pin was created on Pinterest, but we could not link it to this recipe. Do not publish it again.", { cause: error });
    }
  }
  throw new UserFacingError("This recipe is on Pinterest, but a sync added the Pin as a second recipe that has already been used or edited. Both were kept, and this one stays unpublished.");
}

/**
 * A sync can import the new Pin before it is linked here. The recipe it made is
 * dropped if nobody has used it; otherwise both stay and this returns false.
 */
async function writePublishedPin(tx: Database, args: PublishedPinLink) {
  const reservedPinId = publishingPinId(args.recipeId);
  const [imported] = await tx.select({ pinId: householdPins.pinId, recipeId: householdRecipes.recipeId })
    .from(householdPins)
    .leftJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
    .where(and(
      eq(householdPins.householdId, args.householdId),
      eq(householdPins.pinterestPinId, args.pinterestPinId),
      ne(householdPins.pinId, reservedPinId),
    ));
  if (imported) {
    await tx.delete(householdPins).where(eq(householdPins.pinId, reservedPinId)).run();
    if (imported.recipeId) {
      if (await isRecipeTouchedByUsers(tx, imported.recipeId)) return false;
      await deleteDuplicateData(tx, [imported.recipeId], []);
    }
  } else {
    await tx.update(householdPins).set({ ...args.values, pinterestPinId: args.pinterestPinId })
      .where(eq(householdPins.pinId, reservedPinId)).run();
  }
  await tx.update(householdRecipes).set({ pinId: imported?.pinId ?? reservedPinId })
    .where(eq(householdRecipes.recipeId, args.recipeId)).run();
  return true;
}

async function requirePublishableBoard(db: Database, householdId: string, pinterestBoardId: string) {
  const [subscription, board, connection] = await Promise.all([
    db.query.boardSyncSubscriptions.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.householdId, householdId),
        eq(table.pinterestBoardId, pinterestBoardId),
        eq(table.syncEnabled, true),
      ),
    }),
    db.query.householdBoards.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.householdId, householdId),
        eq(table.pinterestBoardId, pinterestBoardId),
      ),
    }),
    db.query.pinterestAccounts.findFirst({
      where: (table, { and, eq }) => and(
        eq(table.householdId, householdId),
        eq(table.provider, "pinterest"),
        eq(table.connectionStatus, "active"),
      ),
      columns: { scope: true },
    }),
  ]);
  if (!subscription || !board) {
    throw new UserFacingError("Choose a Pinterest board that is enabled for sync.");
  }
  const scopes = parsePinterestScopes(connection?.scope);
  if (!scopes.has("pins:write") || !scopes.has("boards:read")) {
    throw new UserFacingError("Pinterest must be reconnected with publishing permission.");
  }
  return board;
}

async function loadRecipeImage(file?: File | null, remoteUrl?: string | null): Promise<RecipeImage> {
  if (file && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES || !ALLOWED_UPLOAD_IMAGE_TYPES.includes(file.type)) {
      throw new UserFacingError(`Use a JPG, PNG, or WebP image no larger than ${MAX_UPLOAD_LABEL}.`);
    }
    return { bytes: Buffer.from(await file.arrayBuffer()), contentType: file.type };
  }
  if (!remoteUrl) throw new UserFacingError("Add a recipe image before publishing.");

  const response = await safeFetch(remoteUrl, {
    maxBytes: MAX_REMOTE_IMAGE_BYTES,
    timeoutMs: 15_000,
    headers: { accept: "image/webp,image/png,image/jpeg" },
  });
  if (!response.ok || !ALLOWED_UPLOAD_IMAGE_TYPES.includes(response.contentType)) {
    throw new UserFacingError("The recipe image could not be downloaded as a JPG, PNG, or WebP file. Upload an image instead.");
  }
  return { bytes: response.body, contentType: response.contentType };
}

async function uploadRecipeImage(image: RecipeImage) {
  const blob = await put(`recipes/${createId()}.${extensionFor(image.contentType)}`, image.bytes, {
    access: "public",
    contentType: image.contentType,
    addRandomSuffix: false,
    ...getBlobCredentials(),
  });
  return blob.url;
}

function extensionFor(contentType: string) {
  return contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
}
