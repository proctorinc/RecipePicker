"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { ActivityIndicator } from "@/components/activity-indicator";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { type ActionState } from "@/lib/actions/types";

const initialActionState: ActionState = {
  status: "idle",
  message: "",
};

export function ActionForm({
  action,
  fields,
  children,
  buttonVariant,
  buttonSize,
  buttonClassName,
  className,
  confirmMessage,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  fields?: Record<string, string>;
  children: ReactNode;
  buttonVariant?: ButtonProps["variant"];
  buttonSize?: ButtonProps["size"];
  buttonClassName?: string;
  className?: string;
  /** Asks before submitting. Use for destructive or costly actions. */
  confirmMessage?: string;
}) {
  const [state, formAction] = useSafeActionState(action, initialActionState);
  const router = useRouter();

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
      const redirectTo = result.data?.redirectTo;
      if (typeof redirectTo === "string") router.push(redirectTo);
    } else {
      toast.error(result.message);
    }
  });

  return (
    <form
      action={formAction}
      className={className}
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {Object.entries(fields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant={buttonVariant} size={buttonSize} className={buttonClassName}>
        {children}
      </SubmitButton>
    </form>
  );
}

function SubmitButton({
  children,
  variant,
  size,
  className,
}: {
  children: ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant={variant} size={size} className={className} disabled={pending} aria-busy={pending || undefined}>
      {pending ? <ActivityIndicator size="sm" /> : null}
      {children}
    </Button>
  );
}
