import { createId } from "@paralleldrive/cuid2";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import {
  APICallError,
  generateObject,
  NoObjectGeneratedError,
  RetryError,
  type JSONValue,
  type ModelMessage,
} from "ai";
import { eq } from "drizzle-orm";
import { z, type ZodTypeAny } from "zod";

import { requireOwnerOrAdminIntegrationAccess } from "@/lib/server/access";
import { openDatabase } from "@/lib/server/database";
import type { DatabaseClient } from "@/src/db/client";
import {
  householdAiConnections,
  type householdAiConnections as householdAiConnectionsTable,
} from "@/lib/server/db";
import { AuthorizationError } from "@/lib/server/errors";
import { logWarn } from "@/lib/server/logger";
import { decryptSecret, encryptSecret } from "@/lib/server/security";

export type AiProvider = "openai" | "anthropic" | "google" | "openrouter";
export type AiConnectionStatus =
  | "not_connected"
  | "active"
  | "test_failed"
  | "invalid";

export type AiModelOption = {
  id: string;
  label: string;
  description: string;
};

export type AiConnectionSummary = {
  status: AiConnectionStatus;
  provider: AiProvider | null;
  providerLabel: string | null;
  model: string | null;
  modelLabel: string | null;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestError: string | null;
  connectedByClerkUserId: string | null;
};

type ConnectionRow = typeof householdAiConnectionsTable.$inferSelect;

export type StoredAiConfig = {
  provider: AiProvider;
  model: string;
  apiKey: string;
};

type StructuredGenerationArgs<TSchema extends ZodTypeAny> = {
  householdId: string;
  prompt: string;
  schema: TSchema;
  signal?: AbortSignal;
  database?: DatabaseClient;
};

export type AiFailureReason =
  | "not_configured"
  | "invalid_key"
  | "quota"
  | "model_unavailable"
  | "timeout"
  | "cancelled"
  | "invalid_output"
  | "provider_error";

type RecipePickerGenerationArgs<TSchema extends ZodTypeAny> = {
  config: StoredAiConfig;
  system: string;
  messages: ModelMessage[];
  schema: TSchema;
  signal?: AbortSignal;
};

const PICKER_TIMEOUT_MS = 20_000;
// Reasoning counts toward this cap, so it is well above the size of a reply.
const PICKER_MAX_OUTPUT_TOKENS = 4_000;
const CONNECTION_TEST_TIMEOUT_MS = 20_000;
// The installed Anthropic SDK does not know the current models and would cap them at 4,096 tokens.
const ANTHROPIC_MAX_OUTPUT_TOKENS = 16_000;

type VideoGenerationArgs<TSchema extends ZodTypeAny> = StructuredGenerationArgs<TSchema> & {
  videoUrl: string;
  mediaType: string;
};

const AI_MODEL_CATALOG: Record<AiProvider, AiModelOption[]> = {
  openai: [
    {
      id: "gpt-6-luna",
      label: "GPT-6 Luna",
      description: "Fast and cost-efficient for everyday parsing and recipe picks.",
    },
    {
      id: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      description: "Higher-quality results when you want extra accuracy.",
    },
  ],
  anthropic: [
    {
      id: "claude-haiku-5-5",
      label: "Claude Haiku 5.5",
      description: "Fast and cost-efficient for everyday parsing and recipe picks.",
    },
    {
      id: "claude-sonnet-5-6",
      label: "Claude Sonnet 5.6",
      description: "Higher-quality reasoning for trickier recipe pages.",
    },
  ],
  google: [
    {
      id: "gemini-3.5-flash-lite",
      label: "Gemini 3.5 Flash-Lite",
      description: "Fast and cost-efficient for everyday parsing and recipe picks.",
    },
    {
      id: "gemini-3.8-flash",
      label: "Gemini 3.8 Flash",
      description: "More capable parsing for harder extractions.",
    },
  ],
  openrouter: [
    {
      id: "openai/gpt-6-luna",
      label: "OpenRouter · GPT-6 Luna",
      description: "Low-cost routed option for everyday parsing and recipe picks.",
    },
    {
      id: "anthropic/claude-sonnet-5.6",
      label: "OpenRouter · Claude Sonnet 5.6",
      description: "Higher-quality routed option for trickier recipe pages.",
    },
  ],
};

/** Saved connections keep the model they were created with, so retired ids are mapped when read. */
const RETIRED_MODEL_REPLACEMENTS: Record<AiProvider, Record<string, string>> = {
  openai: {
    "gpt-4o-mini": "gpt-6-luna",
    "gpt-4.1": "gpt-6.2-sol",
  },
  anthropic: {
    "claude-3-5-sonnet-latest": "claude-sonnet-5-6",
    "claude-3-7-sonnet-latest": "claude-sonnet-5-6",
  },
  google: {
    "gemini-2.5-flash": "gemini-3.5-flash-lite",
    "gemini-2.5-pro": "gemini-3.8-flash",
  },
  openrouter: {
    "openai/gpt-4o-mini": "openai/gpt-6-luna",
    "anthropic/claude-3.5-sonnet": "anthropic/claude-sonnet-5.6",
  },
};

export function resolveCurrentAiModel(provider: AiProvider, model: string) {
  return RETIRED_MODEL_REPLACEMENTS[provider][model] ?? model;
}

const PROVIDER_LABELS: Record<AiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  openrouter: "OpenRouter",
};

const TEST_SCHEMA = z.object({
  ok: z.boolean(),
  provider: z.string(),
  model: z.string(),
});

export function getAiModelCatalog() {
  return AI_MODEL_CATALOG;
}

export async function getHouseholdAiConnectionSummary(
  householdId: string,
): Promise<AiConnectionSummary> {
  const { household, access } = await requireOwnerOrAdminIntegrationAccess();

  if (household.householdId !== householdId && !access.isActualAdmin) {
    throw new AuthorizationError(
      "You do not have permission to view this integration.",
    );
  }

  return readHouseholdAiConnectionSummary(householdId);
}

export async function getHouseholdAiConnectionStatus(
  householdId: string,
  database?: DatabaseClient,
): Promise<AiConnectionStatus> {
  const handle = database ? null : await openDatabase();
  const db = database ?? handle!.db;

  try {
    const connection = await db.query.householdAiConnections.findFirst({
      where: (table, { eq }) => eq(table.householdId, householdId),
      columns: { connectionStatus: true },
    });
    return connection ? toConnectionStatus(connection.connectionStatus) : "not_connected";
  } finally {
    await handle?.sqlite.close();
  }
}

async function readHouseholdAiConnectionSummary(
  householdId: string,
): Promise<AiConnectionSummary> {
  const { db, sqlite } = await openDatabase();

  try {
    const connection = await db.query.householdAiConnections.findFirst({
      where: (table, { eq }) => eq(table.householdId, householdId),
    });

    if (!connection) {
      return {
        status: "not_connected",
        provider: null,
        providerLabel: null,
        model: null,
        modelLabel: null,
        lastTestedAt: null,
        lastTestStatus: null,
        lastTestError: null,
        connectedByClerkUserId: null,
      };
    }

    const provider = isAiProvider(connection.provider) ? connection.provider : null;
    const model = provider
      ? resolveCurrentAiModel(provider, connection.model)
      : connection.model;
    const modelOption = provider ? getModelOption(provider, model) : null;

    return {
      status: toConnectionStatus(connection.connectionStatus),
      provider,
      providerLabel: provider ? PROVIDER_LABELS[provider] : connection.provider,
      model,
      modelLabel: modelOption?.label ?? model,
      lastTestedAt: connection.lastTestedAt,
      lastTestStatus: connection.lastTestStatus,
      lastTestError: connection.lastTestError,
      connectedByClerkUserId: connection.connectedByClerkUserId,
    };
  } finally {
    await sqlite.close();
  }
}

export async function upsertHouseholdAiConnection(args: {
  householdId: string;
  connectedByClerkUserId: string;
  provider: AiProvider;
  model: string;
  apiKey: string;
  connectionStatus: Exclude<AiConnectionStatus, "not_connected">;
  lastTestStatus: string;
  lastTestError: string | null;
}) {
  validateProviderModel(args.provider, args.model);

  const { db, sqlite } = await openDatabase();

  try {
    const now = new Date().toISOString();
    const values = {
      aiConnectionId: `ai:${args.householdId}`,
      householdId: args.householdId,
      provider: args.provider,
      model: args.model,
      apiKeyEncrypted: encryptSecret(args.apiKey),
      connectedByClerkUserId: args.connectedByClerkUserId,
      connectionStatus: args.connectionStatus,
      lastTestedAt: now,
      lastTestStatus: args.lastTestStatus,
      lastTestError: args.lastTestError,
      createdAt: now,
      updatedAt: now,
    } satisfies ConnectionRow;

    await db.insert(householdAiConnections)
      .values(values)
      .onConflictDoUpdate({
        target: [householdAiConnections.householdId],
        set: {
          provider: values.provider,
          model: values.model,
          apiKeyEncrypted: values.apiKeyEncrypted,
          connectedByClerkUserId: values.connectedByClerkUserId,
          connectionStatus: values.connectionStatus,
          lastTestedAt: values.lastTestedAt,
          lastTestStatus: values.lastTestStatus,
          lastTestError: values.lastTestError,
          updatedAt: values.updatedAt,
        },
      })
      .run();
  } finally {
    await sqlite.close();
  }
}

export async function disconnectHouseholdAiConnection(householdId: string) {
  const { db, sqlite } = await openDatabase();

  try {
    await db.delete(householdAiConnections)
      .where(eq(householdAiConnections.householdId, householdId))
      .run();
  } finally {
    await sqlite.close();
  }
}

export async function testHouseholdAiConnection(args: {
  provider: AiProvider;
  model: string;
  apiKey: string;
}) {
  try {
    validateProviderModel(args.provider, args.model);
  } catch (error) {
    return {
      ok: false,
      status: "invalid" as const,
      error: error instanceof Error ? error.message : "The AI provider or model is invalid.",
    };
  }

  try {
    const { object } = await generateObject({
      model: getLanguageModel(args.provider, args.model, args.apiKey),
      ...getProviderCallSettings(args.provider),
      schema: TEST_SCHEMA,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(CONNECTION_TEST_TIMEOUT_MS),
      prompt: [
        "Return a valid object that confirms the connection works.",
        "Set ok to true.",
        `Provider: ${args.provider}`,
        `Model: ${args.model}`,
      ].join("\n"),
    });

    if (!object.ok) {
      return {
        ok: false,
        status: "test_failed" as const,
        error: "The provider returned an unexpected test payload.",
      };
    }

    return {
      ok: true,
      status: "active" as const,
      error: null,
    };
  } catch (error) {
    const reason = logAiFailure("connection_test", args, error);
    return {
      ok: false,
      status: "test_failed" as const,
      error: describeConnectionTestFailure(reason),
    };
  }
}

export async function generateRecipeExtractionWithHouseholdAi<
  TSchema extends ZodTypeAny,
>(args: StructuredGenerationArgs<TSchema>) {
  return generateHouseholdAiObject(args);
}

/**
 * Video input is currently intentionally Gemini-only. The Interactions API can
 * fetch a public direct video URL and considers both video frames and audio.
 */
export async function generateVideoRecipeExtractionWithHouseholdAi<
  TSchema extends ZodTypeAny,
>(args: VideoGenerationArgs<TSchema>): Promise<
  | { object: z.infer<TSchema>; provider: "google" }
  | { object: null; reason: "ai_not_configured" | "video_requires_gemini" | "video_request_failed" }
> {
  const config = await getStoredHouseholdAiConfig(args.householdId, args.database);
  if (!config) return { object: null, reason: "ai_not_configured" };
  if (config.provider !== "google") return { object: null, reason: "video_requires_gemini" };

  try {
    const messages: ModelMessage[] = [{
      role: "user",
      content: [
        { type: "text", text: args.prompt },
        { type: "file", data: new URL(args.videoUrl), mediaType: args.mediaType },
      ],
    }];
    const { object } = await generateObject({
      model: createGoogleGenerativeAI({ apiKey: config.apiKey }).interactions(config.model),
      schema: args.schema,
      messages,
      abortSignal: args.signal,
    });
    return { object: object as z.infer<TSchema>, provider: "google" };
  } catch (error) {
    logAiFailure("video_extraction", config, error, args.signal);
    return { object: null, reason: "video_request_failed" };
  }
}

/** Unlike the parsing helpers, reports why a call failed so the picker can tell the user. */
export async function generateRecipePickerWithHouseholdAi<
  TSchema extends ZodTypeAny,
>({ config, system, messages, schema, signal }: RecipePickerGenerationArgs<TSchema>): Promise<
  | { ok: true; object: z.infer<TSchema> }
  | { ok: false; reason: AiFailureReason }
> {
  const timeout = AbortSignal.timeout(PICKER_TIMEOUT_MS);

  try {
    const { object } = await generateObject({
      model: getLanguageModel(config.provider, config.model, config.apiKey),
      ...getProviderCallSettings(config.provider, { lowEffort: true }),
      schema,
      system,
      messages,
      maxOutputTokens: PICKER_MAX_OUTPUT_TOKENS,
      maxRetries: 1,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return { ok: true, object: object as z.infer<TSchema> };
  } catch (error) {
    return { ok: false, reason: logAiFailure("recipe_picker", config, error, signal) };
  }
}

export async function generateIngredientSuggestionsWithHouseholdAi<
  TSchema extends ZodTypeAny,
>(args: StructuredGenerationArgs<TSchema>) {
  return generateHouseholdAiObject(args);
}

export async function generateIngredientParsesWithHouseholdAi<
  TSchema extends ZodTypeAny,
>(args: StructuredGenerationArgs<TSchema>) {
  return generateHouseholdAiObject(args);
}

export async function getStoredHouseholdAiConfig(
  householdId: string,
  database?: DatabaseClient,
): Promise<StoredAiConfig | null> {
  const handle = database ? null : await openDatabase();
  const db = database ?? handle!.db;

  try {
    const connection = await db.query.householdAiConnections.findFirst({
      where: (table, { eq }) => eq(table.householdId, householdId),
    });

    if (!connection || connection.connectionStatus !== "active") {
      return null;
    }

    if (!isAiProvider(connection.provider)) {
      return null;
    }

    const apiKey = readStoredApiKey(connection.apiKeyEncrypted);
    if (!apiKey) {
      return null;
    }

    return {
      provider: connection.provider,
      model: resolveCurrentAiModel(connection.provider, connection.model),
      apiKey,
    };
  } finally {
    await handle?.sqlite.close();
  }
}

export async function getStoredHouseholdAiKey(householdId: string) {
  const { db, sqlite } = await openDatabase();

  try {
    const connection = await db.query.householdAiConnections.findFirst({
      where: (table, { eq }) => eq(table.householdId, householdId),
      columns: {
        apiKeyEncrypted: true,
      },
    });

    return connection ? readStoredApiKey(connection.apiKeyEncrypted) : null;
  } finally {
    await sqlite.close();
  }
}

async function generateHouseholdAiObject<TSchema extends ZodTypeAny>({
  householdId,
  prompt,
  schema,
  signal,
  database,
}: StructuredGenerationArgs<TSchema>): Promise<z.infer<TSchema> | null> {
  const config = await getStoredHouseholdAiConfig(householdId, database);

  if (!config) {
    return null;
  }

  try {
    const { object } = await generateObject({
      model: getLanguageModel(config.provider, config.model, config.apiKey),
      ...getProviderCallSettings(config.provider),
      schema,
      prompt,
      abortSignal: signal,
    });

    return object as z.infer<TSchema>;
  } catch (error) {
    logAiFailure("structured_generation", config, error, signal);
    return null;
  }
}

function getProviderCallSettings(
  provider: AiProvider,
  options: { lowEffort?: boolean } = {},
): {
  maxOutputTokens?: number;
  providerOptions?: Record<string, Record<string, JSONValue>>;
} {
  switch (provider) {
    case "anthropic":
      return {
        maxOutputTokens: ANTHROPIC_MAX_OUTPUT_TOKENS,
        providerOptions: {
          anthropic: {
            // The SDK's fallback for models it does not know forces a tool call, which current models reject.
            structuredOutputMode: "outputFormat",
            ...(options.lowEffort ? { effort: "low" } : {}),
          },
        },
      };
    case "openai":
      return options.lowEffort
        ? { providerOptions: { openai: { forceReasoning: true, reasoningEffort: "low" } } }
        : {};
    case "google":
      return options.lowEffort
        ? { providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } } }
        : {};
    case "openrouter":
      return {};
  }
}

/** Logs what kind of failure it was, never provider messages, which can echo keys or prompts. */
function logAiFailure(
  feature: string,
  target: { provider: AiProvider; model: string },
  error: unknown,
  signal?: AbortSignal,
): AiFailureReason {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  const statusCode = APICallError.isInstance(cause) ? cause.statusCode ?? null : null;
  const reason = classifyAiFailure(cause, statusCode, signal);

  logWarn("ai.generation_failed", {
    target: { provider: target.provider, model: target.model },
    result: {
      feature,
      reason,
      statusCode,
      errorName: cause instanceof Error ? cause.name : "unknown",
      finishReason: NoObjectGeneratedError.isInstance(cause) ? cause.finishReason ?? null : null,
    },
  });

  return reason;
}

function classifyAiFailure(
  error: unknown,
  statusCode: number | null,
  signal?: AbortSignal,
): AiFailureReason {
  if (signal?.aborted) return "cancelled";
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "timeout";
  }
  if (NoObjectGeneratedError.isInstance(error)) return "invalid_output";
  if (statusCode === 401 || statusCode === 403) return "invalid_key";
  if (statusCode === 402 || statusCode === 429) return "quota";
  if (statusCode === 404) return "model_unavailable";
  return "provider_error";
}

function describeConnectionTestFailure(reason: AiFailureReason) {
  switch (reason) {
    case "invalid_key":
      return "The provider rejected this API key. Check the key and try again.";
    case "quota":
      return "The provider reports no remaining quota or credit for this key.";
    case "model_unavailable":
      return "This API key does not have access to the selected model.";
    case "timeout":
      return "The provider took too long to respond. Try again in a moment.";
    default:
      return "Unable to validate the AI connection. Check the provider, model, and API key, then try again.";
  }
}

/** A key saved under a different encryption key cannot be read; treat it as not connected. */
function readStoredApiKey(encrypted: string) {
  try {
    return decryptSecret(encrypted);
  } catch {
    logWarn("ai.stored_key_unreadable");
    return null;
  }
}

function getLanguageModel(provider: AiProvider, model: string, apiKey: string) {
  switch (provider) {
    case "openai":
      return createOpenAI({ apiKey })(model);
    case "anthropic":
      return createAnthropic({ apiKey })(model);
    case "google":
      return createGoogleGenerativeAI({ apiKey })(model);
    case "openrouter":
      return createOpenAI({
        apiKey,
        baseURL: "https://openrouter.ai/api/v1",
        headers: {
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000",
          "X-Title": "Food Picker",
        },
      }).chat(model);
  }
}

function validateProviderModel(provider: AiProvider, model: string) {
  if (!getModelOption(provider, model)) {
    throw new Error("Choose a supported AI model for the selected provider.");
  }
}

function getModelOption(provider: AiProvider, model: string) {
  return AI_MODEL_CATALOG[provider].find((option) => option.id === model) ?? null;
}

function isAiProvider(value: string): value is AiProvider {
  return value === "openai" || value === "anthropic" || value === "google" || value === "openrouter";
}

function toConnectionStatus(value: string): AiConnectionStatus {
  if (value === "active" || value === "test_failed" || value === "invalid") {
    return value;
  }

  return "invalid";
}
