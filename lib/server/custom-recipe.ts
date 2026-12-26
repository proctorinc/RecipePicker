import { put } from "@vercel/blob";
import { createId } from "@paralleldrive/cuid2";
import { and, eq, isNull, ne } from "drizzle-orm";

import { openDatabase } from "@/lib/server/database";
import {
  householdBoards,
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
import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;
const PUBLISH_CLAIM_TTL_MS = 5 * 60 * 1000;
const PUBLISHING_PREFIX = "personal:publishing:";

type Database = Awaited<ReturnType<typeof openDatabase>>["db"];
type Sqlite = Awaited<ReturnType<typeof openDatabase>>["sqlite"];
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
  const { db, sqlite } = await openDatabase();

  try {
    if (input.boardId) await requirePublishableBoard(db, input.householdId, input.boardId);

    const image = await loadRecipeImage(input.imageFile, input.imageUrl);
    const imageUrl = await uploadRecipeImage(image);
    let recipeId: string;
    try {
      recipeId = await savePersonalRecipe(sqlite, input, imageUrl);
    } catch (error) {
      await deleteUploadedImage(imageUrl);
      throw error;
    }

    if (!input.boardId) return { recipeId, published: false, publishError: null };

    try {
      await publishRecipe(db, sqlite, { householdId: input.householdId, recipeId, boardId: input.boardId, image });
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
  sqlite: Sqlite,
  input: CustomRecipeInput,
  imageUrl: string,
) {
  const recipeId = createId();
  const now = new Date().toISOString();
  const personalBoardId = `personal:${input.householdId}`;
  const pinId = `personal:${input.householdId}:${recipeId}`;
  const rawRecipe = {
    source: input.sourceUrl ? "url_import" : "manual",
    createdInApp: true,
  };

  await sqlite.transaction(async (transaction) => {
    const tx = transaction as unknown as Database;
    await tx.insert(householdBoards).values({
      boardId: personalBoardId,
      householdId: input.householdId,
      pinterestBoardId: personalBoardId,
      name: "Personal recipes",
      description: null,
      privacy: null,
      ownerJson: null,
      rawJson: JSON.stringify({ id: personalBoardId, source: "personal_recipes" }),
      syncEnabled: false,
      lastSyncedAt: now,
    }).onConflictDoNothing().run();

    await tx.insert(householdPins).values({
      pinId,
      householdId: input.householdId,
      pinterestPinId: `personal:${recipeId}`,
      boardId: personalBoardId,
      pinterestBoardId: personalBoardId,
      boardSectionId: null,
      title: input.title,
      description: input.description,
      link: input.sourceUrl,
      altText: input.title,
      dominantColor: null,
      note: null,
      createdAt: now,
      parentPinId: null,
      mediaJson: null,
      mediaSourceJson: null,
      creatorJson: null,
      boardOwnerJson: null,
      rawJson: JSON.stringify({ id: `personal:${recipeId}`, createdInApp: true }),
      updatedAt: now,
    }).run();

    await tx.insert(householdRecipes).values({
      recipeId,
      householdId: input.householdId,
      pinId,
      title: input.title,
      description: input.description,
      imageUrl,
      titleOverridden: true,
      descriptionOverridden: true,
      imageUrlOverridden: true,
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
  const { db, sqlite } = await openDatabase();
  try {
    await publishRecipe(db, sqlite, args);
    return { recipeId: args.recipeId };
  } finally {
    await sqlite.close();
  }
}

async function publishRecipe(db: Database, sqlite: Sqlite, args: {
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
    with: { pin: true, recipeInstructions: true },
  });
  if (!recipe?.pin || !recipe.recipeInstructions || !recipe.imageUrl) {
    throw new UserFacingError("This recipe is unavailable for publishing.");
  }
  if (!recipe.pin.pinterestPinId.startsWith("personal:")) {
    throw new UserFacingError("This recipe is already published to Pinterest.");
  }
  if (isActivePublishClaim(recipe.pin.pinterestPinId)) {
    throw new UserFacingError("This recipe is already being published. Refresh in a moment to see it.");
  }

  const link = getPublicRecipeUrl(recipe.recipeId);
  const owner = { householdId: args.householdId, recipeId: recipe.recipeId, pinId: recipe.pinId };

  // An earlier attempt may have created the Pin without us hearing back or
  // linking it. Once a sync has imported it, use that Pin instead of a second one.
  const importedPin = await findImportedPin(db, args.householdId, link);
  if (importedPin) {
    await recordPublishedPin(sqlite, owner, { ...importedPin, updatedAt: new Date().toISOString() });
    return;
  }

  const image = args.image ?? await loadRecipeImage(null, recipe.imageUrl);

  const claim = `${PUBLISHING_PREFIX}${Date.now()}:${recipe.recipeId}`;
  const claimed = await db.update(householdPins)
    .set({ pinterestPinId: claim })
    .where(and(eq(householdPins.pinId, recipe.pinId), eq(householdPins.pinterestPinId, recipe.pin.pinterestPinId)))
    .returning();
  if (claimed.length === 0) {
    throw new UserFacingError("This recipe is already being published. Refresh in a moment to see it.");
  }

  let publishedPin: PinterestPin;
  try {
    // Only a 401 is retried, and Pinterest creates nothing when it answers 401.
    publishedPin = await withPinterestAccessToken(args.householdId, (accessToken) => createPinterestPin({
      boardId: args.boardId,
      title: recipe.title || recipe.recipeInstructions.title || "Untitled recipe",
      description: recipe.description || recipe.recipeInstructions.description,
      link,
      imageBase64: image.bytes.toString("base64"),
      contentType: image.contentType,
    }, accessToken));
    if (!publishedPin.id) throw new Error("Pinterest did not return an ID for the new Pin.");
  } catch (error) {
    await db.update(householdPins)
      .set({ pinterestPinId: `personal:${recipe.recipeId}` })
      .where(and(eq(householdPins.pinId, recipe.pinId), eq(householdPins.pinterestPinId, claim)))
      .run();
    if (isUserFacingError(error) || isAuthenticationError(error) || isAuthorizationError(error)) throw error;
    logError("recipe.pinterest_publish_failed", error, { target: { recipeId: recipe.recipeId } });
    throw new UserFacingError("Pinterest did not confirm the new Pin. Check your board before trying again.", { cause: error });
  }

  await recordPublishedPin(sqlite, owner, {
    pinterestPinId: publishedPin.id,
    boardId: board.boardId,
    pinterestBoardId: args.boardId,
    boardSectionId: publishedPin.board_section_id ?? null,
    link: publishedPin.link ?? link,
    dominantColor: publishedPin.dominant_color ?? recipe.pin.dominantColor,
    createdAt: publishedPin.created_at ?? recipe.pin.createdAt,
    mediaJson: publishedPin.media ? JSON.stringify(publishedPin.media) : null,
    creatorJson: publishedPin.creator ? JSON.stringify(publishedPin.creator) : null,
    boardOwnerJson: publishedPin.board_owner ? JSON.stringify(publishedPin.board_owner) : null,
    rawJson: JSON.stringify(publishedPin),
    updatedAt: new Date().toISOString(),
  });
}

/** An imported, still visible Pin that leads to this recipe's public page. */
async function findImportedPin(db: Database, householdId: string, link: string) {
  const sourceUrlKey = normalizeRecipeSourceUrl(link);
  if (!sourceUrlKey) return null;
  const [row] = await db.select({
    pinterestPinId: householdPins.pinterestPinId,
    boardId: householdPins.boardId,
    pinterestBoardId: householdPins.pinterestBoardId,
    boardSectionId: householdPins.boardSectionId,
    link: householdPins.link,
    dominantColor: householdPins.dominantColor,
    createdAt: householdPins.createdAt,
    mediaJson: householdPins.mediaJson,
    creatorJson: householdPins.creatorJson,
    boardOwnerJson: householdPins.boardOwnerJson,
    rawJson: householdPins.rawJson,
  })
    .from(householdPins)
    .innerJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
    .where(and(
      eq(householdPins.householdId, householdId),
      eq(householdPins.sourceUrlKey, sourceUrlKey),
      isNull(householdRecipes.removedAt),
    ));
  return row && !row.pinterestPinId.startsWith("personal:") ? row : null;
}

type PublishedPinOwner = { householdId: string; recipeId: string; pinId: string };
type PublishedPinValues = Partial<typeof householdPins.$inferInsert> & { pinterestPinId: string };

/** The Pin is already live here, so a brief database problem is worth retrying. */
async function recordPublishedPin(sqlite: Sqlite, owner: PublishedPinOwner, values: PublishedPinValues) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const linked = await sqlite.transaction((tx) => linkPublishedPin(tx as unknown as Database, owner, values));
      if (linked) return;
      break;
    } catch (error) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
        continue;
      }
      logError("recipe.published_pin_not_recorded", error, {
        target: { recipeId: owner.recipeId, pinterestPinId: values.pinterestPinId },
      });
      throw new UserFacingError("The Pin was created on Pinterest, but we could not link it to this recipe. Do not publish it again.", { cause: error });
    }
  }
  throw new UserFacingError("This recipe is on Pinterest, but a sync added the Pin as a second recipe that has already been used or edited. Both were kept, and this one stays unpublished.");
}

/**
 * A sync can import the new Pin before it is linked here. That copy is dropped
 * if nobody has used it; otherwise both recipes stay and this returns false.
 */
async function linkPublishedPin(tx: Database, owner: PublishedPinOwner, values: PublishedPinValues) {
  const [imported] = await tx.select({ pinId: householdPins.pinId, recipeId: householdRecipes.recipeId })
    .from(householdPins)
    .leftJoin(householdRecipes, eq(householdRecipes.pinId, householdPins.pinId))
    .where(and(
      eq(householdPins.householdId, owner.householdId),
      eq(householdPins.pinterestPinId, values.pinterestPinId),
      ne(householdPins.pinId, owner.pinId),
    ));
  if (imported) {
    if (imported.recipeId && await isRecipeTouchedByUsers(tx, imported.recipeId)) {
      await tx.update(householdPins).set({ pinterestPinId: `personal:${owner.recipeId}` })
        .where(eq(householdPins.pinId, owner.pinId)).run();
      return false;
    }
    await deleteDuplicateData(tx, imported.recipeId ? [imported.recipeId] : [], [imported.pinId]);
  }
  await tx.update(householdPins).set(values).where(eq(householdPins.pinId, owner.pinId)).run();
  return true;
}

function isActivePublishClaim(pinterestPinId: string) {
  if (!pinterestPinId.startsWith(PUBLISHING_PREFIX)) return false;
  const claimedAt = Number.parseInt(pinterestPinId.slice(PUBLISHING_PREFIX.length), 10);
  return Date.now() - claimedAt < PUBLISH_CLAIM_TTL_MS;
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
