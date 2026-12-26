"use server";

import crypto from "node:crypto";

import { auth } from "@clerk/nextjs/server";
import { put } from "@vercel/blob";
import { cookies } from "next/headers";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  ADMIN_ROLE_OVERRIDE_COOKIE,
  canConfigureAi,
  getCurrentUserAccess,
  normalizeRoleOverride,
  normalizeSubscriptionTier,
  requireAdminAccess,
  requireOwnerOrAdminSettingsAccess,
  upsertUserSubscriptionTier,
} from "@/lib/server/access";
import {
  joinHouseholdWithInvite,
  leaveHousehold,
  removeHouseholdMember,
  requireHouseholdContext,
  requireHouseholdRole,
  transferHouseholdOwnership,
} from "@/lib/server/auth";
import { openDatabase } from "@/lib/server/database";
import {
  householdInvites,
  households,
  householdRecipeExtractionFeedback,
  householdRecipeEvents,
  householdRecipeFeedback,
  householdRecipeIngredients,
  householdRecipeIngredientAlternatives,
  householdRecipeIngredientMeasurements,
  householdAlwaysHaveIngredients,
  householdCanonicalIngredients,
  householdIngredientAliases,
  householdIngredientPhraseMappings,
  householdRecipeReviews,
  householdRecipeSteps,
  householdRecipeVersions,
  householdRecipes,
  householdShoppingCarts,
  householdShoppingCartItemStates,
  recipeTagMemberships,
  recipeTags,
} from "@/lib/server/db";
import {
  createCanonicalIngredient,
  normalizeIngredientKey,
  upsertReviewedIngredientMapping,
} from "@/lib/server/ingredient-normalization";
import {
  disconnectHouseholdAiConnection,
  getAiModelCatalog,
  getStoredHouseholdAiConfig,
  getStoredHouseholdAiKey,
  testHouseholdAiConnection,
  type AiProvider,
  upsertHouseholdAiConnection,
} from "@/lib/server/ai-provider";
import { getIngredientAiParses } from "@/lib/server/ingredient-ai";
import { UserFacingError } from "@/lib/server/errors";
import { logAudit, logError, withActionLogging } from "@/lib/server/logger";
import { resolveRecipeImageSources } from "@/lib/recipe-image-sources";
import {
  SAVE_FOR_LATER_TAG_NORMALIZED_NAME,
} from "@/lib/recipe-tags";
import { createSavedForLaterTag } from "@/lib/server/save-for-later";
import { formatIngredientMeasurements, parseAmountText } from "@/lib/ingredient-parsing";
import {
  disconnectPinterestConnection,
  setPinterestConnectionAutoSyncEnabled,
} from "@/lib/server/pinterest";
import {
  cancelRecipeParseJob,
  createRecipeParseJob,
  markRecipeParseJobQueueingFailure,
  resumeRecipeParseJob,
} from "@/lib/server/recipe-parse-jobs";
import { sendRecipeParseJobRequestedEvent } from "@/src/inngest/events";
import { getRecipeHouseholdPinId } from "@/lib/server/queries";
import { extractRecipes } from "@/lib/server/extract";
import { derivePinStatus } from "@/lib/server/status";
import { createCustomRecipe, publishPersonalRecipe } from "@/lib/server/custom-recipe";
import { deleteUploadedImage, getBlobCredentials } from "@/lib/server/media";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/upload-limits";
import { revalidateAll, toErrorState, toOptionalString } from "@/lib/actions/helpers";
import { expandDayRange, getTodayDayString, isValidDayString } from "@/lib/utils";
import type { ActionState } from "@/lib/actions/types";
import type { RecipeExtractionFeedbackCategory } from "@/types/view-models";

type OpenDatabase = Awaited<ReturnType<typeof openDatabase>>;
type DatabaseExecutor = OpenDatabase["db"] | Parameters<Parameters<OpenDatabase["sqlite"]["transaction"]>[0]>[0];

function recipePaths(recipeId: string) {
  return ["/", `/recipe/${recipeId}`, `/settings/recipes/${recipeId}`];
}

function parseRecipeTags(value: FormDataEntryValue | null) {
  if (value === null) return [];
  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed) || parsed.length > 30) return null;
    const seen = new Set<string>();
    const tags: Array<{ name: string; normalizedName: string }> = [];
    for (const value of parsed) {
      if (typeof value !== "string") return null;
      const name = value.trim().replace(/\s+/g, " ");
      const normalizedName = name.toLocaleLowerCase();
      if (!name || name.length > 50 || seen.has(normalizedName)) continue;
      seen.add(normalizedName);
      tags.push({ name, normalizedName });
    }
    return tags;
  } catch {
    return null;
  }
}

function getSubmittedTagCount(value: FormDataEntryValue | null) {
  try {
    const parsed = JSON.parse(String(value ?? ""));
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

async function replaceRecipeTags(
  transaction: Awaited<ReturnType<typeof openDatabase>>["sqlite"],
  input: {
    householdId: string;
    recipeId: string;
    tags: Array<{ name: string; normalizedName: string }>;
    now: string;
  },
) {
  await transaction.transaction(async (tx) => {
    const names = input.tags.map((tag) => tag.normalizedName);
    const owned = { householdId: input.householdId, createdAt: input.now, updatedAt: input.now };
    if (names.length > 0) {
      await tx.insert(recipeTags)
        .values(input.tags.map((tag) => ({ ...owned, name: tag.name, normalizedName: tag.normalizedName })))
        .onConflictDoNothing()
        .run();
    }
    const storedTags = names.length > 0
      ? await tx.query.recipeTags.findMany({
        where: (table, { and, eq, inArray }) => and(eq(table.householdId, input.householdId), inArray(table.normalizedName, names)),
        columns: { tagId: true },
      })
      : [];
    await tx.delete(recipeTagMemberships)
      .where(and(eq(recipeTagMemberships.recipeId, input.recipeId), eq(recipeTagMemberships.householdId, input.householdId)))
      .run();
    if (storedTags.length > 0) {
      await tx.insert(recipeTagMemberships)
        .values(storedTags.map(({ tagId }) => ({ ...owned, recipeId: input.recipeId, tagId })))
        .run();
    }
    await tx.run(sql`DELETE FROM recipe_tags WHERE household_id = ${input.householdId} AND normalized_name != ${SAVE_FOR_LATER_TAG_NORMALIZED_NAME} AND NOT EXISTS (SELECT 1 FROM recipe_tag_memberships WHERE recipe_tag_memberships.tag_id = recipe_tags.tag_id)`);
  });
}

export const saveRecipeTagsAction = withActionLogging(
  "action.save_recipe_tags",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    const tags = parseRecipeTags(formData.get("tagsJson"));
    let householdId: string | null = null;
    if (!recipeId) return { status: "error", message: "Recipe ID is required." };
    if (!tags) return { status: "error", message: "One or more tags are invalid." };

    try {
      const context = await requireHouseholdContext();
      householdId = context.householdId;
      const { db, sqlite } = await openDatabase();
      try {
        const recipe = await db.query.householdRecipes.findFirst({
          where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, context.householdId)),
          columns: { recipeId: true },
        });
        if (!recipe) return { status: "error", message: "Recipe was not found." };
        await replaceRecipeTags(sqlite, { householdId: context.householdId, recipeId, tags, now: new Date().toISOString() });
        logAudit("recipe.tags_updated", {
          target: { householdId: context.householdId, recipeId },
          result: { tagCount: tags.length },
        });
      } finally {
        await sqlite.close();
      }
      revalidateAll([...recipePaths(recipeId), "/tags"]);
      return { status: "success", message: "Recipe tags saved." };
    } catch (error) {
      logError("recipe.tags_update_failed", error, {
        target: { householdId, recipeId },
      });
      return { status: "error", message: "Unable to save recipe tags." };
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: { recipeId: String(formData.get("recipeId") ?? "").trim() || null },
      result: { submittedTagCount: getSubmittedTagCount(formData.get("tagsJson")) },
    }),
    getResultData: (_result, _state, formData) => ({
      target: { recipeId: String(formData.get("recipeId") ?? "").trim() || null },
      result: { submittedTagCount: getSubmittedTagCount(formData.get("tagsJson")) },
    }),
    getFailureLevel: (result) => result.message?.startsWith("Unable") ? "error" : "warn",
  },
);

export const toggleSaveForLaterAction = withActionLogging(
  "action.toggle_save_for_later",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    if (!recipeId) return { status: "error", message: "Recipe ID is required." };

    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      try {
        const recipe = await db.query.householdRecipes.findFirst({
          where: (table, { and, eq }) => and(
            eq(table.recipeId, recipeId),
            eq(table.householdId, context.householdId),
          ),
          columns: { recipeId: true },
        });
        if (!recipe) return { status: "error", message: "Recipe not found." };

        const now = new Date().toISOString();
        const findTag = () => db.query.recipeTags.findFirst({
          where: (table, { and, eq }) => and(
            eq(table.householdId, context.householdId),
            eq(table.normalizedName, SAVE_FOR_LATER_TAG_NORMALIZED_NAME),
          ),
          columns: { tagId: true },
        });
        let tag = await findTag();
        if (!tag) {
          await createSavedForLaterTag(db, context.householdId);
          tag = await findTag();
        }
        if (!tag) throw new Error("Saved for later collection is unavailable.");
        const membership = await db.query.recipeTagMemberships.findFirst({
          where: (table, { and, eq }) => and(
            eq(table.householdId, context.householdId),
            eq(table.recipeId, recipeId),
            eq(table.tagId, tag.tagId),
          ),
          columns: { membershipId: true },
        });
        const saved = !membership;
        if (membership) {
          await db.delete(recipeTagMemberships)
            .where(eq(recipeTagMemberships.membershipId, membership.membershipId))
            .run();
        } else {
          await db.insert(recipeTagMemberships)
            .values({ householdId: context.householdId, recipeId, tagId: tag.tagId, createdAt: now, updatedAt: now })
            .onConflictDoNothing()
            .run();
        }
        revalidateAll([...recipePaths(recipeId), "/tags"]);
        return { status: "success", message: saved ? "Saved for later." : "Removed from Saved for later." };
      } finally {
        await sqlite.close();
      }
    } catch (error) {
      return toErrorState(error, "Unable to update Saved for later.");
    }
  },
);

export const createCustomRecipeAction = withActionLogging(
  "action.create_custom_recipe",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const title = String(formData.get("title") ?? "").trim();
    const boardId = String(formData.get("boardId") ?? "").trim();
    const sourceUrl = toOptionalString(formData.get("sourceUrl"));
    const ingredients = parseCustomRecipeLines(formData.get("ingredientsJson"));
    const steps = parseCustomRecipeLines(formData.get("stepsJson"));
    const image = formData.get("image");
    const imageFile = image instanceof File && image.size > 0 ? image : null;
    const imageUrl = toOptionalString(formData.get("imageUrl"));

    if (!title || ingredients.length === 0 || steps.length === 0) {
      return { status: "error", message: "Add a title, ingredient, and instruction." };
    }
    if (!imageFile && !imageUrl) {
      return { status: "error", message: "Add a recipe image before publishing." };
    }
    if (sourceUrl) {
      try {
        const url = new URL(sourceUrl);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          throw new Error("unsupported protocol");
        }
      } catch {
        return { status: "error", message: "Enter a valid recipe source URL." };
      }
    }

    try {
      const context = await requireHouseholdContext();
      const result = await createCustomRecipe({
        householdId: context.householdId,
        boardId: boardId || null,
        title,
        description: toOptionalString(formData.get("description")),
        sourceUrl,
        yieldText: toOptionalString(formData.get("yieldText")),
        prepTime: toOptionalString(formData.get("prepTime")),
        cookTime: toOptionalString(formData.get("cookTime")),
        totalTime: toOptionalString(formData.get("totalTime")),
        ingredients,
        steps,
        imageFile,
        imageUrl,
      });
      revalidateAll(recipePaths(result.recipeId));
      return {
        status: "success",
        message: result.publishError
          ? `Recipe saved, but not published. ${result.publishError}`
          : result.published
            ? "Recipe published to Pinterest and added to your library."
            : "Personal recipe saved to your library.",
        data: { recipeId: result.recipeId },
      };
    } catch (error) {
      return toErrorState(error, "Unable to create and publish this recipe.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      result: { title: String(formData.get("title") ?? "").trim() || null },
    }),
  },
);

export const publishPersonalRecipeAction = withActionLogging(
  "action.publish_personal_recipe",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    const boardId = String(formData.get("boardId") ?? "").trim();
    if (!recipeId || !boardId) return { status: "error", message: "Choose a synced Pinterest board." };
    try {
      const context = await requireHouseholdContext();
      await publishPersonalRecipe({ householdId: context.householdId, recipeId, boardId });
      revalidateAll(recipePaths(recipeId));
      return { status: "success", message: "Recipe published to Pinterest." };
    } catch (error) {
      return toErrorState(error, "Unable to publish this recipe.");
    }
  },
);

export const extractRecipeAction = withActionLogging(
  "action.extract_recipe",
  async (_: ActionState, formData: FormData): Promise<ActionState> =>
    runRecipeExtraction(formData, false),
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
      },
    }),
  },
);

export const rerunRecipeAction = withActionLogging(
  "action.rerun_recipe",
  async (_: ActionState, formData: FormData): Promise<ActionState> =>
    runRecipeExtraction(formData, true),
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
      },
    }),
  },
);

export const toggleRecipeFlagAction = withActionLogging(
  "action.toggle_recipe_flag",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();

    if (!recipeId) {
      return { status: "error", message: "Recipe ID is required." };
    }

    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();

      try {
        const recipe = await db.query.householdRecipes.findFirst({
          where: (table, { and, eq }) => and(
            eq(table.recipeId, recipeId),
            eq(table.householdId, context.householdId),
          ),
          with: {
            pin: {
              with: {
                recipeExtractions: {
                  orderBy: (table, { desc }) => [desc(table.createdAt)],
                  limit: 1,
                },
              },
            },
            recipeInstructions: {
              with: {
                ingredients: {
                  columns: { normalizationStatus: true },
                },
              },
            },
          },
        });

        if (!recipe) {
          return { status: "error", message: "Recipe not found." };
        }

        const latestExtraction = recipe.pin.recipeExtractions[0];
        const status = derivePinStatus({
          removedAt: recipe.removedAt,
          hasRecipe: Boolean(recipe.recipeInstructions),
          latestExtractionStatus: latestExtraction?.status,
          latestExtractionLowConfidence: latestExtraction?.lowConfidence,
          ingredientReviewCount: recipe.recipeInstructions?.ingredients.filter(
            (ingredient) => ingredient.normalizationStatus === "needs_review",
          ).length ?? 0,
        });

        if (status === "recipe_ready") {
          return { status: "error", message: "Ready recipes cannot be flagged." };
        }

        const isFlagged = !recipe.isFlagged;
        await db.update(householdRecipes)
          .set({ isFlagged })
          .where(and(
            eq(householdRecipes.recipeId, recipeId),
            eq(householdRecipes.householdId, context.householdId),
          ))
          .run();

        revalidateAll(recipePaths(recipeId));
        return {
          status: "success",
          message: isFlagged ? "Recipe flagged for follow-up." : "Recipe flag removed.",
        };
      } finally {
        await sqlite.close();
      }
    } catch (error) {
      return toErrorState(error, "Unable to update this recipe flag.");
    }
  },
);

export const rerunRecipesAction = withActionLogging(
  "action.rerun_recipes",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const rawRecipeIds = String(formData.get("recipeIds") ?? "");

  let recipeIds: string[] = [];

  try {
    const parsed = JSON.parse(rawRecipeIds);
    recipeIds = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      : [];
  } catch {
    return { status: "error", message: "Recipe selection is invalid." };
  }

  if (recipeIds.length === 0) {
    return { status: "error", message: "Choose at least one recipe to re-parse." };
  }

  try {
    const { household: context } = await requireOwnerOrAdminSettingsAccess();
    const result = await createRecipeParseJob({
      householdId: context.householdId,
      requestedByClerkUserId: context.clerkUserId,
      recipeIds,
      rerun: true,
      mode: "bulk_rerun_selection",
    });

    if (!result.ok) {
      return { status: "error", message: result.message };
    }

    try {
      await sendRecipeParseJobRequestedEvent({
        jobId: result.jobId,
        householdId: context.householdId,
        trigger: "create",
      });
    } catch (error) {
      await markRecipeParseJobQueueingFailure({
        jobId: result.jobId,
        error,
      });
      throw error;
    }

    revalidateAll(["/settings/recipes"]);
    return {
      status: "success",
      message: `Started a background parse job for ${result.totalRecipes} recipes.`,
    };
  } catch (error) {
    return toErrorState(error, "Unable to start the recipe parse job.");
  }
},
  {
    getStartData: (_state, formData) => ({
      result: {
        recipeCount: parseJsonStringArrayCount(formData.get("recipeIds")),
      },
    }),
    getResultData: (result, _state, formData) => ({
      result: {
        status: result.status,
      },
      recipeCount: parseJsonStringArrayCount(formData.get("recipeIds")),
    }),
  },
);

export const cancelRecipeParseJobAction = withActionLogging(
  "action.cancel_recipe_parse_job",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const jobId = String(formData.get("jobId") ?? "").trim();

    if (!jobId) {
      return { status: "error", message: "Job ID is required." };
    }

    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess();
      const result = await cancelRecipeParseJob({
        householdId: context.householdId,
        jobId,
      });

      if (!result.ok) {
        return { status: "error", message: result.message };
      }

      revalidateAll(["/settings/recipes"]);
      return {
        status: "success",
        message: result.message,
      };
    } catch (error) {
      return toErrorState(error, "Unable to cancel this parse job.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        jobId: String(formData.get("jobId") ?? "").trim() || null,
      },
    }),
    getResultData: (result, _state, formData) => ({
      result: {
        status: result.status,
      },
      target: {
        jobId: String(formData.get("jobId") ?? "").trim() || null,
      },
    }),
  },
);

export const resumeRecipeParseJobAction = withActionLogging(
  "action.resume_recipe_parse_job",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const jobId = String(formData.get("jobId") ?? "").trim();

    if (!jobId) {
      return { status: "error", message: "Job ID is required." };
    }

    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess();
      const result = await resumeRecipeParseJob({
        householdId: context.householdId,
        jobId,
      });

      if (!result.ok) {
        return { status: "error", message: result.message };
      }

      try {
        await sendRecipeParseJobRequestedEvent({
          jobId,
          householdId: context.householdId,
          trigger: "resume",
        });
      } catch (error) {
        await markRecipeParseJobQueueingFailure({
          jobId,
          error,
        });
        throw error;
      }

      revalidateAll(["/settings/recipes"]);
      return {
        status: "success",
        message: result.message,
      };
    } catch (error) {
      return toErrorState(error, "Unable to resume this parse job.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        jobId: String(formData.get("jobId") ?? "").trim() || null,
      },
    }),
    getResultData: (result, _state, formData) => ({
      result: {
        status: result.status,
      },
      target: {
        jobId: String(formData.get("jobId") ?? "").trim() || null,
      },
    }),
  },
);

export async function createKitchenInviteLinkAction(): Promise<ActionState> {
  try {
    const context = await requireHouseholdRole("owner");
    const { db, sqlite } = await openDatabase();
    const token = crypto.randomUUID();
    const now = new Date();
    try {
      await db.insert(householdInvites).values({
        inviteToken: token,
        householdId: context.householdId,
        createdByClerkUserId: context.clerkUserId,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        consumedAt: null,
        consumedByClerkUserId: null,
      }).run();
    } finally {
      await sqlite.close();
    }
    logAudit("kitchen.invite_created", { target: { householdId: context.householdId } });
    revalidateAll(["/settings/members"]);
    return { status: "success", message: "Invite link created.", data: { inviteToken: token } };
  } catch (error) {
    return toErrorState(error, "Unable to create an invite link.");
  }
}

export async function revokeKitchenInviteAction(inviteToken: string): Promise<ActionState> {
  try {
    const context = await requireHouseholdRole("owner");
    const { db, sqlite } = await openDatabase();
    try {
      await db.delete(householdInvites).where(and(
        eq(householdInvites.inviteToken, inviteToken),
        eq(householdInvites.householdId, context.householdId),
      )).run();
    } finally {
      await sqlite.close();
    }
    logAudit("kitchen.invite_revoked", { target: { householdId: context.householdId, inviteToken } });
    revalidateAll(["/settings/members"]);
    return { status: "success", message: "Invite link revoked." };
  } catch (error) {
    return toErrorState(error, "Unable to revoke the invite link.");
  }
}

function isAcceptedImage(image: File) {
  return ALLOWED_UPLOAD_IMAGE_TYPES.includes(image.type) && image.size <= MAX_UPLOAD_BYTES;
}

async function uploadImage(image: File, pathPrefix: string) {
  const extension = image.type === "image/png" ? "png" : image.type === "image/webp" ? "webp" : "jpg";
  const uploaded = await put(`${pathPrefix}-${crypto.randomUUID()}.${extension}`, Buffer.from(await image.arrayBuffer()), {
    access: "public",
    contentType: image.type,
    addRandomSuffix: false,
    ...getBlobCredentials(),
  });
  return uploaded.url;
}

export const updateKitchenNameAction = withActionLogging(
  "action.update_kitchen_name",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const name = String(formData.get("name") ?? "").trim().replace(/\s+/g, " ");

    if (!name || name.length > 80) {
      return { status: "error", message: "Kitchen name must be between 1 and 80 characters." };
    }

    try {
      const context = await requireHouseholdRole("owner");
      const { db, sqlite } = await openDatabase();
      try {
        await db.update(households).set({ name, updatedAt: new Date().toISOString() })
          .where(eq(households.householdId, context.householdId)).run();
      } finally {
        await sqlite.close();
      }

      logAudit("kitchen.name_updated", { target: { householdId: context.householdId } });
      revalidateAll(["/settings/members"]);
      return { status: "success", message: "Kitchen name updated." };
    } catch (error) {
      return toErrorState(error, "Unable to update the kitchen name.");
    }
  },
);

export const updateKitchenTimeZoneAction = withActionLogging(
  "action.update_kitchen_time_zone",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const timeZone = String(formData.get("timeZone") ?? "").trim();
    try {
      // Intl validates IANA names without accepting arbitrary display text.
      new Intl.DateTimeFormat("en-US", { timeZone });
    } catch {
      return { status: "error", message: "Choose a valid time zone." };
    }
    try {
      const context = await requireHouseholdRole("owner");
      const { db, sqlite } = await openDatabase();
      try {
        await db.update(households).set({ timeZone, updatedAt: new Date().toISOString() })
          .where(eq(households.householdId, context.householdId)).run();
      } finally {
        await sqlite.close();
      }
      logAudit("kitchen.time_zone_updated", { target: { householdId: context.householdId }, result: { timeZone } });
      revalidateAll(["/settings/pinterest"]);
      return { status: "success", message: "Kitchen time zone updated." };
    } catch (error) {
      return toErrorState(error, "Unable to update the kitchen time zone.");
    }
  },
);

/** Replaces the untouched "UTC" default with the owner's own time zone. */
export async function detectKitchenTimeZoneAction(timeZone: string): Promise<{ updated: boolean }> {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    const context = await requireHouseholdRole("owner");
    if (context.householdTimeZone !== "UTC" || timeZone === "UTC") return { updated: false };

    const { db, sqlite } = await openDatabase();
    try {
      await db.update(households).set({ timeZone, updatedAt: new Date().toISOString() })
        .where(and(eq(households.householdId, context.householdId), eq(households.timeZone, "UTC"))).run();
    } finally {
      await sqlite.close();
    }
    logAudit("kitchen.time_zone_detected", { target: { householdId: context.householdId }, result: { timeZone } });
    revalidateAll(["/settings/pinterest", "/history"]);
    return { updated: true };
  } catch {
    return { updated: false };
  }
}

export async function uploadKitchenLogoAction(formData: FormData): Promise<ActionState> {
  const submittedLogo = formData.get("logo");
  const logo = submittedLogo instanceof File && submittedLogo.size > 0 ? submittedLogo : null;
  if (!logo) return { status: "error", message: "Choose an image to upload." };
  if (!isAcceptedImage(logo)) {
    return { status: "error", message: `Use a JPG, PNG, or WebP logo no larger than ${MAX_UPLOAD_LABEL}.` };
  }

  let unusedImageUrl: string | null = null;
  try {
    const context = await requireHouseholdRole("owner");
    const logoUrl = await uploadImage(logo, `kitchens/${context.householdId}/logo`);
    unusedImageUrl = logoUrl;
    const { db, sqlite } = await openDatabase();
    try {
      const household = await db.query.households.findFirst({
        where: (table, { eq }) => eq(table.householdId, context.householdId),
        columns: { logoUrl: true },
      });
      await db.update(households).set({ logoUrl, updatedAt: new Date().toISOString() })
        .where(eq(households.householdId, context.householdId)).run();
      unusedImageUrl = household?.logoUrl ?? null;
    } finally {
      await sqlite.close();
    }
    logAudit("kitchen.logo_updated", { target: { householdId: context.householdId } });
    revalidateAll(["/settings/members"]);
    return { status: "success", message: "Kitchen logo updated." };
  } catch (error) {
    return toErrorState(error, "Unable to upload the kitchen logo.");
  } finally {
    await deleteUploadedImage(unusedImageUrl);
  }
}

export const disconnectPinterestAction = withActionLogging(
  "action.disconnect_pinterest",
  async (_: ActionState, _formData: FormData): Promise<ActionState> => {
  try {
    const context = await requireHouseholdRole("owner");
    await disconnectPinterestConnection(context.householdId);
    logAudit("pinterest.connection_disconnected", {
      target: {
        householdId: context.householdId,
      },
    });
    revalidateAll(["/settings/pinterest"]);
    return {
      status: "success",
      message: "Disconnected Pinterest for this kitchen.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to disconnect Pinterest.");
  }
},
);

export const saveAiConnectionAction = withActionLogging(
  "action.save_ai_connection",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const rawProvider = String(formData.get("provider") ?? "").trim();
  const model = String(formData.get("model") ?? "").trim();
  const newApiKey = String(formData.get("apiKey") ?? "").trim();

  try {
    const appAccess = await getCurrentUserAccess();
    const context = await requireHouseholdRole("owner");

    if (!canConfigureAi({
      subscriptionTier: appAccess.subscriptionTier,
      householdRole: context.role,
    })) {
      return {
        status: "error",
        message: "Premium is required to configure the shared AI connection.",
      };
    }

    if (!isAiProvider(rawProvider)) {
      return { status: "error", message: "Choose a supported AI provider." };
    }

    const modelCatalog = getAiModelCatalog()[rawProvider];
    if (!modelCatalog.some((option) => option.id === model)) {
      return { status: "error", message: "Choose a supported model for that provider." };
    }

    let apiKey = newApiKey;
    if (!apiKey) {
      if ((await getStoredAiProvider(context.householdId)) !== rawProvider) {
        return { status: "error", message: "Enter an API key to connect this provider." };
      }
      apiKey = (await getStoredHouseholdAiKey(context.householdId)) ?? "";
    }
    if (!apiKey) {
      return { status: "error", message: "Enter an API key to connect this provider." };
    }

    const testResult = await testHouseholdAiConnection({ provider: rawProvider, model, apiKey });

    if (!testResult.ok) {
      return {
        status: "error",
        message: `${testResult.error ?? "Unable to validate the AI connection."} Your changes were not saved.`,
      };
    }

    await upsertHouseholdAiConnection({
      householdId: context.householdId,
      connectedByClerkUserId: context.clerkUserId,
      provider: rawProvider,
      model,
      apiKey,
      connectionStatus: testResult.status,
      lastTestStatus: "success",
      lastTestError: null,
    });

    logAudit("ai.connection_saved", {
      target: { householdId: context.householdId },
      result: { provider: rawProvider, model, testStatus: testResult.status },
    });

    revalidateAll(["/settings/ai"]);
    return { status: "success", message: "Saved and validated the kitchen AI connection." };
  } catch (error) {
    return toErrorState(error, "Unable to save the AI connection.");
  }
},
  {
    getStartData: (_state, formData) => ({
      result: {
        provider: String(formData.get("provider") ?? "").trim() || null,
        model: String(formData.get("model") ?? "").trim() || null,
        apiKeyProvided: Boolean(String(formData.get("apiKey") ?? "").trim()),
      },
    }),
  },
);

async function getStoredAiProvider(householdId: string) {
  const { db, sqlite } = await openDatabase();
  try {
    const connection = await db.query.householdAiConnections.findFirst({
      where: (table, { eq }) => eq(table.householdId, householdId),
      columns: { provider: true },
    });
    return connection?.provider ?? null;
  } finally {
    await sqlite.close();
  }
}

export const disconnectAiConnectionAction = withActionLogging(
  "action.disconnect_ai_connection",
  async (_: ActionState, _formData: FormData): Promise<ActionState> => {
  try {
    const context = await requireHouseholdRole("owner");

    await disconnectHouseholdAiConnection(context.householdId);
    logAudit("ai.connection_disconnected", {
      target: {
        householdId: context.householdId,
      },
    });
    revalidateAll(["/settings/ai"]);
    return {
      status: "success",
      message: "Disconnected the kitchen AI connection.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to disconnect the AI connection.");
  }
},
);

export const updateSubscriptionTierAction = withActionLogging(
  "action.update_subscription_tier",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const requestedTier = normalizeSubscriptionTier(formData.get("subscriptionTier"));
  const rawTier = String(formData.get("subscriptionTier") ?? "").trim();

  if (rawTier !== "free" && rawTier !== "premium") {
    return { status: "error", message: "Choose either the free or premium tier." };
  }

  try {
    const access = await requireAdminAccess();
    await upsertUserSubscriptionTier({
      clerkUserId: access.clerkUserId,
      subscriptionTier: requestedTier,
    });
    logAudit("admin.subscription_tier_updated", {
      result: {
        subscriptionTier: requestedTier,
      },
    });
    revalidateAll(["/settings/admin"]);
    return {
      status: "success",
      message: `Your subscription tier is now ${requestedTier}.`,
    };
  } catch (error) {
    return toErrorState(error, "Unable to update the subscription tier.");
  }
},
  {
    getStartData: (_state, formData) => ({
      result: {
        subscriptionTier: String(formData.get("subscriptionTier") ?? "").trim() || null,
      },
    }),
  },
);

export const updateRoleOverrideAction = withActionLogging(
  "action.update_role_override",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const requestedRole = normalizeRoleOverride(formData.get("appRole"));
  const rawRole = String(formData.get("appRole") ?? "").trim();

  if (rawRole !== "admin" && rawRole !== "owner" && rawRole !== "user") {
    return { status: "error", message: "Choose user, owner, or admin for the UI preview role." };
  }

  try {
    await requireAdminAccess();

    const cookieStore = await cookies();
    cookieStore.set(ADMIN_ROLE_OVERRIDE_COOKIE, requestedRole ?? "admin", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
    logAudit("admin.role_override_updated", {
      result: {
        appRole: requestedRole ?? "admin",
      },
    });

    return {
      status: "success",
      message: `Frontend role preview is now ${requestedRole}.`,
    };
  } catch (error) {
    return toErrorState(error, "Unable to update the frontend role preview.");
  }
},
  {
    getStartData: (_state, formData) => ({
      result: {
        appRole: String(formData.get("appRole") ?? "").trim() || null,
      },
    }),
  },
);

export const setPinterestAutoSyncEnabledAction = withActionLogging(
  "action.set_pinterest_auto_sync_enabled",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const enabled = String(formData.get("enabled") ?? "").trim() === "true";

    try {
      await requireAdminAccess();
      const household = await requireHouseholdContext();

      await setPinterestConnectionAutoSyncEnabled({
        householdId: household.householdId,
        enabled,
      });

      logAudit("admin.pinterest_auto_sync_updated", {
        target: {
          householdId: household.householdId,
        },
        result: {
          enabled,
        },
      });

      revalidateAll(["/settings/pinterest"]);
      return {
        status: "success",
        message: enabled
          ? "Pinterest auto-sync is on."
          : "Pinterest auto-sync is off.",
      };
    } catch (error) {
      return toErrorState(error, "Unable to update Pinterest auto-sync.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      result: {
        enabled: String(formData.get("enabled") ?? "").trim() === "true",
      },
    }),
  },
);

export const joinHouseholdInviteAction = withActionLogging(
  "action.join_household_invite",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const inviteToken = String(formData.get("inviteToken") ?? "").trim();

  if (!inviteToken) {
    return { status: "error", message: "Invite token is required." };
  }

  try {
    const { userId } = await auth();

    if (!userId) {
      return { status: "error", message: "You need to sign in before joining a kitchen." };
    }

    const result = await joinHouseholdWithInvite({ inviteToken, clerkUserId: userId });

    if (result.status !== "joined" && result.status !== "already_member") {
      return { status: "error", message: result.message };
    }

    revalidateAll(["/"]);
    return { status: "success", message: result.message, data: { redirectTo: "/" } };
  } catch (error) {
    return toErrorState(error, "Unable to join this kitchen.");
  }
},
);

export const transferKitchenOwnershipAction = withActionLogging(
  "action.transfer_kitchen_ownership",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const targetClerkUserId = String(formData.get("clerkUserId") ?? "").trim();
    if (!targetClerkUserId) return { status: "error", message: "Choose a cook." };

    try {
      const { householdId, clerkUserId } = await requireHouseholdRole("owner");
      const result = await transferHouseholdOwnership({ householdId, clerkUserId, targetClerkUserId });
      if (result.status !== "transferred") return { status: "error", message: result.message };
      revalidateAll(["/", "/settings", "/settings/members"]);
      return { status: "success", message: result.message };
    } catch (error) {
      return toErrorState(error, "Unable to transfer ownership.");
    }
  },
);

export const leaveKitchenAction = withActionLogging(
  "action.leave_kitchen",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    try {
      const { householdId, clerkUserId } = await requireHouseholdContext();
      // A page left open from an earlier kitchen must not make them leave the current one.
      if (String(formData.get("householdId") ?? "") !== householdId) {
        return { status: "error", message: "You're no longer in that kitchen. Refresh the page." };
      }
      const result = await leaveHousehold({ householdId, clerkUserId });
      if (result.status !== "left") return { status: "error", message: result.message };
      revalidateAll(["/"]);
      return { status: "success", message: result.message, data: { redirectTo: "/" } };
    } catch (error) {
      return toErrorState(error, "Unable to leave this kitchen.");
    }
  },
);

export const removeKitchenCookAction = withActionLogging(
  "action.remove_kitchen_cook",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const targetClerkUserId = String(formData.get("clerkUserId") ?? "").trim();
    if (!targetClerkUserId) return { status: "error", message: "Choose a cook." };

    try {
      const { householdId, clerkUserId } = await requireHouseholdRole("owner");
      const result = await removeHouseholdMember({ householdId, clerkUserId, targetClerkUserId });
      if (result.status !== "removed") return { status: "error", message: result.message };
      revalidateAll(["/", "/settings/members"]);
      return { status: "success", message: result.message };
    } catch (error) {
      return toErrorState(error, "Unable to remove this cook.");
    }
  },
);

export const createShoppingCartAction = withActionLogging(
  "action.create_shopping_cart",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const first = String(formData.get("startDate") ?? "").trim();
    const second = String(formData.get("endDate") ?? "").trim();
    if (!isValidDayString(first) || !isValidDayString(second) || expandDayRange(first, second).length === 0) return { status: "error", message: "Choose a valid date range." };
    const [startDate, endDate] = first <= second ? [first, second] : [second, first];
    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      try {
        const now = new Date().toISOString();
        await sqlite.transaction(async (tx) => {
          await tx.update(householdShoppingCarts).set({ status: "archived", updatedAt: now }).where(and(eq(householdShoppingCarts.householdId, context.householdId), eq(householdShoppingCarts.status, "active"))).run();
          await tx.insert(householdShoppingCarts).values({ householdId: context.householdId, startDate, endDate, status: "active", createdAt: now, updatedAt: now }).run();
        });
      } finally { await sqlite.close(); }
      revalidateAll(["/shopping-cart", "/history"]);
      return { status: "success", message: "Shared shopping cart updated." };
    } catch (error) { return toErrorState(error, "Unable to create the shopping cart."); }
  },
);

export const restoreShoppingCartAction = withActionLogging(
  "action.restore_shopping_cart",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const cartId = String(formData.get("cartId") ?? "").trim();
    if (!cartId) return { status: "error", message: "Choose a cart to restore." };
    try {
      const context = await requireHouseholdContext(); const { db, sqlite } = await openDatabase();
      try {
        const cart = await db.query.householdShoppingCarts.findFirst({ where: (table, { and, eq: equals }) => and(equals(table.cartId, cartId), equals(table.householdId, context.householdId), equals(table.status, "archived")), columns: { cartId: true } });
        if (!cart) return { status: "error", message: "That cart is no longer available." };
        const now = new Date().toISOString();
        await sqlite.transaction(async (tx) => {
          await tx.update(householdShoppingCarts).set({ status: "archived", updatedAt: now }).where(and(eq(householdShoppingCarts.householdId, context.householdId), eq(householdShoppingCarts.status, "active"))).run();
          await tx.update(householdShoppingCarts).set({ status: "active", updatedAt: now }).where(and(eq(householdShoppingCarts.cartId, cartId), eq(householdShoppingCarts.householdId, context.householdId))).run();
        });
      } finally { await sqlite.close(); }
      revalidateAll(["/shopping-cart", "/history"]); return { status: "success", message: "Previous cart restored." };
    } catch (error) { return toErrorState(error, "Unable to restore the cart."); }
  },
);

async function getOwnedActiveCart(cartId: string) {
  const context = await requireHouseholdContext();
  const { db, sqlite } = await openDatabase();
  try {
    const cart = await db.query.householdShoppingCarts.findFirst({
      where: (table, { and, eq: equals }) => and(equals(table.cartId, cartId), equals(table.householdId, context.householdId), equals(table.status, "active")),
      columns: { cartId: true },
    });
    return { db, sqlite, cart };
  } catch (error) {
    await sqlite.close();
    throw error;
  }
}

export const setShoppingCartItemCheckedAction = withActionLogging(
  "action.set_shopping_cart_item_checked",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const cartId = String(formData.get("cartId") ?? "").trim();
    const itemId = String(formData.get("itemId") ?? "").trim();
    const checked = String(formData.get("checked")) === "true";
    const position = Number(formData.get("sortPosition"));
    const sortPosition = Number.isInteger(position) && position >= 0 ? position : 0;
    if (!cartId || !itemId) return { status: "error", message: "Cart item details are incomplete." };

    try {
      const { db, sqlite, cart } = await getOwnedActiveCart(cartId);
      try {
        if (!cart) return { status: "error", message: "This is not the active kitchen cart." };
        const now = new Date().toISOString();
        await db.insert(householdShoppingCartItemStates)
          .values({ cartId, itemId, checked, sortPosition, createdAt: now, updatedAt: now })
          .onConflictDoUpdate({
            target: [householdShoppingCartItemStates.cartId, householdShoppingCartItemStates.itemId],
            set: { checked, updatedAt: now },
          })
          .run();
      } finally {
        await sqlite.close();
      }
      return { status: "success", message: "Cart item updated." };
    } catch (error) {
      return toErrorState(error, "Unable to update the cart item.");
    }
  },
);

const MAX_CART_ITEMS = 1000;

export const reorderShoppingCartItemsAction = withActionLogging(
  "action.reorder_shopping_cart_items",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const cartId = String(formData.get("cartId") ?? "").trim();
    const itemIds = parseStringArray(formData.get("itemIds"));
    const checkedIds = new Set(parseStringArray(formData.get("checkedItemIds")));
    if (!cartId || itemIds.length === 0 || itemIds.length > MAX_CART_ITEMS) {
      return { status: "error", message: "Cart ordering details are incomplete." };
    }

    try {
      const { db, sqlite, cart } = await getOwnedActiveCart(cartId);
      try {
        if (!cart) return { status: "error", message: "This is not the active kitchen cart." };
        const now = new Date().toISOString();
        await db.insert(householdShoppingCartItemStates)
          .values(itemIds.map((itemId, sortPosition) => ({ cartId, itemId, checked: checkedIds.has(itemId), sortPosition, createdAt: now, updatedAt: now })))
          .onConflictDoUpdate({
            target: [householdShoppingCartItemStates.cartId, householdShoppingCartItemStates.itemId],
            set: { sortPosition: sql`excluded.sort_position`, updatedAt: now },
          })
          .run();
      } finally {
        await sqlite.close();
      }
      return { status: "success", message: "Cart order saved." };
    } catch (error) {
      return toErrorState(error, "Unable to save cart order.");
    }
  },
);

function parseStringArray(value: FormDataEntryValue | string | null) {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0))]
      : [];
  } catch {
    return [];
  }
}

export const addAlwaysHaveIngredientAction = withActionLogging(
  "action.add_always_have_ingredient",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const canonicalIngredientId = String(formData.get("canonicalIngredientId") ?? "").trim();
    const dates = parseShoppingCartDates(formData.get("dates"));
    if (!canonicalIngredientId || dates.length === 0) return { status: "error", message: "Choose an ingredient from a shopping cart first." };
    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      try {
        const events = await db.query.householdRecipeEvents.findMany({
          where: (table, { and, eq, inArray: datesIn }) => and(eq(table.householdId, context.householdId), datesIn(table.date, dates)),
          columns: { recipeId: true },
        });
        const recipeIds = [...new Set(events.map((event) => event.recipeId))];
        const [ingredientUse, alternativeUse] = recipeIds.length === 0 ? [] : await Promise.all([
          db.query.householdRecipeIngredients.findFirst({
            where: (table, { and, eq, inArray }) => and(eq(table.householdId, context.householdId), eq(table.canonicalIngredientId, canonicalIngredientId), inArray(table.recipeId, recipeIds)),
            columns: { ingredientId: true },
          }),
          db.query.householdRecipeIngredientAlternatives.findFirst({
            where: (table, { and, eq, inArray }) => and(eq(table.householdId, context.householdId), eq(table.canonicalIngredientId, canonicalIngredientId), inArray(table.recipeId, recipeIds)),
            columns: { alternativeId: true },
          }),
        ]);
        if (!ingredientUse && !alternativeUse) return { status: "error", message: "That ingredient is not in the selected shopping cart." };
        const now = new Date().toISOString();
        await db.insert(householdAlwaysHaveIngredients).values({ householdId: context.householdId, canonicalIngredientId, enabled: true, createdAt: now, updatedAt: now }).onConflictDoUpdate({
          target: [householdAlwaysHaveIngredients.householdId, householdAlwaysHaveIngredients.canonicalIngredientId],
          set: { enabled: true, updatedAt: now },
        }).run();
      } finally { await sqlite.close(); }
      revalidateAll(["/shopping-cart"]);
      return { status: "success", message: "Added to always haves." };
    } catch (error) { return toErrorState(error, "Unable to update always haves."); }
  },
);

export const setAlwaysHaveIngredientEnabledAction = withActionLogging(
  "action.set_always_have_ingredient_enabled",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const canonicalIngredientId = String(formData.get("canonicalIngredientId") ?? "").trim();
    const enabled = String(formData.get("enabled") ?? "") === "true";
    if (!canonicalIngredientId) return { status: "error", message: "Ingredient details are incomplete." };
    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      try {
        await db.update(householdAlwaysHaveIngredients).set({ enabled, updatedAt: new Date().toISOString() }).where(and(eq(householdAlwaysHaveIngredients.householdId, context.householdId), eq(householdAlwaysHaveIngredients.canonicalIngredientId, canonicalIngredientId))).run();
      } finally { await sqlite.close(); }
      revalidateAll(["/shopping-cart"]);
      return { status: "success", message: enabled ? "Always have enabled." : "Always have disabled." };
    } catch (error) { return toErrorState(error, "Unable to update always haves."); }
  },
);

export const removeAlwaysHaveIngredientAction = withActionLogging(
  "action.remove_always_have_ingredient",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const canonicalIngredientId = String(formData.get("canonicalIngredientId") ?? "").trim();
    if (!canonicalIngredientId) return { status: "error", message: "Ingredient details are incomplete." };
    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      try {
        await db.delete(householdAlwaysHaveIngredients).where(and(eq(householdAlwaysHaveIngredients.householdId, context.householdId), eq(householdAlwaysHaveIngredients.canonicalIngredientId, canonicalIngredientId))).run();
      } finally { await sqlite.close(); }
      revalidateAll(["/shopping-cart"]);
      return { status: "success", message: "Removed from always haves." };
    } catch (error) { return toErrorState(error, "Unable to update always haves."); }
  },
);

function parseShoppingCartDates(value: FormDataEntryValue | null) {
  try {
    const parsed = JSON.parse(String(value ?? ""));
    return Array.isArray(parsed) ? [...new Set(parsed.filter((date): date is string => typeof date === "string" && isValidDayString(date)))].slice(0, 180) : [];
  } catch { return []; }
}

export const reviewIngredientAction = withActionLogging(
  "action.review_ingredient",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const ingredientId = String(formData.get("ingredientId") ?? "").trim();
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const action = String(formData.get("action") ?? "accept").trim();
  const ingredientText = String(formData.get("ingredientText") ?? "").trim();
  const measurements = parseRecipeContentItems(formData.get("measurementsJson"), isRecipeMeasurementInput);
  const notes = toOptionalString(formData.get("notes"));
  const canonicalIngredientId = toOptionalString(formData.get("canonicalIngredientId"));

  if (!ingredientId || !recipeId) {
    return { status: "error", message: "Ingredient review details are incomplete." };
  }

  try {
    const { household: context } = await requireOwnerOrAdminSettingsAccess();
    const { db, sqlite } = await openDatabase();

    try {
      const ingredient = await db.query.householdRecipeIngredients.findFirst({
        where: (table, { and, eq }) =>
          and(eq(table.householdId, context.householdId), eq(table.ingredientId, ingredientId), eq(table.recipeId, recipeId)),
        with: { measurements: { columns: { amountText: true, unit: true } } },
      });

      if (!ingredient) {
        return { status: "error", message: "Ingredient review item was not found." };
      }

      if (action === "reject") {
        await db.update(householdRecipeIngredients).set({
          canonicalIngredientId: null,
          normalizationStatus: "not_ingredient",
          reviewDisposition: "rejected",
          matchedBy: "review_rejected",
          aiSuggestionsJson: null,
          aiParseOutcome: null,
          aiParseReason: null,
        }).where(and(eq(householdRecipeIngredients.householdId, context.householdId), eq(householdRecipeIngredients.ingredientId, ingredientId))).run();
        revalidateAll(["/settings/ingredients"]);
        return { status: "success", message: "Marked as not an ingredient." };
      }

      if (!ingredientText) {
        return { status: "error", message: "Tell us what the ingredient is before accepting it." };
      }

      if (!measurements) {
        return { status: "error", message: "The measurements could not be read. Reload the page and try again." };
      }

      const normalizedPhrase = normalizeIngredientKey(ingredientText);
      const existingCanonical = await db.query.householdCanonicalIngredients.findFirst({
        where: (table, { and, eq }) => and(
          eq(table.householdId, context.householdId),
          canonicalIngredientId ? eq(table.canonicalIngredientId, canonicalIngredientId) : eq(table.normalizedKey, normalizedPhrase),
        ),
        columns: { canonicalIngredientId: true },
      });
      if (canonicalIngredientId && !existingCanonical) {
        return { status: "error", message: "That existing ingredient is no longer available." };
      }

      const quantity = resolveIngredientQuantity(measurements, ingredient);
      await sqlite.transaction(async (tx) => {
        const canonicalIngredient = existingCanonical
          ?? await createCanonicalIngredient(tx, context.householdId, ingredientText, {
            ingredientKind: "leaf",
            catalogStatus: "provisional",
          });
        await upsertReviewedIngredientMapping({
          db: tx, householdId: context.householdId, normalizedPhrase,
          canonicalIngredientId: canonicalIngredient.canonicalIngredientId,
          aliasText: ingredientText === ingredient.originalText ? ingredient.originalText : null,
          attributes: [],
        });
        await tx.update(householdRecipeIngredients).set({
          ...quantity.amount,
          ingredientText, notes, normalizedIngredientPhrase: normalizedPhrase,
          canonicalIngredientId: canonicalIngredient.canonicalIngredientId,
          attributesJson: "[]", matchConfidence: 100, matchedBy: "confirmed_review",
          aiSuggestionsJson: null, aiParseOutcome: null, aiParseReason: null,
          normalizationStatus: "confirmed", reviewDisposition: "accepted",
        }).where(and(eq(householdRecipeIngredients.householdId, context.householdId), eq(householdRecipeIngredients.ingredientId, ingredientId))).run();
        await replaceIngredientMeasurements(tx, context.householdId, recipeId, [{ ingredientId, measurements: quantity.measurements }]);
      });
    } finally {
      await sqlite.close();
    }

    revalidateAll(["/settings/ingredients", `/recipe/${recipeId}`]);
    return {
      status: "success",
      message: "Ingredient accepted and saved for future imports.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to save the ingredient review.");
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        ingredientId: String(formData.get("ingredientId") ?? "").trim() || null,
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
      },
    }),
  },
);

export const parseIngredientReviewPageWithAiAction = withActionLogging(
  "action.parse_ingredient_review_page_with_ai",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const rawPage = Number.parseInt(String(formData.get("page") ?? "1"), 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const recipeId = toOptionalString(formData.get("recipeId"));

    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess();
      const { db, sqlite } = await openDatabase();

      try {
        const config = await getStoredHouseholdAiConfig(context.householdId, db);
        if (!config) {
          return {
            status: "error",
            message: "Set up an active AI connection in Settings → AI before parsing ingredients.",
          };
        }

        const ingredients = await db.query.householdRecipeIngredients.findMany({
          where: (table, { and, eq }) => and(
            eq(table.householdId, context.householdId),
            eq(table.normalizationStatus, "needs_review"),
            eq(table.reviewDisposition, "pending"),
            recipeId ? eq(table.recipeId, recipeId) : undefined,
          ),
          orderBy: (table, { asc }) => [asc(table.recipeId), asc(table.position)],
          limit: 20,
          offset: (page - 1) * 20,
          columns: {
            ingredientId: true,
            recipeId: true,
            originalText: true,
          },
        });

        if (ingredients.length === 0) {
          return { status: "error", message: "There are no pending ingredients on this page to parse." };
        }

        const parses = await getIngredientAiParses({
          householdId: context.householdId,
          ingredients,
          database: db,
        });

        if (!parses) {
          return {
            status: "error",
            message: "AI could not parse these ingredients. Check the connection and try again.",
          };
        }

        const counts = { parsed: 0, notIngredient: 0, unresolved: 0 };
        for (const parsed of parses) {
          const sharedValues = {
            normalizedIngredientPhrase: null,
            canonicalIngredientId: null,
            attributesJson: "[]",
            matchConfidence: null,
            matchedBy: "ai_parse",
            aiSuggestionsJson: null,
            aiParseOutcome: parsed.outcome,
            aiParseReason: parsed.reason,
            normalizationStatus: "needs_review",
            reviewDisposition: "pending",
          };

          if (parsed.outcome === "parsed") {
            await db.update(householdRecipeIngredients).set({
              ...sharedValues,
              amountText: parsed.amountText,
              amountValue: null,
              amountMaxValue: null,
              unit: null,
              ingredientText: parsed.ingredientText,
              notes: parsed.notes,
            }).where(and(
              eq(householdRecipeIngredients.householdId, context.householdId),
              eq(householdRecipeIngredients.ingredientId, parsed.ingredientId),
            )).run();
            const sourceIngredient = ingredients.find((ingredient) => ingredient.ingredientId === parsed.ingredientId);
            if (sourceIngredient) await replaceIngredientMeasurements(db, context.householdId, sourceIngredient.recipeId, [{ ingredientId: parsed.ingredientId, measurements: parsed.amountText && parsed.unit ? [{ amountText: parsed.amountText, unit: parsed.unit }] : [] }]);
            counts.parsed += 1;
          } else {
            await db.update(householdRecipeIngredients).set(sharedValues).where(and(
              eq(householdRecipeIngredients.householdId, context.householdId),
              eq(householdRecipeIngredients.ingredientId, parsed.ingredientId),
            )).run();
            if (parsed.outcome === "not_ingredient") counts.notIngredient += 1;
            else counts.unresolved += 1;
          }
        }

        const unchanged = ingredients.length - parses.length;
        revalidateAll(["/settings/ingredients"]);
        return {
          status: "success",
          message: `AI parsed ${counts.parsed}; flagged ${counts.notIngredient} as not an ingredient; could not fit ${counts.unresolved}; left ${unchanged} unchanged.`,
        };
      } finally {
        await sqlite.close();
      }
    } catch (error) {
      return toErrorState(error, "Unable to parse this page of ingredients with AI.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
        page: String(formData.get("page") ?? "1"),
      },
    }),
  },
);

export const mergeCanonicalIngredientsAction = withActionLogging(
  "action.merge_canonical_ingredients",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const sourceId = String(formData.get("sourceCanonicalIngredientId") ?? "").trim();
    const targetId = String(formData.get("targetCanonicalIngredientId") ?? "").trim();
    if (!sourceId || !targetId || sourceId === targetId) return { status: "error", message: "Choose two different ingredients to merge." };
    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess(); const { db, sqlite } = await openDatabase();
      try {
        const rows = await db.query.householdCanonicalIngredients.findMany({ where: (table, { and, eq, inArray }) => and(eq(table.householdId, context.householdId), inArray(table.canonicalIngredientId, [sourceId, targetId])), columns: { canonicalIngredientId: true, parentCanonicalIngredientId: true } });
        if (rows.length !== 2) return { status: "error", message: "One of those ingredients was not found." };
        const source = rows.find((row) => row.canonicalIngredientId === sourceId)!;
        await sqlite.transaction(async (tx) => {
          const now = new Date().toISOString();
          const { householdId } = context;
          const moved = { canonicalIngredientId: targetId };

          if (await isDescendantIngredient(tx, householdId, targetId, sourceId)) {
            await tx.update(householdCanonicalIngredients).set({ parentCanonicalIngredientId: source.parentCanonicalIngredientId, updatedAt: now })
              .where(and(eq(householdCanonicalIngredients.householdId, householdId), eq(householdCanonicalIngredients.canonicalIngredientId, targetId))).run();
          }
          await tx.update(householdCanonicalIngredients).set({ parentCanonicalIngredientId: targetId, updatedAt: now })
            .where(and(eq(householdCanonicalIngredients.householdId, householdId), eq(householdCanonicalIngredients.parentCanonicalIngredientId, sourceId))).run();
          await tx.update(householdRecipeIngredients).set(moved)
            .where(and(eq(householdRecipeIngredients.householdId, householdId), eq(householdRecipeIngredients.canonicalIngredientId, sourceId))).run();
          await tx.update(householdRecipeIngredientAlternatives).set(moved)
            .where(and(eq(householdRecipeIngredientAlternatives.householdId, householdId), eq(householdRecipeIngredientAlternatives.canonicalIngredientId, sourceId))).run();
          await tx.update(householdIngredientAliases).set(moved)
            .where(and(eq(householdIngredientAliases.householdId, householdId), eq(householdIngredientAliases.canonicalIngredientId, sourceId))).run();
          await tx.update(householdIngredientPhraseMappings).set(moved)
            .where(and(eq(householdIngredientPhraseMappings.householdId, householdId), eq(householdIngredientPhraseMappings.canonicalIngredientId, sourceId))).run();

          const targetAlwaysHave = await tx.query.householdAlwaysHaveIngredients.findFirst({
            where: (table, { and, eq }) => and(eq(table.householdId, householdId), eq(table.canonicalIngredientId, targetId)),
            columns: { alwaysHaveIngredientId: true },
          });
          const sourceAlwaysHave = and(eq(householdAlwaysHaveIngredients.householdId, householdId), eq(householdAlwaysHaveIngredients.canonicalIngredientId, sourceId));
          if (targetAlwaysHave) await tx.delete(householdAlwaysHaveIngredients).where(sourceAlwaysHave).run();
          else await tx.update(householdAlwaysHaveIngredients).set({ ...moved, updatedAt: now }).where(sourceAlwaysHave).run();

          await tx.delete(householdCanonicalIngredients)
            .where(and(eq(householdCanonicalIngredients.householdId, householdId), eq(householdCanonicalIngredients.canonicalIngredientId, sourceId))).run();
        });
      } finally { await sqlite.close(); }
      revalidateAll(["/settings/ingredients", "/shopping-cart"]); return { status: "success", message: "Ingredients merged." };
    } catch (error) { return toErrorState(error, "Unable to merge ingredients."); }
  },
);

async function isDescendantIngredient(db: DatabaseExecutor, householdId: string, ingredientId: string, ancestorId: string) {
  const visited = new Set<string>();
  let currentId: string | null = ingredientId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const id: string = currentId;
    const row: { parentCanonicalIngredientId: string | null } | undefined = await db.query.householdCanonicalIngredients.findFirst({
      where: (table, { and, eq }) => and(eq(table.householdId, householdId), eq(table.canonicalIngredientId, id)),
      columns: { parentCanonicalIngredientId: true },
    });
    currentId = row?.parentCanonicalIngredientId ?? null;
    if (currentId === ancestorId) return true;
  }
  return false;
}

export const reparentCanonicalIngredientAction = withActionLogging(
  "action.reparent_canonical_ingredient",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const ingredientId = String(formData.get("canonicalIngredientId") ?? "").trim();
    const parentId = toOptionalString(formData.get("parentCanonicalIngredientId"));
    if (!ingredientId || ingredientId === parentId) return { status: "error", message: "Choose a valid parent." };
    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess(); const { db, sqlite } = await openDatabase();
      try {
        const ingredient = await db.query.householdCanonicalIngredients.findFirst({ where: (table, { and, eq }) => and(eq(table.householdId, context.householdId), eq(table.canonicalIngredientId, ingredientId)), columns: { canonicalIngredientId: true } });
        const parent = parentId ? await db.query.householdCanonicalIngredients.findFirst({ where: (table, { and, eq }) => and(eq(table.householdId, context.householdId), eq(table.canonicalIngredientId, parentId)), columns: { canonicalIngredientId: true, ingredientKind: true } }) : null;
        if (!ingredient || (parentId && (!parent || parent.ingredientKind !== "family"))) return { status: "error", message: "Choose an existing family as the parent." };
        if (parentId && await isDescendantIngredient(db, context.householdId, parentId, ingredientId)) {
          return { status: "error", message: "An ingredient cannot be moved under one of its own members." };
        }
        await db.update(householdCanonicalIngredients).set({ parentCanonicalIngredientId: parentId, updatedAt: new Date().toISOString() }).where(and(eq(householdCanonicalIngredients.householdId, context.householdId), eq(householdCanonicalIngredients.canonicalIngredientId, ingredientId))).run();
      } finally { await sqlite.close(); }
      revalidateAll(["/settings/ingredients"]); return { status: "success", message: "Ingredient family updated." };
    } catch (error) { return toErrorState(error, "Unable to update ingredient family."); }
  },
);

export const removeUnusedProvisionalIngredientsAction = withActionLogging(
  "action.remove_unused_provisional_ingredients",
  async (): Promise<ActionState> => {
    try {
      const { household: context } = await requireOwnerOrAdminSettingsAccess();
      const { db, sqlite } = await openDatabase();
      let removed = 0;

      try {
        const { householdId } = context;
        const unused = await db.query.householdCanonicalIngredients.findMany({
          columns: { canonicalIngredientId: true },
          where: (table, { and, eq }) => and(
            eq(table.householdId, householdId),
            eq(table.catalogStatus, "provisional"),
            sql`${table.canonicalIngredientId} NOT IN (
              SELECT canonical_ingredient_id FROM household_recipe_ingredients WHERE household_id = ${householdId} AND canonical_ingredient_id IS NOT NULL
              UNION SELECT canonical_ingredient_id FROM household_recipe_ingredient_alternatives WHERE household_id = ${householdId} AND canonical_ingredient_id IS NOT NULL
              UNION SELECT canonical_ingredient_id FROM household_always_have_ingredients WHERE household_id = ${householdId}
              UNION SELECT parent_canonical_ingredient_id FROM household_canonical_ingredients WHERE household_id = ${householdId} AND parent_canonical_ingredient_id IS NOT NULL
            )`,
          ),
        });
        const ids = unused.map((row) => row.canonicalIngredientId);

        if (ids.length > 0) {
          await sqlite.transaction(async (tx) => {
            for (let start = 0; start < ids.length; start += 500) {
              const batch = ids.slice(start, start + 500);
              await tx.delete(householdIngredientAliases).where(and(eq(householdIngredientAliases.householdId, householdId), inArray(householdIngredientAliases.canonicalIngredientId, batch))).run();
              await tx.delete(householdIngredientPhraseMappings).where(and(eq(householdIngredientPhraseMappings.householdId, householdId), inArray(householdIngredientPhraseMappings.canonicalIngredientId, batch))).run();
              await tx.delete(householdCanonicalIngredients).where(and(eq(householdCanonicalIngredients.householdId, householdId), inArray(householdCanonicalIngredients.canonicalIngredientId, batch))).run();
            }
          });
        }
        removed = ids.length;
      } finally {
        await sqlite.close();
      }

      revalidateAll(["/settings/ingredients", "/shopping-cart"]);
      return { status: "success", message: removed ? `Removed ${removed} unused provisional ingredient${removed === 1 ? "" : "s"}.` : "No unused provisional ingredients to remove." };
    } catch (error) {
      return toErrorState(error, "Unable to clean up the ingredient catalog.");
    }
  },
);

const UNREADABLE_CONTENT_MESSAGE = "Some of your edits could not be read, so nothing was saved. Reload the page and try again.";

function findEditableRecipe(db: DatabaseExecutor, householdId: string, recipeId: string) {
  return db.query.householdRecipes.findFirst({
    where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, householdId)),
    with: {
      pin: true,
      recipeInstructions: {
        with: {
          ingredients: {
            orderBy: (table, { asc }) => [asc(table.position)],
            with: {
              canonicalIngredient: { columns: { displayName: true } },
              measurements: { orderBy: (table, { asc }) => [asc(table.position)] },
            },
          },
          steps: { orderBy: (table, { asc }) => [asc(table.position)] },
        },
      },
    },
  });
}

type EditableRecipe = NonNullable<Awaited<ReturnType<typeof findEditableRecipe>>>;

/** Writes the recipe as it now stands to the current version, or to a new one, so public pages match. */
async function saveRecipeVersion(tx: DatabaseExecutor, input: {
  context: { householdId: string; clerkUserId: string };
  previous: EditableRecipe;
  versionMode: "update" | "new";
  ingredientsEdited: boolean;
  now: string;
}) {
  const { context: { householdId, clerkUserId }, previous, versionMode } = input;
  const { recipeId } = previous;
  const updated = await findEditableRecipe(tx, householdId, recipeId);
  if (!updated) throw new UserFacingError("Recipe was not found.");

  const current = await tx.query.householdRecipeVersions.findFirst({
    where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, householdId)),
    orderBy: (table, { desc }) => [desc(table.versionNumber)],
  });
  if (!current && versionMode === "update") return;

  const snapshot = buildRecipeVersionSnapshot(updated);
  if (current && !input.ingredientsEdited) {
    const savedLines = getSnapshotIngredientLines(current.snapshotJson);
    snapshot.ingredients = snapshot.ingredients.map((ingredient) => {
      const line = savedLines.get(ingredient.id);
      return line ? { ...ingredient, originalText: line, displayText: line } : ingredient;
    });
  }

  if (current && versionMode === "update") {
    await tx.update(householdRecipeVersions)
      .set(toVersionColumns(snapshot))
      .where(eq(householdRecipeVersions.recipeVersionId, current.recipeVersionId))
      .run();
    return;
  }

  const original = buildRecipeVersionSnapshot(previous);
  if (current?.versionNumber === 1 && isEmptySnapshot(current.snapshotJson) && original.ingredients.length + original.steps.length > 0) {
    // Opening a recipe before it was parsed used to save an empty version 1.
    await tx.update(householdRecipeVersions)
      .set(toVersionColumns(original))
      .where(eq(householdRecipeVersions.recipeVersionId, current.recipeVersionId))
      .run();
  }
  if (!current) {
    await tx.insert(householdRecipeVersions).values({
      ...toVersionColumns(original),
      householdId, recipeId, versionNumber: 1, note: "Original recipe",
      createdByClerkUserId: clerkUserId, createdAt: previous.createdAt,
    }).run();
  }
  await tx.insert(householdRecipeVersions).values({
    ...toVersionColumns(snapshot),
    householdId, recipeId, versionNumber: (current?.versionNumber ?? 1) + 1, note: null,
    createdByClerkUserId: clerkUserId, createdAt: input.now,
  }).run();
}

function toVersionColumns(snapshot: ReturnType<typeof buildRecipeVersionSnapshot>) {
  return {
    ingredientsJson: JSON.stringify(snapshot.ingredients.map((item) => item.originalText)),
    stepsJson: JSON.stringify(snapshot.steps.map((item) => ({ section: item.section, text: item.text }))),
    snapshotJson: JSON.stringify(snapshot),
  };
}

function isEmptySnapshot(snapshotJson: string) {
  try {
    const { ingredients, steps } = JSON.parse(snapshotJson) as { ingredients?: unknown; steps?: unknown };
    return Array.isArray(ingredients) && Array.isArray(steps) && ingredients.length + steps.length === 0;
  } catch {
    return false;
  }
}

function getSnapshotIngredientLines(snapshotJson: string) {
  try {
    const ingredients = (JSON.parse(snapshotJson) as { ingredients?: Array<{ id?: unknown; originalText?: unknown }> }).ingredients ?? [];
    return new Map(ingredients.flatMap((item) => typeof item.id === "string" && typeof item.originalText === "string" ? [[item.id, item.originalText] as const] : []));
  } catch {
    return new Map<string, string>();
  }
}

export const saveRecipeContentAction = withActionLogging(
  "action.save_recipe_content",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    const versionMode = String(formData.get("versionMode") ?? "").trim();
    const steps = parseRecipeContentItems(formData.get("stepsJson"), isRecipeStepInput);

    if (!recipeId) {
      return { status: "error", message: "Recipe ID is required." };
    }
    if (versionMode !== "update" && versionMode !== "new") {
      return { status: "error", message: "Choose whether to update this version or create a new one." };
    }
    if (!steps) {
      return { status: "error", message: UNREADABLE_CONTENT_MESSAGE };
    }

    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      const now = new Date().toISOString();

      try {
        const recipe = await findEditableRecipe(db, context.householdId, recipeId);
        if (!recipe?.recipeInstructions) {
          return { status: "error", message: "This recipe does not have editable structured content yet." };
        }

        const storedSteps = new Map(recipe.recipeInstructions.steps.map((step) => [step.stepId, step]));
        if (steps.some((step) => !storedSteps.has(step.id) || !step.text.trim())) {
          return { status: "error", message: "One or more instruction edits are invalid." };
        }

        await sqlite.transaction(async (tx) => {
          for (const step of steps) {
            const stored = storedSteps.get(step.id)!;
            const section = step.section?.trim() || null;
            const text = step.text.trim();
            if (stored.section === section && stored.text === text) continue;
            await tx.update(householdRecipeSteps)
              .set({ section, text })
              .where(and(eq(householdRecipeSteps.householdId, context.householdId), eq(householdRecipeSteps.stepId, step.id)))
              .run();
          }
          await tx.update(householdRecipes)
            .set({ updatedAt: now })
            .where(and(eq(householdRecipes.recipeId, recipeId), eq(householdRecipes.householdId, context.householdId)))
            .run();
          await saveRecipeVersion(tx, { context, previous: recipe, versionMode, ingredientsEdited: false, now });
        });
      } finally {
        await sqlite.close();
      }

      revalidateAll(recipePaths(recipeId));
      return {
        status: "success",
        message: versionMode === "new" ? "New recipe version created." : "Updated the current recipe version.",
      };
    } catch (error) {
      return toErrorState(error, "Unable to save the recipe content.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: { recipeId: String(formData.get("recipeId") ?? "").trim() || null },
      result: { stepCount: parseRecipeContentItems(formData.get("stepsJson"), isRecipeStepInput)?.length ?? null },
    }),
  },
);

export const saveRecipeMetadataAction = withActionLogging(
  "action.save_recipe_metadata",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();
    const versionMode = String(formData.get("versionMode") ?? "").trim();
    const hasContent = formData.has("ingredientsJson") || formData.has("stepsJson");
    const ingredients = hasContent ? parseRecipeContentItems(formData.get("ingredientsJson"), isRecipeIngredientInput) : [];
    const steps = hasContent ? parseRecipeContentItems(formData.get("stepsJson"), isRecipeStepInput) : [];

    if (!recipeId) {
      return { status: "error", message: "Recipe ID is required." };
    }
    if (!title) {
      return { status: "error", message: "Title cannot be empty." };
    }
    if (versionMode !== "update" && versionMode !== "new") {
      return { status: "error", message: "Choose whether to save the current version or create a new one." };
    }
    if (!ingredients || !steps) {
      return { status: "error", message: UNREADABLE_CONTENT_MESSAGE };
    }

    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      const now = new Date().toISOString();

      try {
        const recipe = await findEditableRecipe(db, context.householdId, recipeId);
        if (!recipe) {
          return { status: "error", message: "Recipe was not found." };
        }

        const instructions = recipe.recipeInstructions;
        if (!instructions && ingredients.length + steps.length > 0) {
          return { status: "error", message: "This recipe does not have editable structured content yet." };
        }
        const editsContent = hasContent && Boolean(instructions);
        const storedIngredients = new Map((instructions?.ingredients ?? []).map((ingredient) => [ingredient.ingredientId, ingredient]));
        const storedSteps = new Map((instructions?.steps ?? []).map((step) => [step.stepId, step]));
        const ingredientIds = new Set(ingredients.map((ingredient) => ingredient.id));
        const stepIds = new Set(steps.map((step) => step.id));

        if (ingredientIds.size !== ingredients.length || ingredients.some((ingredient) => (!storedIngredients.has(ingredient.id) && !isNewRecipeContentItem(ingredient.id)) || !ingredient.ingredientText?.trim())) {
          return { status: "error", message: "One or more ingredient edits are invalid." };
        }
        if (stepIds.size !== steps.length || steps.some((step) => (!storedSteps.has(step.id) && !isNewRecipeContentItem(step.id)) || !step.text.trim())) {
          return { status: "error", message: "One or more instruction edits are invalid." };
        }

        await sqlite.transaction(async (tx) => {
          let ingredientsEdited = false;
          if (editsContent) {
            ingredientsEdited = await saveIngredientEdits(tx, { householdId: context.householdId, recipeId, ingredients, stored: storedIngredients });
            await saveStepEdits(tx, { householdId: context.householdId, recipeId, steps, stored: storedSteps });
          }
          await tx.update(householdRecipes)
            .set({ title, description: description || null, titleOverridden: true, descriptionOverridden: true, updatedAt: now })
            .where(and(eq(householdRecipes.recipeId, recipeId), eq(householdRecipes.householdId, context.householdId)))
            .run();
          await saveRecipeVersion(tx, { context, previous: recipe, versionMode, ingredientsEdited, now });
        });
      } finally {
        await sqlite.close();
      }

      revalidateAll(recipePaths(recipeId));
      return {
        status: "success",
        message: versionMode === "new" ? "New recipe version created." : "Saved the recipe details.",
      };
    } catch (error) {
      return toErrorState(error, "Unable to save the recipe details.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: { recipeId: String(formData.get("recipeId") ?? "").trim() || null },
      result: {
        hasTitle: String(formData.get("title") ?? "").trim().length > 0,
        hasDescription: String(formData.get("description") ?? "").trim().length > 0,
      },
    }),
  },
);

type StoredIngredient = NonNullable<EditableRecipe["recipeInstructions"]>["ingredients"][number];
type StoredStep = NonNullable<EditableRecipe["recipeInstructions"]>["steps"][number];

async function saveIngredientEdits(tx: DatabaseExecutor, input: {
  householdId: string;
  recipeId: string;
  ingredients: RecipeIngredientInput[];
  stored: Map<string, StoredIngredient>;
}) {
  const { householdId, recipeId, ingredients, stored } = input;
  const submittedIds = new Set(ingredients.map((ingredient) => ingredient.id));
  const deletedIds = [...stored.keys()].filter((id) => !submittedIds.has(id));
  const newRows: Array<typeof householdRecipeIngredients.$inferInsert> = [];
  const measurementChanges: Array<{ ingredientId: string; measurements: RecipeMeasurementInput[] }> = [];
  let edited = deletedIds.length > 0;

  if (deletedIds.length > 0) {
    await tx.delete(householdRecipeIngredientAlternatives).where(inArray(householdRecipeIngredientAlternatives.ingredientId, deletedIds)).run();
    await tx.delete(householdRecipeIngredientMeasurements).where(inArray(householdRecipeIngredientMeasurements.ingredientId, deletedIds)).run();
    await tx.delete(householdRecipeIngredients)
      .where(and(eq(householdRecipeIngredients.householdId, householdId), inArray(householdRecipeIngredients.ingredientId, deletedIds)))
      .run();
  }

  for (const [position, ingredient] of ingredients.entries()) {
    const existing = stored.get(ingredient.id);
    if (existing && isIngredientUnchanged(ingredient, existing)) {
      if (existing.position !== position) {
        await tx.update(householdRecipeIngredients).set({ position }).where(eq(householdRecipeIngredients.ingredientId, existing.ingredientId)).run();
      }
      continue;
    }

    edited = true;
    const { measurements, values } = toStructuredIngredientValues(ingredient, existing);
    if (existing) {
      await tx.update(householdRecipeIngredients).set({ ...values, position }).where(eq(householdRecipeIngredients.ingredientId, existing.ingredientId)).run();
      measurementChanges.push({ ingredientId: existing.ingredientId, measurements });
      continue;
    }
    const ingredientId = crypto.randomUUID();
    newRows.push({ ...values, ingredientId, householdId, recipeId, position, attributesJson: "[]", matchedBy: "manual_entry", normalizationStatus: "needs_review" });
    measurementChanges.push({ ingredientId, measurements });
  }

  if (newRows.length > 0) await tx.insert(householdRecipeIngredients).values(newRows).run();
  await replaceIngredientMeasurements(tx, householdId, recipeId, measurementChanges);
  return edited;
}

async function saveStepEdits(tx: DatabaseExecutor, input: {
  householdId: string;
  recipeId: string;
  steps: RecipeStepInput[];
  stored: Map<string, StoredStep>;
}) {
  const { householdId, recipeId, steps, stored } = input;
  const submittedIds = new Set(steps.map((step) => step.id));
  const deletedIds = [...stored.keys()].filter((id) => !submittedIds.has(id));
  const newRows: Array<typeof householdRecipeSteps.$inferInsert> = [];

  if (deletedIds.length > 0) {
    await tx.delete(householdRecipeSteps)
      .where(and(eq(householdRecipeSteps.householdId, householdId), inArray(householdRecipeSteps.stepId, deletedIds)))
      .run();
  }
  for (const [position, step] of steps.entries()) {
    const existing = stored.get(step.id);
    const section = step.section?.trim() || null;
    const text = step.text.trim();
    if (!existing) {
      newRows.push({ stepId: crypto.randomUUID(), householdId, recipeId, position, section, rawText: text, text });
    } else if (existing.section !== section || existing.text !== text) {
      await tx.update(householdRecipeSteps).set({ section, rawText: text, text, position }).where(eq(householdRecipeSteps.stepId, existing.stepId)).run();
    } else if (existing.position !== position) {
      await tx.update(householdRecipeSteps).set({ position }).where(eq(householdRecipeSteps.stepId, existing.stepId)).run();
    }
  }
  if (newRows.length > 0) await tx.insert(householdRecipeSteps).values(newRows).run();
}

export const saveRecipeFeedbackAction = withActionLogging(
  "action.save_recipe_feedback",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const summary = toOptionalString(formData.get("summary"));
  const note = toOptionalString(formData.get("note"));

  if (!recipeId) {
    return { status: "error", message: "Recipe ID is required." };
  }

  if (!summary && !note) {
    return { status: "error", message: "Add a summary or note before saving recipe guidance." };
  }

  try {
    const context = await requireHouseholdContext();
    const { db, sqlite } = await openDatabase();
    const now = new Date().toISOString();

    try {
      const recipe = await db.query.householdRecipes.findFirst({
        where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, context.householdId)),
        columns: {
          recipeId: true,
        },
        with: {
          feedback: true,
        },
      });

      if (!recipe) {
        return { status: "error", message: "Recipe was not found." };
      }

      if (recipe.feedback) {
        await db.update(householdRecipeFeedback)
          .set({
            summary,
            note,
            updatedByClerkUserId: context.clerkUserId,
            updatedAt: now,
          })
          .where(eq(householdRecipeFeedback.feedbackId, recipe.feedback.feedbackId))
          .run();
      } else {
        await db.insert(householdRecipeFeedback)
          .values({
            householdId: context.householdId,
            recipeId,
            summary,
            note,
            createdByClerkUserId: context.clerkUserId,
            updatedByClerkUserId: context.clerkUserId,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
    } finally {
      await sqlite.close();
    }

    revalidateAll(recipePaths(recipeId));
    return {
      status: "success",
      message: "Saved reusable recipe guidance.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to save recipe guidance.");
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
      },
      result: {
        hasSummary: Boolean(toOptionalString(formData.get("summary"))),
        hasNote: Boolean(toOptionalString(formData.get("note"))),
      },
    }),
  },
);

export const saveExtractionFeedbackAction = withActionLogging(
  "action.save_extraction_feedback",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const extractionId = toOptionalString(formData.get("extractionId"));
  const category = toRecipeExtractionFeedbackCategory(String(formData.get("category") ?? "").trim());
  const note = toOptionalString(formData.get("note"));

  if (!recipeId) {
    return { status: "error", message: "Recipe ID is required." };
  }

  if (!category) {
    return { status: "error", message: "Choose the kind of issue you are reporting." };
  }

  if (!note) {
    return { status: "error", message: "Describe what happened before saving feedback." };
  }

  try {
    const context = await requireHouseholdContext();
    const { db, sqlite } = await openDatabase();
    const now = new Date().toISOString();

    try {
      const recipe = await db.query.householdRecipes.findFirst({
        where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, context.householdId)),
        with: {
          pin: {
            with: {
              recipeExtractions: {
                columns: {
                  extractionId: true,
                },
              },
            },
          },
        },
      });

      if (!recipe) {
        return { status: "error", message: "Recipe was not found." };
      }

      if (extractionId) {
        const allowedExtractionIds = new Set(recipe.pin.recipeExtractions.map((extraction) => extraction.extractionId));
        if (!allowedExtractionIds.has(extractionId)) {
          return { status: "error", message: "That run is no longer available for feedback." };
        }
      }

      await db.insert(householdRecipeExtractionFeedback)
        .values({
          householdId: context.householdId,
          recipeId,
          extractionId,
          category,
          note,
          createdByClerkUserId: context.clerkUserId,
          createdAt: now,
        })
        .run();
    } finally {
      await sqlite.close();
    }

    revalidateAll(recipePaths(recipeId));
    return {
      status: "success",
      message: "Saved run feedback for future parsing reviews.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to save run feedback.");
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
        extractionId: toOptionalString(formData.get("extractionId")),
      },
      result: {
        category: String(formData.get("category") ?? "").trim() || null,
      },
    }),
  },
);

export const createRecipeEventsAction = withActionLogging(
  "action.create_recipe_events",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const recipeId = String(formData.get("recipeId") ?? "").trim();
    const rawDates = String(formData.get("dates") ?? "").trim();

    if (!recipeId) {
      return { status: "error", message: "Recipe ID is required." };
    }

    let dates: string[] = [];

    try {
      const parsed = JSON.parse(rawDates);
      dates = Array.isArray(parsed)
        ? parsed.filter(
            (value): value is string =>
              typeof value === "string" && isValidDayString(value),
          )
        : [];
    } catch {
      return { status: "error", message: "Choose valid dates for this meal." };
    }

    dates = Array.from(new Set(dates)).sort((left, right) =>
      left.localeCompare(right),
    );
    let datesToCreate: string[] = [];

    if (dates.length === 0) {
      return { status: "error", message: "Choose at least one day." };
    }

    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();
      const now = new Date().toISOString();
      let firstReviewEventId: string | null = null;
      let firstReviewDate: string | null = null;

      try {
        const recipe = await db.query.householdRecipes.findFirst({
          where: (table, { and, eq }) =>
            and(
              eq(table.recipeId, recipeId),
              eq(table.householdId, context.householdId),
            ),
          columns: {
            recipeId: true,
            pinId: true,
          },
        });

        if (!recipe) {
          return { status: "error", message: "Recipe was not found." };
        }

        const existingEvents = await db.query.householdRecipeEvents.findMany({
          where: (table, { and, eq, inArray }) =>
            and(
              eq(table.householdId, context.householdId),
              eq(table.recipeId, recipe.recipeId),
              inArray(table.date, dates),
            ),
          columns: {
            date: true,
          },
        });
        const existingDates = new Set(existingEvents.map((event) => event.date));
        datesToCreate = dates.filter((date) => !existingDates.has(date));

        if (datesToCreate.length === 0) {
          return {
            status: "error",
            message:
              dates.length === 1
                ? "This recipe is already on that day."
                : "This recipe is already on all of those days.",
          };
        }

        const today = getTodayDayString(new Date(), context.householdTimeZone);
        const createdEvents = await db.insert(householdRecipeEvents)
          .values(datesToCreate.map((date) => ({
            householdId: context.householdId,
            recipeId: recipe.recipeId,
            date,
            createdByClerkUserId: context.clerkUserId,
            createdAt: now,
            updatedAt: now,
          })))
          .returning();
        firstReviewDate = datesToCreate.find((date) => date <= today) ?? null;
        firstReviewEventId = createdEvents.find((event) => event.date === firstReviewDate)?.eventId ?? null;
      } finally {
        await sqlite.close();
      }

      revalidateAll([...recipePaths(recipeId), "/history"]);

      return {
        status: "success",
        message:
          datesToCreate.length === 1
            ? datesToCreate[0]! > getTodayDayString(new Date(), context.householdTimeZone)
              ? "Planned recipe added to the calendar."
              : "Meal added to history."
            : `Recipe added to ${datesToCreate.length} days.`,
        data: {
          firstEventId: firstReviewEventId,
          firstEventDate: firstReviewDate,
          dayCount: datesToCreate.length,
        },
      };
    } catch (error) {
      return toErrorState(error, "Unable to save these recipe events.");
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
      },
      result: {
        dayCount: parseJsonStringArrayCount(formData.get("dates")),
      },
    }),
  },
);

export const createRecipeReviewAction = withActionLogging(
  "action.create_recipe_review",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const recipeId = String(formData.get("recipeId") ?? "").trim();
  const eventId = String(formData.get("eventId") ?? "").trim() || null;
  const ratingValue = parseRatingValue(formData.get("ratingValue"));
  const eatenOn = toOptionalString(formData.get("eatenOn"));
  const note = toOptionalString(formData.get("note"));
  const submittedImage = formData.get("image");
  const image = submittedImage instanceof File && submittedImage.size > 0 ? submittedImage : null;

  if (!recipeId) {
    return { status: "error", message: "Recipe ID is required." };
  }

  if (ratingValue === null) {
    return { status: "error", message: "Choose a rating between 0 and 5 stars." };
  }

  if (eatenOn && !isValidDayString(eatenOn)) {
    return { status: "error", message: "Choose the date you ate this meal." };
  }

  if (image && !isAcceptedImage(image)) {
    return { status: "error", message: `Use a JPG, PNG, or WebP photo no larger than ${MAX_UPLOAD_LABEL}.` };
  }

  let unusedImageUrl: string | null = null;
  try {
    const context = await requireHouseholdContext();
    const { db, sqlite } = await openDatabase();
    const now = new Date().toISOString();

    try {
      const recipe = await db.query.householdRecipes.findFirst({
        where: (table, { and, eq }) => and(eq(table.recipeId, recipeId), eq(table.householdId, context.householdId)),
        columns: {
          recipeId: true,
          pinId: true,
        },
      });

      if (!recipe) {
        return { status: "error", message: "Recipe was not found." };
      }

      const primaryVersion = await db.query.householdRecipeVersions.findFirst({
        where: (table, { and, eq }) => and(eq(table.recipeId, recipe.recipeId), eq(table.householdId, context.householdId)),
        orderBy: (table, { desc }) => [desc(table.versionNumber)],
        columns: { recipeVersionId: true },
      });

      const linkedEvent = eventId
        ? await db.query.householdRecipeEvents.findFirst({
          where: (table, { and, eq }) => and(eq(table.eventId, eventId), eq(table.householdId, context.householdId)),
        })
        : null;

      if (eventId && !linkedEvent) {
        return { status: "error", message: "Recipe event was not found." };
      }

      if (linkedEvent && linkedEvent.recipeId !== recipe.recipeId) {
        return { status: "error", message: "Recipe event does not match this recipe." };
      }

      if (linkedEvent) {
        const existingEventReview = await db.query.householdRecipeReviews.findFirst({
          where: (table, { and, eq }) => and(eq(table.eventId, linkedEvent.eventId), eq(table.householdId, context.householdId)),
          columns: {
            reviewId: true,
          },
        });

        if (existingEventReview) {
          return { status: "error", message: "This meal already has a review." };
        }
      }

      const eventDate = linkedEvent?.date ?? eatenOn;

      if (eventDate && eventDate > getTodayDayString(new Date(), context.householdTimeZone)) {
        return { status: "error", message: "Planned recipes cannot be reviewed yet." };
      }

      const imageUrl = image ? await uploadImage(image, `reviews/${context.householdId}/review`) : null;
      unusedImageUrl = imageUrl;

      await sqlite.transaction(async (tx) => {
        const resolvedEventId = linkedEvent?.eventId ?? (eatenOn
          ? await resolveReviewEvent(tx, { context, recipeId: recipe.recipeId, date: eatenOn, currentEvent: null, now })
          : null);
        await tx.insert(householdRecipeReviews)
          .values({
            householdId: context.householdId,
            recipeId: recipe.recipeId,
            recipeVersionId: primaryVersion?.recipeVersionId ?? null,
            eventId: resolvedEventId,
            reviewedByClerkUserId: context.clerkUserId,
            ratingValue,
            eatenOn: null,
            note,
            imageUrl,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      });
      unusedImageUrl = null;
    } finally {
      await sqlite.close();
    }

    revalidateAll([...recipePaths(recipeId), "/history"]);
    return {
      status: "success",
      message: "Review saved to meal history.",
    };
  } catch (error) {
    return toErrorState(error, "Unable to save this review.");
  } finally {
    await deleteUploadedImage(unusedImageUrl);
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        recipeId: String(formData.get("recipeId") ?? "").trim() || null,
        eventId: String(formData.get("eventId") ?? "").trim() || null,
      },
      result: {
        ratingValue: parseRatingValue(formData.get("ratingValue")),
        hasEatenOn: Boolean(toOptionalString(formData.get("eatenOn"))),
      },
    }),
  },
);

export const updateRecipeReviewAction = withActionLogging(
  "action.update_recipe_review",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const reviewId = String(formData.get("reviewId") ?? "").trim();
  const eventId = String(formData.get("eventId") ?? "").trim() || null;
  const ratingValue = parseRatingValue(formData.get("ratingValue"));
  const eatenOn = toOptionalString(formData.get("eatenOn"));
  const note = toOptionalString(formData.get("note"));
  const submittedImage = formData.get("image");
  const image = submittedImage instanceof File && submittedImage.size > 0 ? submittedImage : null;
  const removeImage = formData.get("removeImage") === "true";

  if (!reviewId) {
    return { status: "error", message: "Review ID is required." };
  }

  if (ratingValue === null) {
    return { status: "error", message: "Choose a rating between 0 and 5 stars." };
  }

  if (eatenOn && !isValidDayString(eatenOn)) {
    return { status: "error", message: "Choose the date you ate this meal." };
  }

  if (image && !isAcceptedImage(image)) {
    return { status: "error", message: `Use a JPG, PNG, or WebP photo no larger than ${MAX_UPLOAD_LABEL}.` };
  }

  let unusedImageUrl: string | null = null;
  try {
    const context = await requireHouseholdContext();
    const { db, sqlite } = await openDatabase();

    try {
      const review = await db.query.householdRecipeReviews.findFirst({
        where: (table, { and, eq }) => and(eq(table.reviewId, reviewId), eq(table.householdId, context.householdId)),
        with: {
          event: true,
        },
      });

      if (!review) {
        return { status: "error", message: "Review was not found." };
      }

      if (!canManageRecipeReview(context, review.reviewedByClerkUserId)) {
        return { status: "error", message: "You do not have permission to edit this review." };
      }

      const requestedEvent = eventId
        ? await db.query.householdRecipeEvents.findFirst({
          where: (table, { and, eq }) => and(eq(table.eventId, eventId), eq(table.householdId, context.householdId)),
          with: { review: { columns: { reviewId: true } } },
        })
        : null;

      if (eventId && !requestedEvent) {
        return { status: "error", message: "Recipe event was not found." };
      }
      if (requestedEvent && requestedEvent.recipeId !== review.recipeId) {
        return { status: "error", message: "Recipe event does not match this recipe." };
      }
      if (requestedEvent?.review && requestedEvent.review.reviewId !== review.reviewId) {
        return { status: "error", message: "This meal already has a review." };
      }

      const currentEvent = requestedEvent ?? review.event;
      const date = formData.has("eatenOn") ? eatenOn : requestedEvent?.date ?? null;

      if (date && date > getTodayDayString(new Date(), context.householdTimeZone)) {
        return { status: "error", message: "Planned recipes cannot be reviewed yet." };
      }

      const uploadedImageUrl = image ? await uploadImage(image, `reviews/${context.householdId}/review`) : null;
      unusedImageUrl = uploadedImageUrl;
      const imageUrl = uploadedImageUrl ?? (removeImage ? null : review.imageUrl);
      const now = new Date().toISOString();

      await sqlite.transaction(async (tx) => {
        const nextEventId = date
          ? await resolveReviewEvent(tx, { context, recipeId: review.recipeId, date, currentEvent, now })
          : null;
        await tx.update(householdRecipeReviews)
          .set({ eventId: nextEventId, ratingValue, eatenOn: null, note, imageUrl, updatedAt: now })
          .where(eq(householdRecipeReviews.reviewId, reviewId))
          .run();
      });
      unusedImageUrl = imageUrl === review.imageUrl ? null : review.imageUrl;

      revalidateAll([...recipePaths(review.recipeId), "/history"]);
      return {
        status: "success",
        message: "Review updated.",
      };
    } finally {
      await sqlite.close();
    }
  } catch (error) {
    return toErrorState(error, "Unable to update this review.");
  } finally {
    await deleteUploadedImage(unusedImageUrl);
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        reviewId: String(formData.get("reviewId") ?? "").trim() || null,
        eventId: String(formData.get("eventId") ?? "").trim() || null,
      },
      result: {
        ratingValue: parseRatingValue(formData.get("ratingValue")),
        hasEatenOn: Boolean(toOptionalString(formData.get("eatenOn"))),
      },
    }),
  },
);

export const deleteRecipeReviewAction = withActionLogging(
  "action.delete_recipe_review",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
  const reviewId = String(formData.get("reviewId") ?? "").trim();

  if (!reviewId) {
    return { status: "error", message: "Review ID is required." };
  }

  let unusedImageUrl: string | null = null;
  try {
    const context = await requireHouseholdContext();
    const { db, sqlite } = await openDatabase();

    try {
      const review = await db.query.householdRecipeReviews.findFirst({
        where: (table, { and, eq }) => and(eq(table.reviewId, reviewId), eq(table.householdId, context.householdId)),
      });

      if (!review) {
        return { status: "error", message: "Review was not found." };
      }

      if (!canManageRecipeReview(context, review.reviewedByClerkUserId)) {
        return { status: "error", message: "You do not have permission to delete this review." };
      }

      await db.delete(householdRecipeReviews).where(eq(householdRecipeReviews.reviewId, reviewId)).run();
      unusedImageUrl = review.imageUrl;

      revalidateAll([...recipePaths(review.recipeId), "/history"]);
      return {
        status: "success",
        message: "Review deleted.",
      };
    } finally {
      await sqlite.close();
    }
  } catch (error) {
    return toErrorState(error, "Unable to delete this review.");
  } finally {
    await deleteUploadedImage(unusedImageUrl);
  }
},
  {
    getStartData: (_state, formData) => ({
      target: {
        reviewId: String(formData.get("reviewId") ?? "").trim() || null,
      },
    }),
  },
);

export const deleteRecipeEventAction = withActionLogging(
  "action.delete_recipe_event",
  async (_: ActionState, formData: FormData): Promise<ActionState> => {
    const eventId = String(formData.get("eventId") ?? "").trim();

    if (!eventId) {
      return { status: "error", message: "Event ID is required." };
    }

    let unusedImageUrl: string | null = null;
    try {
      const context = await requireHouseholdContext();
      const { db, sqlite } = await openDatabase();

      try {
        const event = await db.query.householdRecipeEvents.findFirst({
          where: (table, { and, eq }) =>
            and(
              eq(table.eventId, eventId),
              eq(table.householdId, context.householdId),
            ),
          with: {
            review: true,
          },
        });

        if (!event) {
          return { status: "error", message: "Meal history entry was not found." };
        }

        if (!canManageRecipeEvent(context, event.createdByClerkUserId, event.review)) {
          return {
            status: "error",
            message: "You do not have permission to remove this meal history entry.",
          };
        }

        await sqlite.transaction(async (tx) => {
          if (event.review) {
            await tx.delete(householdRecipeReviews)
              .where(eq(householdRecipeReviews.reviewId, event.review.reviewId))
              .run();
          }
          await tx.delete(householdRecipeEvents)
            .where(eq(householdRecipeEvents.eventId, eventId))
            .run();
        });
        unusedImageUrl = event.review?.imageUrl ?? null;

        revalidateAll([...recipePaths(event.recipeId), "/history"]);
        return {
          status: "success",
          message: "Meal history entry removed.",
        };
      } finally {
        await sqlite.close();
      }
    } catch (error) {
      return toErrorState(error, "Unable to remove this meal history entry.");
    } finally {
      await deleteUploadedImage(unusedImageUrl);
    }
  },
  {
    getStartData: (_state, formData) => ({
      target: {
        eventId: String(formData.get("eventId") ?? "").trim() || null,
      },
    }),
  },
);

type RecipeMeasurementInput = { amountText: string; unit: string };
type RecipeIngredientInput = {
  id: string;
  amountText?: string | null;
  unit?: string | null;
  ingredientText?: string | null;
  notes: string | null;
  measurements?: RecipeMeasurementInput[];
};
type RecipeStepInput = { id: string; section: string | null; text: string };

function toRecipeExtractionFeedbackCategory(value: string): RecipeExtractionFeedbackCategory | null {
  if (
    value === "missing_ingredients" ||
    value === "missing_steps" ||
    value === "wrong_order" ||
    value === "wrong_recipe_selected" ||
    value === "formatting_only" ||
    value === "source_problem" ||
    value === "other"
  ) {
    return value;
  }

  return null;
}

function parseJsonStringArrayCount(value: FormDataEntryValue | null) {
  if (!value) {
    return 0;
  }

  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).length
      : 0;
  } catch {
    return 0;
  }
}

/** Returns null when the field is missing or any item is invalid, so callers never mistake that for a deletion. */
function parseRecipeContentItems<T>(
  value: FormDataEntryValue | null,
  validator: (item: unknown) => item is T,
): T[] | null {
  try {
    const parsed: unknown = JSON.parse(String(value ?? ""));
    return Array.isArray(parsed) && parsed.every(validator) ? parsed : null;
  } catch {
    return null;
  }
}

function isOptionalText(value: unknown) {
  return value === undefined || value === null || typeof value === "string";
}

function isRecipeIngredientInput(value: unknown): value is RecipeIngredientInput {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as Record<string, unknown>;
  return typeof item.id === "string" &&
    (typeof item.notes === "string" || item.notes === null) &&
    isOptionalText(item.amountText) && isOptionalText(item.unit) && isOptionalText(item.ingredientText) &&
    (item.measurements === undefined || (Array.isArray(item.measurements) && item.measurements.every(isRecipeMeasurementInput)));
}

function isRecipeMeasurementInput(value: unknown): value is RecipeMeasurementInput {
  if (!value || typeof value !== "object") return false;
  const measurement = value as Record<string, unknown>;
  return typeof measurement.amountText === "string" && typeof measurement.unit === "string";
}

type StoredQuantity = { amountText: string | null; unit: string | null; measurements: RecipeMeasurementInput[] };

/**
 * A lone amount without a unit ("2 eggs") lives on the ingredient row; anything
 * with a unit lives in the measurements table. Pass `stored`
 * when the form could not show the saved amount, so it is kept unless replaced.
 */
function resolveIngredientQuantity(submitted: RecipeMeasurementInput[], stored?: StoredQuantity) {
  let measurements = submitted
    .map((measurement) => ({ amountText: measurement.amountText.trim(), unit: measurement.unit.trim() }))
    .filter((measurement) => measurement.amountText);
  if (measurements.length === 0 && stored?.amountText?.trim() && stored.measurements.length === 0) {
    measurements = [{ amountText: stored.amountText.trim(), unit: stored.unit?.trim() ?? "" }];
  }

  const hasUnits = measurements.some((measurement) => measurement.unit);
  const amountText = hasUnits ? null : measurements[0]?.amountText ?? null;
  return {
    measurements: hasUnits ? measurements : [],
    amount: {
      amountText,
      ...(amountText ? parseAmountText(amountText) : { amountValue: null, amountMaxValue: null }),
      unit: null,
    },
  };
}

function getSubmittedMeasurements(ingredient: RecipeIngredientInput) {
  if (ingredient.measurements?.length || !ingredient.amountText?.trim()) return ingredient.measurements ?? [];
  return [{ amountText: ingredient.amountText, unit: ingredient.unit ?? "" }];
}

/** The recipe editor cannot show an amount that has no unit and was never read as a number. */
function hasHiddenAmount(stored: StoredIngredient) {
  return stored.measurements.length === 0 && Boolean(stored.amountText?.trim()) && stored.amountValue === null && !stored.unit;
}

function isIngredientUnchanged(ingredient: RecipeIngredientInput, stored: StoredIngredient) {
  const summarize = (measurements: RecipeMeasurementInput[]) => JSON.stringify(measurements.map(({ amountText, unit }) => [amountText.trim(), unit.trim()]));
  const storedQuantity = stored.measurements.length === 0 && stored.amountText ? [{ amountText: stored.amountText, unit: stored.unit ?? "" }] : stored.measurements;
  const submitted = getSubmittedMeasurements(ingredient);
  const quantityUnchanged = summarize(submitted) === summarize(storedQuantity) ||
    (submitted.length === 0 && hasHiddenAmount(stored));
  return quantityUnchanged &&
    ingredient.ingredientText?.trim() === (stored.ingredientText ?? stored.originalText).trim() &&
    (ingredient.notes?.trim() || null) === (stored.notes?.trim() || null);
}

function toStructuredIngredientValues(ingredient: RecipeIngredientInput, stored?: StoredIngredient) {
  const { measurements, amount } = resolveIngredientQuantity(
    getSubmittedMeasurements(ingredient),
    stored && hasHiddenAmount(stored) ? stored : undefined,
  );
  const ingredientText = ingredient.ingredientText?.trim() ?? "";
  const notes = ingredient.notes?.trim() || null;
  const quantityText = amount.amountText ?? formatIngredientMeasurements(measurements.map((measurement) => ({ ...measurement, ...parseAmountText(measurement.amountText) })));
  return {
    measurements,
    values: {
      ...amount,
      originalText: [quantityText, ingredientText].filter(Boolean).join(" ") + (notes ? `, ${notes}` : ""),
      ingredientText,
      notes,
    },
  };
}

async function replaceIngredientMeasurements(
  db: DatabaseExecutor,
  householdId: string,
  recipeId: string,
  changes: Array<{ ingredientId: string; measurements: RecipeMeasurementInput[] }>,
) {
  if (changes.length === 0) return;
  await db.delete(householdRecipeIngredientMeasurements)
    .where(and(
      eq(householdRecipeIngredientMeasurements.recipeId, recipeId),
      inArray(householdRecipeIngredientMeasurements.ingredientId, changes.map((change) => change.ingredientId)),
    ))
    .run();
  const rows = changes.flatMap(({ ingredientId, measurements }) => measurements.map((measurement, index) => ({
    householdId,
    recipeId,
    ingredientId,
    position: index + 1,
    amountText: measurement.amountText,
    ...parseAmountText(measurement.amountText),
    unit: measurement.unit,
  })));
  if (rows.length > 0) await db.insert(householdRecipeIngredientMeasurements).values(rows).run();
}

function isRecipeStepInput(value: unknown): value is RecipeStepInput {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.text === "string" && (typeof item.section === "string" || item.section === null);
}

function isNewRecipeContentItem(id: string) {
  return id.startsWith("new-");
}

async function runRecipeExtraction(formData: FormData, rerun: boolean): Promise<ActionState> {
  const recipeId = String(formData.get("recipeId") ?? "").trim();

  if (!recipeId) {
    return { status: "error", message: "Recipe ID is required." };
  }

  try {
    const { household: context } = await requireOwnerOrAdminSettingsAccess();
    if (!(await getRecipeHouseholdPinId(recipeId))) {
      return { status: "error", message: `Recipe ${recipeId} was not found.` };
    }
    const result = await extractRecipes({ householdId: context.householdId, recipeId, rerun });
    revalidateAll(recipePaths(recipeId));
    return {
      status: "success",
      message: `Processed recipe ${recipeId}. Extracted ${result.extracted}, review ${result.reviewNeeded}, failed ${result.failed}.`,
    };
  } catch (error) {
    return toErrorState(error, `Unable to process recipe ${recipeId}.`);
  }
}

function parseRatingValue(value: FormDataEntryValue | null) {
  const parsed = Number(String(value ?? ""));

  if (!Number.isFinite(parsed)) {
    return null;
  }

  if (parsed < 0 || parsed > 5) {
    return null;
  }

  return Math.round(parsed * 10) === parsed * 10 ? parsed : null;
}

function buildRecipeVersionSnapshot(recipe: {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  pin: { title: string | null; description: string | null; dominantColor: string | null; link: string | null; mediaJson: string | null; rawJson: string };
  recipeInstructions: {
    title: string | null; description: string | null; imageUrl: string | null;
    canonicalUrl: string | null; yieldText: string | null; prepTime: string | null; cookTime: string | null; totalTime: string | null;
    ingredients: Array<{ ingredientId: string; originalText: string; amountText: string | null; amountValue: number | null; amountMaxValue: number | null; unit: string | null; ingredientText: string | null; notes: string | null; canonicalIngredientId: string | null; canonicalIngredient: { displayName: string } | null; attributesJson: string | null; normalizationStatus: string; measurements?: Array<{ ingredientMeasurementId: string; amountText: string; amountValue: number | null; amountMaxValue: number | null; unit: string }> }>;
    steps: Array<{ stepId: string; section: string | null; text: string }>;
  } | null;
}) {
  const instructions = recipe.recipeInstructions;
  const imageSources = resolveRecipeImageSources(recipe.imageUrl, instructions?.imageUrl, recipe.pin.mediaJson, recipe.pin.rawJson);
  return {
    title: recipe.title ?? recipe.pin.title ?? instructions?.title ?? "Untitled recipe",
    description: recipe.description ?? recipe.pin.description ?? instructions?.description ?? null,
    imageUrl: imageSources.imageUrl,
    sourceUrl: instructions?.canonicalUrl ?? recipe.pin.link,
    dominantColor: recipe.pin.dominantColor,
    yieldText: instructions?.yieldText ?? null,
    prepTime: instructions?.prepTime ?? null,
    cookTime: instructions?.cookTime ?? null,
    totalTime: instructions?.totalTime ?? null,
    ingredients: (instructions?.ingredients ?? []).map((ingredient) => ({
      id: ingredient.ingredientId, originalText: ingredient.originalText, displayText: ingredient.originalText,
      measurements: (ingredient.measurements ?? []).map((measurement) => ({ id: measurement.ingredientMeasurementId, amountText: measurement.amountText, amountValue: measurement.amountValue, amountMaxValue: measurement.amountMaxValue, unit: measurement.unit })),
      amount: ingredient.amountText, amountValue: ingredient.amountValue, amountMaxValue: ingredient.amountMaxValue,
      unit: ingredient.unit, parsedText: ingredient.ingredientText, notes: ingredient.notes,
      canonicalIngredientId: ingredient.canonicalIngredientId, canonicalName: ingredient.canonicalIngredient?.displayName ?? null,
      attributes: parseStringArray(ingredient.attributesJson),
      normalizationStatus: ingredient.normalizationStatus === "confirmed" ? "confirmed" : ingredient.normalizationStatus === "auto_matched" ? "auto_matched" : "needs_review",
    })),
    steps: (instructions?.steps ?? []).map((step) => ({ id: step.stepId, section: step.section, text: step.text })),
  };
}

function parseCustomRecipeLines(value: FormDataEntryValue | null) {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
      : [];
  } catch {
    return [];
  }
}

/** Finds the meal a dated review belongs to: the current one, a free one that day, the current one moved, or a new one. */
async function resolveReviewEvent(tx: DatabaseExecutor, input: {
  context: { householdId: string; clerkUserId: string; role: "owner" | "member" };
  recipeId: string;
  date: string;
  currentEvent: { eventId: string; date: string; createdByClerkUserId: string | null } | null;
  now: string;
}) {
  const { context, recipeId, date, currentEvent, now } = input;
  if (currentEvent?.date === date) return currentEvent.eventId;

  const sameDayEvents = await tx.query.householdRecipeEvents.findMany({
    where: (table, { and, eq }) => and(eq(table.householdId, context.householdId), eq(table.recipeId, recipeId), eq(table.date, date)),
    columns: { eventId: true },
    with: { review: { columns: { reviewId: true } } },
  });
  const freeEvent = sameDayEvents.find((event) => !event.review);
  if (freeEvent) return freeEvent.eventId;

  if (currentEvent && canManageRecipeEvent(context, currentEvent.createdByClerkUserId, null)) {
    await tx.update(householdRecipeEvents).set({ date, updatedAt: now }).where(eq(householdRecipeEvents.eventId, currentEvent.eventId)).run();
    return currentEvent.eventId;
  }

  const [created] = await tx.insert(householdRecipeEvents)
    .values({ householdId: context.householdId, recipeId, date, createdByClerkUserId: context.clerkUserId, createdAt: now, updatedAt: now })
    .returning();
  return created!.eventId;
}

function canManageRecipeReview(
  context: Awaited<ReturnType<typeof requireHouseholdContext>>,
  reviewedByClerkUserId: string | null,
) {
  return context.role === "owner" || reviewedByClerkUserId === context.clerkUserId;
}

function canManageRecipeEvent(
  context: { role: "owner" | "member"; clerkUserId: string },
  createdByClerkUserId: string | null,
  review: {
    reviewedByClerkUserId: string | null;
  } | null,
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

function isAiProvider(value: string): value is AiProvider {
  return value === "openai" || value === "anthropic" || value === "google" || value === "openrouter";
}
