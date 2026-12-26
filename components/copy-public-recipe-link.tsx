"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

export function CopyPublicRecipeLink({ url }: { url: string }) {
  const [confirmation, setConfirmation] = useState<"Shared" | "Copied" | null>(null);

  function confirm(label: "Shared" | "Copied") {
    setConfirmation(label);
    window.setTimeout(() => setConfirmation(null), 2_000);
  }

  async function shareRecipeUrl() {
    if (navigator.share) {
      try {
        await navigator.share({ url });
        confirm("Shared");
        return;
      } catch (error) {
        // Closing the native share sheet is not an error that needs UI feedback.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      confirm("Copied");
    } catch {
      toast.error("Unable to share this recipe link.");
    }
  }

  return (
    <Button type="button" variant="secondary" onClick={shareRecipeUrl}>
      {confirmation ? <Check className="size-4" /> : <Share2 className="size-4" />}
      {confirmation ?? "Share"}
    </Button>
  );
}
