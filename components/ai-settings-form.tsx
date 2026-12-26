"use client";

import type { FormEvent, ReactNode } from "react";
import { startTransition, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import type { ActionState } from "@/lib/actions/types";

type ModelOption = {
  id: string;
  label: string;
  description: string;
};

type ProviderOption = {
  value: string;
  label: string;
};

const initialActionState: ActionState = {
  status: "idle",
  message: "",
};

export function AiSettingsForm({
  action,
  providerOptions,
  modelCatalog,
  initialProvider,
  initialModel,
  storedKeyProvider,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  providerOptions: ProviderOption[];
  modelCatalog: Record<string, ModelOption[]>;
  initialProvider: string;
  initialModel: string;
  /** The provider the saved key belongs to; any other provider needs its own key. */
  storedKeyProvider: string | null;
}) {
  const [state, formAction, isPending] = useSafeActionState(action, initialActionState);
  const [provider, setProvider] = useState(initialProvider);
  const providerModels = useMemo(() => modelCatalog[provider] ?? [], [modelCatalog, provider]);
  const [model, setModel] = useState(() => {
    if (providerModels.some((option) => option.id === initialModel)) {
      return initialModel;
    }

    return providerModels[0]?.id ?? "";
  });

  const [apiKey, setApiKey] = useState("");
  const canKeepStoredKey = provider === storedKeyProvider;
  const providerLabel =
    providerOptions.find((option) => option.value === provider)?.label ?? "provider";

  useActionResult(state, (result) => {
    if (result.status === "success") {
      setApiKey("");
      toast.success(result.message);
    } else {
      toast.error(result.message);
    }
  });

  useEffect(() => {
    if (!providerModels.some((option) => option.id === model)) {
      setModel(providerModels[0]?.id ?? "");
    }
  }, [model, providerModels]);

  // A form `action` resets the selects to their first option when it finishes, which would
  // pair the typed key with the wrong provider on the next save.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) {
      return;
    }

    const formData = new FormData();
    formData.set("provider", provider);
    formData.set("model", model);
    formData.set("apiKey", apiKey);
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Provider">
          <Select
            name="provider"
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value);
              setApiKey("");
            }}
          >
            {providerOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Model">
          <Select
            name="model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
          >
            {providerModels.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {providerModels.length > 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground">
          {providerModels.find((option) => option.id === model)?.description}
        </p>
      ) : null}

      <Field label="API key">
        <Input
          name="apiKey"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          required={!canKeepStoredKey}
          placeholder={
            canKeepStoredKey
              ? "Leave blank to keep the current API key"
              : `Paste your ${providerLabel} API key`
          }
        />
      </Field>
      {storedKeyProvider && !canKeepStoredKey ? (
        <p className="text-[0.9375rem] text-muted-foreground">
          The saved key belongs to a different provider. Enter a new key for{" "}
          {providerLabel}; it replaces the saved one.
        </p>
      ) : null}

      <div>
        <SubmitButton pending={isPending}>Save and test connection</SubmitButton>
      </div>
    </form>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-2 font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function SubmitButton({
  pending,
  children,
}: {
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <Button type="submit" disabled={pending}>
      {pending ? <Icon icon={Loader2} size="sm" className="animate-spin" /> : null}
      {children}
    </Button>
  );
}
