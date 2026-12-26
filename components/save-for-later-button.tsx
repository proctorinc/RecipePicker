"use client";

import { useOptimistic, useRef, useTransition } from "react";
import { Bookmark } from "lucide-react";
import { toast } from "sonner";

import { PHOTO_BUTTON_CLASS } from "@/components/recipe-hero";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { toggleSaveForLaterAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";

const initialState: ActionState = { status: "idle", message: "" };

export function SaveForLaterButton({
  recipeId,
  initiallySaved,
}: {
  recipeId: string;
  initiallySaved: boolean;
}) {
  const [state, toggleSaveForLater] = useSafeActionState(toggleSaveForLaterAction, initialState);
  const [isSaved, setOptimisticSaved] = useOptimistic(initiallySaved);
  const [, startTransition] = useTransition();
  const isTogglingRef = useRef(false);

  useActionResult(state, (result) => {
    isTogglingRef.current = false;
    if (result.status === "success") toast.success(result.message);
    else toast.error(result.message);
  });

  function toggle() {
    if (isTogglingRef.current) return;

    isTogglingRef.current = true;
    const formData = new FormData();
    formData.set("recipeId", recipeId);
    startTransition(() => {
      setOptimisticSaved(!isSaved);
      toggleSaveForLater(formData);
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={PHOTO_BUTTON_CLASS}
      aria-label={isSaved ? "Remove from Saved for later" : "Save recipe for later"}
      aria-pressed={isSaved}
      title={isSaved ? "Remove from Saved for later" : "Save recipe for later"}
      onClick={toggle}
    >
      <Icon icon={Bookmark} size="md" className={isSaved ? "animate-pop fill-current" : undefined} />
    </Button>
  );
}
