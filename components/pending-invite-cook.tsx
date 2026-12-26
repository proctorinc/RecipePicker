"use client";

import { Copy, Link2, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { revokeKitchenInviteAction } from "@/lib/actions/operations";

export function PendingInviteCook({ inviteToken, inviteUrl, expiresAt }: { inviteToken: string; inviteUrl: string; expiresAt: string }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const [expiryLabel, setExpiryLabel] = useState(() => formatExpiry(expiresAt, "UTC"));

  // The browser's time zone is unknown on the server, so switch to it after hydration.
  useEffect(() => setExpiryLabel(formatExpiry(expiresAt)), [expiresAt]);

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      toast.success("Invite link copied to your clipboard.");
    } catch {
      toast.error("Unable to copy the invite link.");
    }
  }

  function revokeInvite() {
    if (!window.confirm("Revoke this invite link? Anyone who has it will no longer be able to join.")) return;
    startTransition(async () => {
      const result = await revokeKitchenInviteAction(inviteToken);
      if (result.status === "success") {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.message);
      }
    });
  }

  return (
    <div className="flex items-center gap-4">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"><Icon icon={Link2} size="md" /></div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Invite link</p>
        <p className="text-sm text-muted-foreground">Expires {expiryLabel}</p>
      </div>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon" onClick={copyInvite} aria-label="Copy invite link"><Icon icon={Copy} size="md" /></Button>
        <Button type="button" variant="ghost" size="icon" onClick={revokeInvite} disabled={isPending} aria-label="Revoke invite link">
          <Icon icon={isPending ? Loader2 : Trash2} size="md" className={isPending ? "animate-spin" : undefined} />
        </Button>
      </div>
    </div>
  );
}

function formatExpiry(value: string, timeZone?: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(value));
}
