import { NextResponse } from "next/server";

import { requireHouseholdContext } from "@/lib/server/auth";
import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { MAX_IMPORT_URLS, getRecipeImportStatuses, importRecipeUrls } from "@/lib/server/recipe-import";

export const POST = withRouteLogging("api.recipes.import_batch", async (request: Request) => {
  const context = await requireHouseholdContext();
  const body = await request.json().catch(() => null) as { urls?: unknown } | null;
  const urls = Array.isArray(body?.urls) ? body.urls.filter((url): url is string => typeof url === "string" && url.trim() !== "") : [];
  if (urls.length === 0) return NextResponse.json({ message: "Add at least one link." }, { status: 400 });
  if (urls.length > MAX_IMPORT_URLS) {
    return NextResponse.json({ message: `Add up to ${MAX_IMPORT_URLS} links at a time.` }, { status: 400 });
  }

  const outcome = await importRecipeUrls({ householdId: context.householdId, clerkUserId: context.clerkUserId, urls });
  if (!outcome.ok) return NextResponse.json({ message: outcome.message }, { status: 429 });
  return NextResponse.json({ results: outcome.results, queueError: outcome.queueError }, { status: 202 });
}, {
  onError: (error) => toErrorResponse(error, "Unable to import those links."),
});

export const GET = withRouteLogging("api.recipes.import_batch_status", async (request: Request) => {
  const context = await requireHouseholdContext();
  const ids = new URL(request.url).searchParams.get("ids") ?? "";
  const recipeIds = [...new Set(ids.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, MAX_IMPORT_URLS * 4);
  return NextResponse.json({ items: await getRecipeImportStatuses(context.householdId, recipeIds) });
}, {
  onError: (error) => toErrorResponse(error, "Unable to check your imports."),
});
