import { NextResponse } from "next/server";

import { requireHouseholdContext } from "@/lib/server/auth";
import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { MAX_PASTED_TEXT_LENGTH, savePastedRecipe } from "@/lib/server/recipe-import";

export const maxDuration = 60;

export const POST = withRouteLogging("api.recipes.paste", async (
  request: Request,
  { params }: { params: Promise<{ recipeId: string }> },
) => {
  const context = await requireHouseholdContext();
  const { recipeId } = await params;
  const body = await request.json().catch(() => null) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return NextResponse.json({ message: "Paste the recipe text first." }, { status: 400 });
  if (text.length > MAX_PASTED_TEXT_LENGTH) {
    return NextResponse.json({ message: "That is too much text. Paste only the recipe." }, { status: 400 });
  }
  return NextResponse.json(await savePastedRecipe({ householdId: context.householdId, recipeId, text, signal: request.signal }));
}, {
  onError: (error) => toErrorResponse(error, "Unable to read that text."),
});
