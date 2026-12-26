"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { setPinterestAutoSyncEnabledAction } from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";

const initialState: ActionState = {
  status: "idle",
  message: "",
};

export function PinterestAutoSyncToggle({
  enabled,
  disabled,
}: {
  enabled: boolean;
  disabled?: boolean;
}) {
  const switchId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const enabledInputRef = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState(enabled);
  const [state, formAction] = useSafeActionState(
    setPinterestAutoSyncEnabledAction,
    initialState,
  );

  useEffect(() => {
    setChecked(enabled);
  }, [enabled]);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
    } else {
      toast.error(result.message);
      setChecked(enabled);
    }
  });

  return (
    <form
      ref={formRef}
      action={formAction}
    >
      <div className="flex items-center justify-between gap-4">
        <div>
          <label htmlFor={switchId} className="font-semibold">
            Automatic sync
          </label>
          <p className="text-[0.9375rem] text-muted-foreground">
            Keep this kitchen&apos;s Pinterest boards up to date.
          </p>
        </div>
        <input
          ref={enabledInputRef}
          type="hidden"
          name="enabled"
          value={checked ? "true" : "false"}
        />
        <ToggleSwitch
          checked={checked}
          disabled={disabled}
          enabledInputRef={enabledInputRef}
          formRef={formRef}
          id={switchId}
          onCheckedChange={setChecked}
        />
      </div>
    </form>
  );
}

function ToggleSwitch({
  checked,
  disabled,
  enabledInputRef,
  formRef,
  id,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  enabledInputRef: RefObject<HTMLInputElement | null>;
  formRef: RefObject<HTMLFormElement | null>;
  id: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const { pending } = useFormStatus();

  return (
    <div className="flex items-center gap-3">
      {pending ? (
        <Icon icon={Loader2} size="sm" className="animate-spin text-muted-foreground" />
      ) : null}
      <Switch
        id={id}
        checked={checked}
        disabled={pending || disabled}
        aria-label="Toggle Pinterest auto-sync"
        onCheckedChange={(nextChecked) => {
          onCheckedChange(nextChecked);
          if (enabledInputRef.current) {
            enabledInputRef.current.value = nextChecked ? "true" : "false";
          }
          formRef.current?.requestSubmit();
        }}
      />
    </div>
  );
}
