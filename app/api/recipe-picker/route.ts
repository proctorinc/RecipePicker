import { NextResponse } from "next/server";
import { z } from "zod";

import { requirePremiumSubscription } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { logInfo, toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { RecipePickerError, runRecipePicker } from "@/lib/server/recipe-picker";
import { RECIPE_PICKER_PROMPT_MAX_LENGTH } from "@/types/recipe-picker";

export const maxDuration = 30;

const idSchema = z.string().min(1).max(64);
const requestSchema = z.object({
  prompt: z.string().trim().min(1).max(RECIPE_PICKER_PROMPT_MAX_LENGTH),
  conversationId: idSchema.nullable().optional(),
  currentSetRecipeIds: z.array(idSchema).max(20),
  pinnedRecipeIds: z.array(idSchema).max(20),
  activeRecipeId: idSchema.nullable().optional(),
});

export const POST = withRouteLogging(
  "api.recipe_picker",
  async (request: Request) => {
    const [context] = await Promise.all([
      requireHouseholdContext(),
      requirePremiumSubscription(),
    ]);
    const parsed = requestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ message: "Invalid recipe picker request." }, { status: 400 });
    }

    logInfo("recipe_picker.requested", {
      target: {
        conversationId: parsed.data.conversationId ?? null,
      },
      result: {
        currentSetCount: parsed.data.currentSetRecipeIds.length,
        pinnedCount: parsed.data.pinnedRecipeIds.length,
      },
    });

    try {
      return NextResponse.json(
        await runRecipePicker({
          householdId: context.householdId,
          clerkUserId: context.clerkUserId,
          request: parsed.data,
          signal: request.signal,
        }),
      );
    } catch (error) {
      if (error instanceof RecipePickerError) {
        return NextResponse.json({ message: error.message }, { status: error.status });
      }
      throw error;
    }
  },
  {
    onError: (error) => toErrorResponse(error, "Unable to load recipes for the picker."),
  },
);
