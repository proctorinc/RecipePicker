"use client";

import { toast } from "sonner";

import { publishPersonalRecipeAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";

const initialState: ActionState = { status: "idle", message: "" };

export function PublishPersonalRecipe({ recipeId, boards, canPublish }: {
  recipeId: string;
  boards: Array<{ boardId: string; name: string }>;
  canPublish: boolean;
}) {
  const [state, formAction, pending] = useSafeActionState(publishPersonalRecipeAction, initialState);
  useActionResult(state, (result) => {
    if (result.status === "success") toast.success(result.message);
    else toast.error(result.message);
  });
  if (!canPublish || boards.length === 0) return null;
  return <Card className="p-5 md:p-6"><form onSubmit={submitWithoutReset(formAction)} className="flex flex-col gap-3 sm:flex-row sm:items-center">
    <input type="hidden" name="recipeId" value={recipeId} />
    <select name="boardId" required aria-label="Pinterest board" className="h-11 min-w-0 flex-1 rounded-full border border-input bg-transparent px-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <option value="">Choose Pinterest board</option>
      {boards.map((board) => <option key={board.boardId} value={board.boardId}>{board.name}</option>)}
    </select>
    <Button disabled={pending}>{pending ? "Publishing…" : "Publish to Pinterest"}</Button>
  </form></Card>;
}
