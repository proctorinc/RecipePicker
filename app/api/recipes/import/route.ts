import { NextResponse } from "next/server";

import { requireHouseholdContext } from "@/lib/server/auth";
import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { extractRecipeWithFallbacks } from "@/lib/server/recipe-parser";
import { assertPublicUrl } from "@/lib/server/safe-fetch";

export const POST = withRouteLogging("api.recipes.import", async (request: Request) => {
  const context = await requireHouseholdContext();
  const body = await request.json().catch(() => null) as { url?: unknown } | null;
  const sourceUrl = typeof body?.url === "string" ? body.url.trim() : "";
  if (!sourceUrl) {
    return NextResponse.json({ message: "Enter a valid recipe URL." }, { status: 400 });
  }

  await assertPublicUrl(sourceUrl);
  const result = await extractRecipeWithFallbacks(sourceUrl, {
    householdId: context.householdId,
  });
  if (!result.recipe) {
    return NextResponse.json({
      message: result.failureReason || "We could not find a structured recipe at that URL.",
    }, { status: 422 });
  }

  return NextResponse.json({
    title: result.recipe.title ?? "",
    description: result.recipe.description ?? "",
    imageUrl: result.recipe.imageUrl ?? "",
    sourceUrl: result.recipe.canonicalUrl ?? sourceUrl,
    yieldText: result.recipe.yieldText ?? "",
    prepTime: result.recipe.prepTime ?? "",
    cookTime: result.recipe.cookTime ?? "",
    totalTime: result.recipe.totalTime ?? "",
    ingredients: result.recipe.ingredients.map((ingredient) => ingredient.originalText),
    steps: result.recipe.steps.map((step) => step.text),
  });
}, {
  onError: (error) => toErrorResponse(error, "Unable to import that recipe."),
});
