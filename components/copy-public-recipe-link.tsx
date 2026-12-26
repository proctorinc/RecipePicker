"use client";

import { Check, Share } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PHOTO_BUTTON_CLASS } from "@/components/recipe-hero";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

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
      toast.success("Link copied.");
    } catch {
      toast.error("Unable to share this recipe link.");
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={PHOTO_BUTTON_CLASS}
      aria-label={confirmation ?? "Share recipe"}
      title="Share recipe"
      onClick={shareRecipeUrl}
    >
      <Icon icon={confirmation ? Check : Share} className={confirmation ? "animate-pop" : undefined} />
    </Button>
  );
}
