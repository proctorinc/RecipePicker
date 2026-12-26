"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { deleteRecipeEventAction } from "@/lib/actions/operations";
import { Button } from "@/components/ui/button";

export function HistoryEventDeleteButton({
  eventId,
  onSuccess,
}: {
  eventId: string;
  onSuccess?: () => void;
}) {
  const [isPending, startTransition] = useTransition();

  // Awaited here rather than in an effect: a successful delete can unmount this
  // button before an effect would run.
  function remove() {
    if (isPending || !window.confirm("Remove this meal history entry?")) return;
    const formData = new FormData();
    formData.set("eventId", eventId);
    startTransition(async () => {
      const result = await deleteRecipeEventAction({ status: "idle", message: "" }, formData);
      if (result.status === "success") {
        toast.success(result.message);
        onSuccess?.();
      } else {
        toast.error(result.message);
      }
    });
  }

  return (
    <Button type="button" variant="ghost" size="sm" disabled={isPending} onClick={remove}>
      Remove
    </Button>
  );
}
