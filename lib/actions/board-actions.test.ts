import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthorizationError } from "@/lib/server/errors";

const mocks = vi.hoisted(() => ({
  requireAdminAccess: vi.fn(),
  requireHouseholdContext: vi.fn(),
  requireHouseholdRole: vi.fn(),
  requestPinterestSync: vi.fn(),
  saveSubscription: vi.fn(),
}));

vi.mock("@/lib/server/auth", () => ({
  requireHouseholdContext: mocks.requireHouseholdContext,
  requireHouseholdRole: mocks.requireHouseholdRole,
}));
vi.mock("@/lib/server/access", () => ({ requireAdminAccess: mocks.requireAdminAccess }));
vi.mock("@/lib/server/sync", () => ({
  PinterestSyncBusyError: class extends Error {},
  requestPinterestSync: mocks.requestPinterestSync,
  retryPinterestSync: vi.fn(),
  cancelPinterestSync: vi.fn(),
}));
vi.mock("@/lib/server/database", () => ({
  openDatabase: async () => ({
    db: {
      insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ run: mocks.saveSubscription }) }) }),
    },
    sqlite: { close: async () => {} },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { forcePinterestResyncAction, setBoardSyncEnabledAction } from "@/lib/actions/board-actions";
import { PinterestSyncBusyError } from "@/lib/server/sync";

const idle = { status: "idle" as const, message: "" };

function boardForm() {
  const formData = new FormData();
  formData.set("boardId", "board_1");
  formData.set("boardName", "Dinner");
  formData.set("syncEnabled", "true");
  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("setBoardSyncEnabledAction", () => {
  it("blocks non-owners", async () => {
    mocks.requireHouseholdRole.mockRejectedValue(new AuthorizationError("This action requires owner access."));

    expect(await setBoardSyncEnabledAction(idle, boardForm())).toEqual({
      status: "error",
      message: "You do not have permission for this action.",
    });
    expect(mocks.saveSubscription).not.toHaveBeenCalled();
    expect(mocks.requestPinterestSync).not.toHaveBeenCalled();
  });

  it("reports success when the board is saved while another sync is running", async () => {
    mocks.requireHouseholdRole.mockResolvedValue({ householdId: "household", clerkUserId: "user" });
    mocks.requestPinterestSync.mockRejectedValue(new PinterestSyncBusyError());

    const result = await setBoardSyncEnabledAction(idle, boardForm());

    expect(mocks.saveSubscription).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "success", message: expect.stringContaining("next one") });
  });
});

describe("forcePinterestResyncAction", () => {
  it("blocks standard owners from forcing a Pinterest resync", async () => {
    mocks.requireAdminAccess.mockRejectedValue(new AuthorizationError("This page requires admin access."));

    expect(await forcePinterestResyncAction(idle, new FormData())).toEqual({
      status: "error",
      message: "You do not have permission for this action.",
    });
  });
});
