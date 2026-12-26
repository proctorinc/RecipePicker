import { NextResponse } from "next/server";

import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { searchCanonicalIngredients } from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export const GET = withRouteLogging(
  "api.ingredients_search",
  async (request: Request) => {
    const params = new URL(request.url).searchParams;
    const items = await searchCanonicalIngredients(params.get("q") ?? "", {
      kind: params.get("kind") === "family" ? "family" : undefined,
    });
    return NextResponse.json({ items });
  },
  {
    onError: (error) => toErrorResponse(error, "Unable to search ingredients."),
  },
);
