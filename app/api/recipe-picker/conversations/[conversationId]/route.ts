import { NextResponse } from "next/server";

import { requirePremiumSubscription } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { getRecipePickerConversationState, RecipePickerError } from "@/lib/server/recipe-picker";

export const GET = withRouteLogging(
  "api.recipe_picker_conversations.get",
  async (
    _request: Request,
    { params }: { params: Promise<{ conversationId: string }> },
  ) => {
    const { conversationId } = await params;
    const [context] = await Promise.all([
      requireHouseholdContext(),
      requirePremiumSubscription(),
    ]);

    try {
      return NextResponse.json(
        await getRecipePickerConversationState({
          householdId: context.householdId,
          conversationId,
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
    onError: (error) =>
      toErrorResponse(error, "Unable to load recipe picker conversation."),
  },
);
