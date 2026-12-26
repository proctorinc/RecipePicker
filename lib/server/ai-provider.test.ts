import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";
import { z } from "zod";

const { mockGenerateObject, mockLogWarn } = vi.hoisted(() => ({
  mockGenerateObject: vi.fn(),
  mockLogWarn: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateObject: mockGenerateObject,
}));
vi.mock("@/lib/server/access", () => ({ requireOwnerOrAdminIntegrationAccess: vi.fn() }));
vi.mock("@/lib/server/database", () => ({ openDatabase: vi.fn() }));
vi.mock("@/lib/server/logger", () => ({ logWarn: mockLogWarn }));
vi.mock("@/lib/server/security", () => ({
  decryptSecret: (value: string) => {
    if (value === "unreadable") throw new Error("bad key");
    return value;
  },
  encryptSecret: (value: string) => value,
}));

import {
  generateRecipeExtractionWithHouseholdAi,
  generateRecipePickerWithHouseholdAi,
  getAiModelCatalog,
  getStoredHouseholdAiConfig,
  resolveCurrentAiModel,
} from "@/lib/server/ai-provider";
import type { DatabaseClient } from "@/src/db/client";

const schema = z.object({ ok: z.boolean() });

function database(provider: string, model: string, apiKeyEncrypted = "secret-key") {
  return {
    query: {
      householdAiConnections: {
        findFirst: async () => ({ provider, model, apiKeyEncrypted, connectionStatus: "active" }),
      },
    },
  } as unknown as DatabaseClient;
}

const failure = (statusCode: number) =>
  new APICallError({
    message: "Incorrect API key provided: secret-key",
    url: "https://example.com",
    requestBodyValues: { prompt: "private prompt" },
    statusCode,
  });

beforeEach(() => vi.clearAllMocks());

describe("saved connections", () => {
  it("replaces retired models with ones in the catalog", async () => {
    for (const [provider, model] of [
      ["openai", "gpt-4o-mini"], ["openai", "gpt-4.1"],
      ["anthropic", "claude-3-5-sonnet-latest"], ["anthropic", "claude-3-7-sonnet-latest"],
      ["google", "gemini-2.5-flash"], ["google", "gemini-2.5-pro"],
      ["openrouter", "openai/gpt-4o-mini"], ["openrouter", "anthropic/claude-3.5-sonnet"],
    ] as const) {
      const current = resolveCurrentAiModel(provider, model);
      expect(getAiModelCatalog()[provider].map((option) => option.id)).toContain(current);
    }
    expect(await getStoredHouseholdAiConfig("h", database("openai", "gpt-4o-mini"))).toMatchObject({ model: "gpt-6-luna" });
  });

  it("treats an unreadable key as not connected", async () => {
    expect(await getStoredHouseholdAiConfig("h", database("openai", "gpt-6-luna", "unreadable"))).toBeNull();
  });
});

describe("failures", () => {
  it("keeps returning null to parsing and logs no key, prompt or provider message", async () => {
    mockGenerateObject.mockRejectedValue(failure(401));
    const result = await generateRecipeExtractionWithHouseholdAi({
      householdId: "h", prompt: "private prompt", schema, database: database("anthropic", "claude-haiku-5-5"),
    });
    expect(result).toBeNull();
    expect(mockLogWarn).toHaveBeenCalledWith("ai.generation_failed", expect.objectContaining({
      result: expect.objectContaining({ reason: "invalid_key", statusCode: 401 }),
    }));
    expect(JSON.stringify(mockLogWarn.mock.calls)).not.toMatch(/secret-key|private prompt/);
  });

  it("tells the picker why a call failed and applies its limits", async () => {
    mockGenerateObject.mockRejectedValue(failure(429));
    const config = { provider: "openai" as const, model: "gpt-6-luna", apiKey: "k" };
    const args = { config, system: "s", messages: [{ role: "user" as const, content: "hi" }], schema };
    expect(await generateRecipePickerWithHouseholdAi(args)).toEqual({ ok: false, reason: "quota" });
    expect(mockGenerateObject.mock.calls[0][0]).toMatchObject({ maxRetries: 1, maxOutputTokens: 4000 });

    const controller = new AbortController();
    controller.abort();
    mockGenerateObject.mockRejectedValue(new DOMException("Aborted", "AbortError"));
    expect(await generateRecipePickerWithHouseholdAi({ ...args, signal: controller.signal })).toEqual({ ok: false, reason: "cancelled" });
    mockGenerateObject.mockRejectedValue(new DOMException("Timed out", "TimeoutError"));
    expect(await generateRecipePickerWithHouseholdAi(args)).toEqual({ ok: false, reason: "timeout" });
  });
});

it("asks Anthropic for schema output, since current models reject forced tool calls", async () => {
  mockGenerateObject.mockResolvedValue({ object: { ok: true } });
  await generateRecipeExtractionWithHouseholdAi({
    householdId: "h", prompt: "p", schema, database: database("anthropic", "claude-sonnet-5-6"),
  });
  expect(mockGenerateObject.mock.calls[0][0]).toMatchObject({
    maxOutputTokens: 16000,
    providerOptions: { anthropic: { structuredOutputMode: "outputFormat" } },
  });
});
