"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { deleteRecipeReviewAction } from "@/lib/actions/operations";
import { Button } from "@/components/ui/button";

export function ReviewDeleteButton({ reviewId }: { reviewId: string }) {
  const [isPending, startTransition] = useTransition();

  // Awaited here rather than in an effect: a successful delete can unmount this
  // button before an effect would run.
  function remove() {
    if (isPending || !window.confirm("Delete this review?")) return;
    const formData = new FormData();
    formData.set("reviewId", reviewId);
    startTransition(async () => {
      const result = await deleteRecipeReviewAction({ status: "idle", message: "" }, formData);
      if (result.status === "success") toast.success(result.message);
      else toast.error(result.message);
    });
  }

  return (
    <Button type="button" variant="ghost" disabled={isPending} onClick={remove}>
      {isPending ? "Deleting…" : "Delete"}
    </Button>
  );
}
