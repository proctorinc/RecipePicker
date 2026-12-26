import { notFound } from "next/navigation";

import { AiSettingsForm } from "@/components/ai-settings-form";
import { ActionForm } from "@/components/action-form";
import { PageIntro } from "@/components/page-shell";
import { Fact, FactList, Notice, SettingsPanel } from "@/components/settings-panel";
import { Badge } from "@/components/ui/badge";
import {
  disconnectAiConnectionAction,
  saveAiConnectionAction,
} from "@/lib/actions/operations";
import {
  canConfigureAi,
  requireOwnerOrAdminIntegrationAccess,
} from "@/lib/server/access";
import {
  getAiModelCatalog,
  getHouseholdAiConnectionSummary,
  type AiProvider,
  type AiConnectionStatus,
} from "@/lib/server/ai-provider";
import { isAuthorizationError } from "@/lib/server/errors";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function AiSettingsPage() {
  let integrationAccess: Awaited<
    ReturnType<typeof requireOwnerOrAdminIntegrationAccess>
  >;

  try {
    integrationAccess = await requireOwnerOrAdminIntegrationAccess();
  } catch (error) {
    if (isAuthorizationError(error)) {
      notFound();
    }

    throw error;
  }

  const { household: context, access: appAccess } = integrationAccess;

  const [modelCatalog, connection] = await Promise.all([
    Promise.resolve(getAiModelCatalog()),
    getHouseholdAiConnectionSummary(context.householdId),
  ]);
  const providerOptions = (Object.keys(modelCatalog) as AiProvider[]).map(
    (value) => ({
      value,
      label: providerLabel(value),
    }),
  );
  const initialProvider: AiProvider =
    connection.provider ?? providerOptions[0]?.value ?? "openai";
  const initialModel =
    connection.model &&
    modelCatalog[initialProvider]?.some(
      (option) => option.id === connection.model,
    )
      ? connection.model
      : (modelCatalog[initialProvider]?.[0]?.id ?? "");
  const canEditAi = canConfigureAi({
    subscriptionTier: appAccess.subscriptionTier,
    householdRole: context.role,
  });
  const showConnectionForm = canEditAi && connection.status !== "active";

  return (
    <>
      <PageIntro title="AI" description="Reads recipes from the web and tidies up ingredients for the whole kitchen." />

      <SettingsPanel title="Connection" order={1}>
        <FactList>
          <Fact label="Status">
            <Badge variant={connectionTone(connection.status)}>
              {formatConnectionStatus(connection.status)}
            </Badge>
          </Fact>
          {connection.providerLabel ? <Fact label="Provider">{connection.providerLabel}</Fact> : null}
          {connection.modelLabel ? <Fact label="Model">{connection.modelLabel}</Fact> : null}
          <Fact label="Last test">
            {connection.lastTestedAt
              ? `${formatDate(connection.lastTestedAt)}${connection.lastTestStatus ? ` · ${connection.lastTestStatus.replaceAll("_", " ")}` : ""}`
              : "Not tested yet"}
          </Fact>
        </FactList>
        {connection.lastTestError ? (
          <Notice tone="destructive" className="mt-2">{connection.lastTestError}</Notice>
        ) : null}
        {!appAccess.isPremium ? (
          <Notice className="mt-2">Changing the AI connection needs Premium.</Notice>
        ) : context.role !== "owner" ? (
          <Notice className="mt-2">Only kitchen owners can change the AI connection.</Notice>
        ) : null}
        {canEditAi && connection.status === "active" ? (
          <p className="mt-2 text-[0.9375rem] text-muted-foreground">
            To use a different provider or model, disconnect this one first.
          </p>
        ) : null}
        {context.role === "owner" && connection.status !== "not_connected" ? (
          <ActionForm
            action={disconnectAiConnectionAction}
            buttonVariant="secondary"
            className="mt-4"
            confirmMessage="Disconnect the kitchen AI? The saved API key will be deleted, and AI features stop until a new key is added."
          >
            {canEditAi && connection.status === "active"
              ? "Disconnect and reconnect"
              : "Disconnect"}
          </ActionForm>
        ) : null}
      </SettingsPanel>

      {showConnectionForm ? (
        <SettingsPanel title="Connect a provider" order={2}>
          <AiSettingsForm
            action={saveAiConnectionAction}
            providerOptions={providerOptions}
            modelCatalog={modelCatalog}
            initialProvider={initialProvider}
            initialModel={initialModel}
            storedKeyProvider={connection.provider}
          />
        </SettingsPanel>
      ) : null}
    </>
  );
}

function formatConnectionStatus(status: AiConnectionStatus) {
  switch (status) {
    case "active":
      return "Connected";
    case "test_failed":
      return "Test failed";
    case "invalid":
      return "Invalid";
    case "not_connected":
      return "Not connected";
  }
}

function connectionTone(
  status: AiConnectionStatus,
): "success" | "secondary" | "destructive" | "warning" | "outline" {
  switch (status) {
    case "active":
      return "success";
    case "test_failed":
    case "invalid":
      return "destructive";
    case "not_connected":
      return "outline";
  }
}

function providerLabel(provider: string) {
  switch (provider) {
    case "openai":
      return "OpenAI";
    case "anthropic":
      return "Anthropic";
    case "google":
      return "Google";
    case "openrouter":
      return "OpenRouter";
    default:
      return provider;
  }
}
