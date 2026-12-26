"use client";

import type { FormEvent, ReactNode } from "react";
import { startTransition, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
          <select
            name="provider"
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value);
              setApiKey("");
            }}
            className="flex h-12 w-full rounded-full border border-border bg-background/90 px-5 py-3 text-sm shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          >
            {providerOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Model">
          <select
            name="model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            className="flex h-12 w-full rounded-full border border-border bg-background/90 px-5 py-3 text-sm shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          >
            {providerModels.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {providerModels.length > 0 ? (
        <p className="rounded-[20px] bg-secondary/35 px-4 py-3 text-sm text-muted-foreground">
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
        <p className="text-sm text-muted-foreground">
          The saved key belongs to a different provider. Enter a new key for{" "}
          {providerLabel}; it replaces the saved one.
        </p>
      ) : null}

      <div className="flex justify-end">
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
    <label className="grid gap-2 text-sm font-medium text-foreground">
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
    <Button type="submit" variant="default" disabled={pending}>
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      {children}
    </Button>
  );
}
