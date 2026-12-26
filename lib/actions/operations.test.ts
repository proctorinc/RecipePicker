import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockJoinHouseholdWithInvite,
  mockLeaveHousehold,
  mockRemoveHouseholdMember,
  mockTransferHouseholdOwnership,
  mockAuth,
  mockGetCurrentUserAccess,
  mockRequireHouseholdContext,
  mockRequireHouseholdRole,
  mockRequireOwnerOrAdminSettingsAccess,
  mockGetAiModelCatalog,
  mockGetStoredHouseholdAiKey,
  mockTestHouseholdAiConnection,
  mockUpsertHouseholdAiConnection,
  mockCreateRecipeParseJob,
  mockCancelRecipeParseJob,
  mockMarkRecipeParseJobQueueingFailure,
  mockSendRecipeParseJobRequestedEvent,
} = vi.hoisted(() => ({
  mockJoinHouseholdWithInvite: vi.fn(),
  mockLeaveHousehold: vi.fn(),
  mockRemoveHouseholdMember: vi.fn(),
  mockTransferHouseholdOwnership: vi.fn(),
  mockAuth: vi.fn(),
  mockGetCurrentUserAccess: vi.fn(),
  mockRequireHouseholdContext: vi.fn(),
  mockRequireHouseholdRole: vi.fn(),
  mockRequireOwnerOrAdminSettingsAccess: vi.fn(),
  mockGetAiModelCatalog: vi.fn(),
  mockGetStoredHouseholdAiKey: vi.fn(),
  mockTestHouseholdAiConnection: vi.fn(),
  mockUpsertHouseholdAiConnection: vi.fn(),
  mockCreateRecipeParseJob: vi.fn(),
  mockCancelRecipeParseJob: vi.fn(),
  mockMarkRecipeParseJobQueueingFailure: vi.fn(),
  mockSendRecipeParseJobRequestedEvent: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mockAuth }));

vi.mock("@/lib/server/access", () => ({
  ADMIN_ROLE_OVERRIDE_COOKIE: "food-picker-admin-role-override",
  getCurrentUserAccess: mockGetCurrentUserAccess,
  normalizeRoleOverride: (value: unknown) =>
    value === "admin" || value === "owner" || value === "user" ? value : null,
  requireAdminAccess: vi.fn(),
  requireOwnerOrAdminSettingsAccess: mockRequireOwnerOrAdminSettingsAccess,
  normalizeSubscriptionTier: (value: unknown) =>
    value === "premium" ? "premium" : "free",
  upsertUserSubscriptionTier: vi.fn(),
  canConfigureAi: ({ subscriptionTier, householdRole }: { subscriptionTier: string; householdRole: string }) =>
    subscriptionTier === "premium" && householdRole === "owner",
}));

vi.mock("@/lib/server/auth", () => ({
  joinHouseholdWithInvite: mockJoinHouseholdWithInvite,
  leaveHousehold: mockLeaveHousehold,
  removeHouseholdMember: mockRemoveHouseholdMember,
  transferHouseholdOwnership: mockTransferHouseholdOwnership,
  requireHouseholdContext: mockRequireHouseholdContext,
  requireHouseholdRole: mockRequireHouseholdRole,
}));

vi.mock("@/lib/server/ai-provider", () => ({
  disconnectHouseholdAiConnection: vi.fn(),
  getAiModelCatalog: mockGetAiModelCatalog,
  getStoredHouseholdAiKey: mockGetStoredHouseholdAiKey,
  testHouseholdAiConnection: mockTestHouseholdAiConnection,
  upsertHouseholdAiConnection: mockUpsertHouseholdAiConnection,
}));

vi.mock("@/lib/server/pinterest", () => ({
  disconnectPinterestConnection: vi.fn(),
}));

vi.mock("@/lib/server/queries", () => ({
  getRecipeHouseholdPinId: vi.fn(),
}));

vi.mock("@/lib/server/extract", () => ({
  extractRecipes: vi.fn(),
}));

vi.mock("@/lib/server/recipe-parse-jobs", () => ({
  createRecipeParseJob: mockCreateRecipeParseJob,
  cancelRecipeParseJob: mockCancelRecipeParseJob,
  markRecipeParseJobQueueingFailure: mockMarkRecipeParseJobQueueingFailure,
  resumeRecipeParseJob: vi.fn(),
}));

vi.mock("@/src/inngest/events", () => ({
  sendRecipeParseJobRequestedEvent: mockSendRecipeParseJobRequestedEvent,
}));

vi.mock("@/lib/server/database", () => ({
  openDatabase: vi.fn(),
}));

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");

  return {
    ...actual,
    after: (fn: () => void | Promise<void>) => {
      void fn();
    },
  };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import {
  cancelRecipeParseJobAction,
  disconnectAiConnectionAction,
  joinHouseholdInviteAction,
  leaveKitchenAction,
  removeKitchenCookAction,
  transferKitchenOwnershipAction,
  rerunRecipesAction,
  resumeRecipeParseJobAction,
  saveAiConnectionAction,
  toggleRecipeFlagAction,
} from "@/lib/actions/operations";
import { disconnectHouseholdAiConnection } from "@/lib/server/ai-provider";
import { AuthorizationError } from "@/lib/server/errors";
import { openDatabase } from "@/lib/server/database";
import { resumeRecipeParseJob } from "@/lib/server/recipe-parse-jobs";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireOwnerOrAdminSettingsAccess.mockImplementation(async () => ({ household: await mockRequireHouseholdContext() }));
  mockSendRecipeParseJobRequestedEvent.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("saveAiConnectionAction", () => {
  it("rejects free-tier users before attempting AI configuration", async () => {
    mockGetCurrentUserAccess.mockResolvedValue({
      clerkUserId: "user_123",
      appRole: "user",
      subscriptionTier: "free",
      isAdmin: false,
      isFree: true,
      isPremium: false,
      isUser: true,
    });
    mockRequireHouseholdRole.mockResolvedValue({
      householdId: "household_123",
      householdName: "Test kitchen",
      role: "owner",
      clerkUserId: "user_123",
    });

    const formData = new FormData();
    formData.set("provider", "openai");
    formData.set("model", "gpt-4o-mini");
    formData.set("apiKey", "sk-test");

    const result = await saveAiConnectionAction(
      { status: "idle", message: "" },
      formData,
    );

    expect(result).toEqual({
      status: "error",
      message: "Premium is required to configure the shared AI connection.",
    });
    expect(mockGetAiModelCatalog).not.toHaveBeenCalled();
    expect(mockGetStoredHouseholdAiKey).not.toHaveBeenCalled();
    expect(mockTestHouseholdAiConnection).not.toHaveBeenCalled();
    expect(mockUpsertHouseholdAiConnection).not.toHaveBeenCalled();
  });

  function setUpPremiumOwner(storedProvider: string) {
    mockGetCurrentUserAccess.mockResolvedValue({ subscriptionTier: "premium" });
    mockRequireHouseholdRole.mockResolvedValue({ householdId: "household_123", role: "owner", clerkUserId: "user_123" });
    mockGetAiModelCatalog.mockReturnValue({ openai: [{ id: "model" }], openrouter: [{ id: "model" }] });
    mockGetStoredHouseholdAiKey.mockResolvedValue("stored-key");
    vi.mocked(openDatabase).mockResolvedValue({
      db: { query: { householdAiConnections: { findFirst: vi.fn().mockResolvedValue({ provider: storedProvider }) } } },
      sqlite: { close: vi.fn() },
    } as unknown as Awaited<ReturnType<typeof openDatabase>>);
    const formData = new FormData();
    formData.set("model", "model");
    return formData;
  }

  it("never sends a stored key to a different provider", async () => {
    const formData = setUpPremiumOwner("openai");
    formData.set("provider", "openrouter");

    const result = await saveAiConnectionAction({ status: "idle", message: "" }, formData);

    expect(result).toEqual({ status: "error", message: "Enter an API key to connect this provider." });
    expect(mockTestHouseholdAiConnection).not.toHaveBeenCalled();
  });

  it("keeps the saved connection when the new one fails its test", async () => {
    const formData = setUpPremiumOwner("openai");
    formData.set("provider", "openai");
    mockTestHouseholdAiConnection.mockResolvedValue({ ok: false, status: "test_failed", error: "Bad key." });

    const result = await saveAiConnectionAction({ status: "idle", message: "" }, formData);

    expect(mockTestHouseholdAiConnection).toHaveBeenCalledWith({ provider: "openai", model: "model", apiKey: "stored-key" });
    expect(result.status).toBe("error");
    expect(mockUpsertHouseholdAiConnection).not.toHaveBeenCalled();
  });
});

describe("rerunRecipesAction", () => {
  it("creates a background parse job and returns immediately", async () => {
    mockRequireHouseholdContext.mockResolvedValue({
      householdId: "household_123",
      householdName: "Test kitchen",
      role: "owner",
      clerkUserId: "user_123",
    });
    mockCreateRecipeParseJob.mockResolvedValue({
      ok: true,
      jobId: "job_123",
      workerToken: "worker_token",
      totalRecipes: 2,
      status: "queued",
      createdAt: "2026-06-16T00:00:00.000Z",
    });

    const formData = new FormData();
    formData.set("recipeIds", JSON.stringify(["recipe_1", "recipe_2"]));

    const result = await rerunRecipesAction(
      { status: "idle", message: "" },
      formData,
    );

    expect(result).toEqual({
      status: "success",
      message: "Started a background parse job for 2 recipes.",
    });
    expect(mockCreateRecipeParseJob).toHaveBeenCalledWith({
      householdId: "household_123",
      requestedByClerkUserId: "user_123",
      recipeIds: ["recipe_1", "recipe_2"],
      rerun: true,
      mode: "bulk_rerun_selection",
    });
    expect(mockSendRecipeParseJobRequestedEvent).toHaveBeenCalledWith({
      jobId: "job_123",
      householdId: "household_123",
      trigger: "create",
    });
  });

  it("surfaces active-job conflicts without starting work", async () => {
    mockRequireHouseholdContext.mockResolvedValue({
      householdId: "household_123",
      householdName: "Test kitchen",
      role: "owner",
      clerkUserId: "user_123",
    });
    mockCreateRecipeParseJob.mockResolvedValue({
      ok: false,
      message: "A bulk parse job is already running for this household.",
      activeJobId: "job_existing",
    });

    const formData = new FormData();
    formData.set("recipeIds", JSON.stringify(["recipe_1"]));

    const result = await rerunRecipesAction(
      { status: "idle", message: "" },
      formData,
    );

    expect(result).toEqual({
      status: "error",
      message: "A bulk parse job is already running for this household.",
    });
    expect(mockSendRecipeParseJobRequestedEvent).not.toHaveBeenCalled();
  });
});

describe("toggleRecipeFlagAction", () => {
  function mockFlagDatabase(recipe: {
    isFlagged: boolean;
    recipeInstructions: { ingredients: Array<{ normalizationStatus: string }> } | null;
    pin: { recipeExtractions: Array<{ status: string; lowConfidence: boolean }> };
  } | undefined) {
    const run = vi.fn().mockResolvedValue(undefined);
    const where = vi.fn(() => ({ run }));
    const set = vi.fn(() => ({ where }));
    vi.mocked(openDatabase).mockResolvedValue({
      db: {
        query: {
          householdRecipes: { findFirst: vi.fn().mockResolvedValue(recipe) },
        },
        update: vi.fn(() => ({ set })),
      },
      sqlite: { close: vi.fn().mockResolvedValue(undefined) },
    } as unknown as Awaited<ReturnType<typeof openDatabase>>);
    return { set, run };
  }

  it("flags a household recipe that is not ready", async () => {
    mockRequireHouseholdContext.mockResolvedValue({ householdId: "household_123" });
    const { set, run } = mockFlagDatabase({
      isFlagged: false,
      recipeInstructions: null,
      pin: { recipeExtractions: [{ status: "extraction_failed", lowConfidence: false }] },
    });
    const formData = new FormData();
    formData.set("recipeId", "recipe_1");

    await expect(toggleRecipeFlagAction({ status: "idle", message: "" }, formData)).resolves.toEqual({
      status: "success",
      message: "Recipe flagged for follow-up.",
    });
    expect(set).toHaveBeenCalledWith({ isFlagged: true });
    expect(run).toHaveBeenCalledOnce();
  });

  it("rejects ready recipes without changing their flag", async () => {
    mockRequireHouseholdContext.mockResolvedValue({ householdId: "household_123" });
    const { run } = mockFlagDatabase({
      isFlagged: false,
      recipeInstructions: { ingredients: [] },
      pin: { recipeExtractions: [{ status: "extracted", lowConfidence: false }] },
    });
    const formData = new FormData();
    formData.set("recipeId", "recipe_1");

    await expect(toggleRecipeFlagAction({ status: "idle", message: "" }, formData)).resolves.toEqual({
      status: "error",
      message: "Ready recipes cannot be flagged.",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("removes an existing follow-up flag", async () => {
    mockRequireHouseholdContext.mockResolvedValue({ householdId: "household_123" });
    const { set } = mockFlagDatabase({
      isFlagged: true,
      recipeInstructions: null,
      pin: { recipeExtractions: [{ status: "extraction_failed", lowConfidence: false }] },
    });
    const formData = new FormData();
    formData.set("recipeId", "recipe_1");

    await expect(toggleRecipeFlagAction({ status: "idle", message: "" }, formData)).resolves.toEqual({
      status: "success",
      message: "Recipe flag removed.",
    });
    expect(set).toHaveBeenCalledWith({ isFlagged: false });
  });
});

describe("resumeRecipeParseJobAction", () => {
  it("sends a new Inngest event when a job is resumed", async () => {
    mockRequireHouseholdContext.mockResolvedValue({
      householdId: "household_123",
      householdName: "Test kitchen",
      role: "owner",
      clerkUserId: "user_123",
    });
    vi.mocked(resumeRecipeParseJob).mockResolvedValue({
      ok: true,
      message: "Resume requested. The next parse chunk is starting.",
      workerToken: "worker_token",
    });

    const formData = new FormData();
    formData.set("jobId", "job_123");

    const result = await resumeRecipeParseJobAction(
      { status: "idle", message: "" },
      formData,
    );

    expect(result).toEqual({
      status: "success",
      message: "Resume requested. The next parse chunk is starting.",
    });
    expect(mockSendRecipeParseJobRequestedEvent).toHaveBeenCalledWith({
      jobId: "job_123",
      householdId: "household_123",
      trigger: "resume",
    });
  });
});

describe("cancelRecipeParseJobAction", () => {
  it("returns the immediate cancellation message", async () => {
    mockRequireHouseholdContext.mockResolvedValue({
      householdId: "household_123",
      householdName: "Test kitchen",
      role: "owner",
      clerkUserId: "user_123",
    });
    mockCancelRecipeParseJob.mockResolvedValue({
      ok: true,
      message: "Job cancelled immediately.",
    });

    const formData = new FormData();
    formData.set("jobId", "job_123");

    await expect(cancelRecipeParseJobAction(
      { status: "idle", message: "" },
      formData,
    )).resolves.toEqual({
      status: "success",
      message: "Job cancelled immediately.",
    });
    expect(mockCancelRecipeParseJob).toHaveBeenCalledWith({
      householdId: "household_123",
      jobId: "job_123",
    });
  });
});

describe("disconnectAiConnectionAction", () => {
  it("lets an owner on the free tier remove the key", async () => {
    mockRequireHouseholdRole.mockResolvedValue({ householdId: "household_123", role: "owner", clerkUserId: "user_123" });

    const result = await disconnectAiConnectionAction({ status: "idle", message: "" }, new FormData());

    expect(result.status).toBe("success");
    expect(disconnectHouseholdAiConnection).toHaveBeenCalledWith("household_123");
  });
});

describe("joinHouseholdInviteAction", () => {
  it.each([
    ["joined", "success"],
    ["already_member", "success"],
    ["invalid_invite", "error"],
    ["sole_owner_blocked", "error"],
  ])("maps %s to %s", async (status, expected) => {
    mockAuth.mockResolvedValue({ userId: "user_123" });
    mockJoinHouseholdWithInvite.mockResolvedValue({ status, message: "Message." });
    const formData = new FormData();
    formData.set("inviteToken", "token");

    const result = await joinHouseholdInviteAction({ status: "idle", message: "" }, formData);

    expect(result).toMatchObject({ status: expected, message: "Message." });
    expect(mockJoinHouseholdWithInvite).toHaveBeenCalledWith({ inviteToken: "token", clerkUserId: "user_123" });
  });
});

describe("kitchen membership actions", () => {
  const idle = { status: "idle" as const, message: "" };
  const form = (fields: Record<string, string>) => {
    const formData = new FormData();
    for (const [name, value] of Object.entries(fields)) formData.set(name, value);
    return formData;
  };
  const context = { householdId: "home", clerkUserId: "ann", role: "owner" };

  it("leaves only the kitchen the page showed, then goes home", async () => {
    mockRequireHouseholdContext.mockResolvedValue(context);
    mockLeaveHousehold.mockResolvedValue({ status: "left", message: "Left." });

    expect(await leaveKitchenAction(idle, form({ householdId: "old" }))).toMatchObject({ status: "error" });
    expect(mockLeaveHousehold).not.toHaveBeenCalled();
    expect(await leaveKitchenAction(idle, form({ householdId: "home" }))).toMatchObject({ status: "success", data: { redirectTo: "/" } });

    mockLeaveHousehold.mockResolvedValue({ status: "must_transfer", message: "Transfer first." });
    expect(await leaveKitchenAction(idle, form({ householdId: "home" }))).toEqual({ status: "error", message: "Transfer first." });
  });

  it.each([
    ["transfer", transferKitchenOwnershipAction, mockTransferHouseholdOwnership, "transferred"],
    ["removal", removeKitchenCookAction, mockRemoveHouseholdMember, "removed"],
  ])("requires an owner for a %s and passes the message through", async (_, action, mock, success) => {
    mock.mockReset();
    mockRequireHouseholdRole.mockRejectedValueOnce(new AuthorizationError());
    expect(await action(idle, form({ clerkUserId: "bob" }))).toMatchObject({ status: "error" });
    expect(mock).not.toHaveBeenCalled();

    mockRequireHouseholdRole.mockResolvedValue(context);
    mock.mockResolvedValueOnce({ status: success, message: "Done." }).mockResolvedValueOnce({ status: "target_not_member", message: "Gone." });
    expect(await action(idle, form({ clerkUserId: "bob" }))).toMatchObject({ status: "success", message: "Done." });
    expect(await action(idle, form({ clerkUserId: "bob" }))).toEqual({ status: "error", message: "Gone." });
    expect(mock).toHaveBeenCalledWith({ householdId: "home", clerkUserId: "ann", targetClerkUserId: "bob" });
  });
});

describe("owner-only actions", () => {
  it("does not let a member start a bulk re-parse", async () => {
    mockRequireOwnerOrAdminSettingsAccess.mockRejectedValue(new AuthorizationError());
    const formData = new FormData();
    formData.set("recipeIds", JSON.stringify(["recipe_1"]));

    const result = await rerunRecipesAction({ status: "idle", message: "" }, formData);

    expect(result.status).toBe("error");
    expect(mockCreateRecipeParseJob).not.toHaveBeenCalled();
  });
});
