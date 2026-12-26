"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { ActionState } from "@/lib/actions/types";

/**
 * Like ActionForm with a confirmation, but it handles the result inside the
 * transition. These actions can remove their own button from the refreshed page,
 * and an unmounted ActionForm would never show its message or redirect.
 */
export function MembershipActionButton({
  action,
  fields,
  confirmMessage,
  children,
  variant,
  size,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  confirmMessage: string;
  children: ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
}) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function submit() {
    if (!window.confirm(confirmMessage)) return;
    startTransition(async () => {
      const formData = new FormData();
      for (const [name, value] of Object.entries(fields)) formData.set(name, value);
      try {
        const result = await action({ status: "idle", message: "" }, formData);
        if (result.status !== "success") {
          toast.error(result.message);
          return;
        }
        toast.success(result.message);
        const redirectTo = result.data?.redirectTo;
        if (typeof redirectTo === "string") router.push(redirectTo);
        router.refresh();
      } catch {
        toast.error("Something went wrong. Please try again.");
      }
    });
  }

  return (
    <Button type="button" variant={variant} size={size} onClick={submit} disabled={isPending}>
      {isPending ? <Icon icon={Loader2} size="sm" className="animate-spin" /> : null}
      {children}
    </Button>
  );
}
