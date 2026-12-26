"use client";

import { useActionState } from "react";
import { toast } from "sonner";

import { publishPersonalRecipeAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { Button } from "@/components/ui/button";
import { submitWithoutReset, useActionResult } from "@/components/use-action-result";

const initialState: ActionState = { status: "idle", message: "" };

export function PublishPersonalRecipe({ recipeId, boards, canPublish }: {
  recipeId: string;
  boards: Array<{ boardId: string; name: string }>;
  canPublish: boolean;
}) {
  const [state, formAction, pending] = useActionState(publishPersonalRecipeAction, initialState);
  useActionResult(state, (result) => {
    if (result.status === "success") toast.success(result.message);
    else toast.error(result.message);
  });
  if (!canPublish || boards.length === 0) return null;
  return <form onSubmit={submitWithoutReset(formAction)} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="recipeId" value={recipeId} />
    <select name="boardId" required aria-label="Pinterest board" className="h-10 rounded-full border border-border bg-background px-4 text-sm">
      <option value="">Choose Pinterest board</option>
      {boards.map((board) => <option key={board.boardId} value={board.boardId}>{board.name}</option>)}
    </select>
    <Button size="sm" disabled={pending}>{pending ? "Publishing…" : "Publish to Pinterest"}</Button>
  </form>;
}
