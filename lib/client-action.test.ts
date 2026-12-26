import { notFound, redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActionState } from "@/lib/actions/types";
import { ACTION_UNREACHABLE_MESSAGE, withActionFailureState } from "@/lib/client-action";

const idle: ActionState = { status: "idle", message: "" };

afterEach(() => vi.restoreAllMocks());

describe("withActionFailureState", () => {
  it("passes arguments and results through", async () => {
    const action = vi.fn(async (_state: ActionState, value: string): Promise<ActionState> => ({ status: "success", message: value }));
    expect(await withActionFailureState(action)(idle, "saved")).toEqual({ status: "success", message: "saved" });
    expect(action).toHaveBeenCalledWith(idle, "saved");
  });

  it("reports a dropped connection as a new error state each time", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const run = withActionFailureState(async () => { throw new TypeError("Failed to fetch"); });
    const first = await run();
    expect(first).toEqual({ status: "error", message: ACTION_UNREACHABLE_MESSAGE });
    expect(await run()).not.toBe(first);
  });

  it("lets redirects and not-found signals through", async () => {
    await expect(withActionFailureState(async () => redirect("/sign-in"))()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    await expect(withActionFailureState(async () => notFound())()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });
});
