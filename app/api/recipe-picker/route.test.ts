import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthorizationError } from "@/lib/server/errors";

const {
  mockRequireHouseholdContext,
  mockRequirePremiumSubscription,
  mockRunRecipePicker,
} = vi.hoisted(() => ({
  mockRequireHouseholdContext: vi.fn(),
  mockRequirePremiumSubscription: vi.fn(),
  mockRunRecipePicker: vi.fn(),
}));

vi.mock("@/lib/server/auth", () => ({
  requireHouseholdContext: mockRequireHouseholdContext,
}));

vi.mock("@/lib/server/access", () => ({
  requirePremiumSubscription: mockRequirePremiumSubscription,
}));

vi.mock("@/lib/server/recipe-picker", () => ({
  RecipePickerError: class RecipePickerError extends Error {
    constructor(readonly status: number, message: string) {
      super(message);
    }
  },
  runRecipePicker: mockRunRecipePicker,
}));

import { POST } from "@/app/api/recipe-picker/route";
import { RecipePickerError } from "@/lib/server/recipe-picker";

function post(body: object) {
  return POST(
    new Request("http://localhost/api/recipe-picker", {
      method: "POST",
      body: JSON.stringify({ prompt: "Show pasta", currentSetRecipeIds: [], pinnedRecipeIds: [], ...body }),
    }),
  );
}

describe("POST /api/recipe-picker", () => {
  it("returns 403 for authenticated free-tier users", async () => {
    mockRequirePremiumSubscription.mockRejectedValue(
      new AuthorizationError("Premium is required for this action."),
    );
    mockRequireHouseholdContext.mockResolvedValue({
      householdId: "household_1",
      householdName: "Kitchen",
      role: "member",
      clerkUserId: "user_123",
    });

    const request = new Request("http://localhost/api/recipe-picker", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Show pasta",
        currentSetRecipeIds: [],
        pinnedRecipeIds: [],
        activeRecipeId: null,
      }),
      headers: {
        "content-type": "application/json",
      },
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toEqual({
      message: "You do not have permission for this action.",
    });
    expect(mockRunRecipePicker).not.toHaveBeenCalled();
  });

  describe("for premium users", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockRequirePremiumSubscription.mockResolvedValue({});
      mockRequireHouseholdContext.mockResolvedValue({ householdId: "h", clerkUserId: "u" });
    });

    it("rejects oversized input without running the picker", async () => {
      expect((await post({ prompt: "x".repeat(501) })).status).toBe(400);
      expect((await post({ prompt: "  " })).status).toBe(400);
      expect((await post({ currentSetRecipeIds: Array(21).fill("r") })).status).toBe(400);
      expect(mockRunRecipePicker).not.toHaveBeenCalled();
    });

    it("passes through an unknown chat as a 404", async () => {
      mockRunRecipePicker.mockRejectedValue(new RecipePickerError(404, "That chat no longer exists."));
      const response = await post({ conversationId: "missing" });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ message: "That chat no longer exists." });
    });
  });
});
