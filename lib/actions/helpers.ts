import { revalidatePath } from "next/cache";

import {
  isAuthenticationError,
  isAuthorizationError,
  isUserFacingError,
} from "@/lib/server/errors";
import { logError } from "@/lib/server/logger";

export function toErrorState(error: unknown, fallback: string) {
  if (isAuthenticationError(error)) {
    return { status: "error" as const, message: "Authentication required." };
  }

  if (isAuthorizationError(error)) {
    return {
      status: "error" as const,
      message: "You do not have permission for this action.",
    };
  }

  if (isUserFacingError(error)) {
    return { status: "error" as const, message: error.message };
  }

  logError("action.unexpected_error", error);
  return { status: "error" as const, message: `${fallback} Please try again.` };
}

export function toOptionalString(value: FormDataEntryValue | null): string | null {
  const normalized = String(value ?? "").trim();
  return normalized ? normalized : null;
}

export function recipeScopedPaths(boardId?: string, recipeId?: string) {
  return [
    "/",
    "/tags",
    "/history",
    "/settings",
    "/settings/ai",
    "/settings/admin",
    "/settings/ingredients",
    "/settings/recipes",
    "/settings/members",
    boardId ? `/settings?boardId=${boardId}` : null,
    recipeId ? `/recipe/${recipeId}` : null,
    recipeId ? `/settings/recipes/${recipeId}` : null,
  ].filter(Boolean) as string[];
}

export function revalidateAll(paths: string[]) {
  for (const path of paths) {
    revalidatePath(path);
  }
}
