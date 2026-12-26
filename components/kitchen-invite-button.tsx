"use client";

import { Loader2, UserRoundPlus } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { createKitchenInviteLinkAction } from "@/lib/actions/operations";

export function KitchenInviteButton({ kitchenName, inviteUrl }: { kitchenName: string; inviteUrl: string | null }) {
  const [isPending, startTransition] = useTransition();

  async function shareInvite(url: string) {
    const shareData = { title: `Join ${kitchenName} on Recipe Picker`, text: `Join ${kitchenName} on Recipe Picker.`, url };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Invite link copied to your clipboard.");
    } catch {
      toast.error("Unable to share the invite link.");
    }
  }

  function createOrShareInvite() {
    startTransition(async () => {
      if (inviteUrl) return shareInvite(inviteUrl);
      const result = await createKitchenInviteLinkAction();
      if (result.status !== "success" || typeof result.data?.inviteToken !== "string") {
        toast.error(result.message);
        return;
      }
      const url = `${window.location.origin}/join/${encodeURIComponent(result.data.inviteToken)}`;
      toast.success(result.message);
      await shareInvite(url);
    });
  }

  return (
    <Button type="button" onClick={createOrShareInvite} disabled={isPending} aria-label="Share kitchen invite">
      <Icon icon={isPending ? Loader2 : UserRoundPlus} size="sm" className={isPending ? "animate-spin" : undefined} />
      Invite
    </Button>
  );
}
