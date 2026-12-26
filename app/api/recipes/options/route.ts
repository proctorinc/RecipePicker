import { NextResponse } from "next/server";

import { toErrorResponse, withRouteLogging } from "@/lib/server/logger";
import { getRecipeOptions } from "@/lib/server/queries";

export const GET = withRouteLogging(
  "api.recipes.options",
  async () => NextResponse.json({ recipes: await getRecipeOptions() }),
  { onError: (error) => toErrorResponse(error, "Unable to load your recipes.") },
);
