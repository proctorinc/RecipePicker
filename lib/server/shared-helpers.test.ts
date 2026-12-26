import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDel, mockGetUserList } = vi.hoisted(() => ({ mockDel: vi.fn(), mockGetUserList: vi.fn() }));
vi.mock("@vercel/blob", () => ({ del: mockDel }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: async () => ({ users: { getUserList: mockGetUserList } }) }));

import { toErrorState } from "@/lib/actions/helpers";
import { canOptimizeImage } from "@/lib/image-hosts";
import { toIso8601Duration } from "@/lib/recipe-duration";
import { clearClerkUserCache, getClerkUsersByIds } from "@/lib/server/clerk-users";
import { AuthorizationError, isAuthorizationError, UserFacingError } from "@/lib/server/errors";
import { toErrorResponse } from "@/lib/server/logger";
import { deleteUploadedImage } from "@/lib/server/media";
import { getRequestContext, runWithRequestContext, updateRequestContext } from "@/lib/server/request-context";

beforeEach(() => {
  vi.stubEnv("BLOB_STORE_ID", "store_Abc");
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  mockDel.mockReset();
  mockGetUserList.mockReset();
  clearClerkUserCache();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("error messages", () => {
  it("shows only messages written for people", async () => {
    expect(toErrorState(new UserFacingError("Pinterest must be reconnected with publishing permission."), "Failed.").message)
      .toBe("Pinterest must be reconnected with publishing permission.");
    expect(toErrorState(new Error("SQLITE_CONSTRAINT: requires permission"), "Unable to save.").message).toBe("Unable to save. Please try again.");
    expect(toErrorState(new AuthorizationError("x"), "Failed.").message).toBe("You do not have permission for this action.");
    expect(isAuthorizationError(new Error("requires permission"))).toBe(false);

    const response = toErrorResponse(new UserFacingError("Bad link."), "Failed.");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Bad link." });
  });
});

describe("request context", () => {
  it("keeps the actor set inside an awaited helper", async () => {
    await runWithRequestContext({ requestId: "1", source: "api", name: "test" }, async () => {
      await (async () => {
        await Promise.resolve();
        updateRequestContext({ actor: { clerkUserId: "cook" } });
      })();
      expect(getRequestContext()?.actor?.clerkUserId).toBe("cook");
    });
  });
});

describe("getClerkUsersByIds", () => {
  const user = { id: "a", firstName: "Ada", lastName: "Cook", username: null, imageUrl: "https://img", primaryEmailAddress: { emailAddress: "a@example.com" } };

  it("makes one call, caches it and leaves out unknown users", async () => {
    mockGetUserList.mockResolvedValue({ data: [user] });
    const [first] = await Promise.all([getClerkUsersByIds(["a", "gone", "a"]), getClerkUsersByIds(["a"])]);

    expect(Object.fromEntries(first)).toEqual({ a: { displayName: "Ada Cook", firstName: "Ada", imageUrl: "https://img", email: "a@example.com" } });
    expect(mockGetUserList).toHaveBeenCalledTimes(1);
  });

  it("never throws and retries after a failure", async () => {
    mockGetUserList.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ data: [user] });
    expect((await getClerkUsersByIds(["a"])).size).toBe(0);
    expect((await getClerkUsersByIds(["a"])).size).toBe(1);
  });
});

describe("deleteUploadedImage", () => {
  it("deletes only this app's files and never throws", async () => {
    mockDel.mockRejectedValue(new Error("down"));
    await deleteUploadedImage("https://abc.public.blob.vercel-storage.com/reviews/1.jpg");
    await deleteUploadedImage("https://other.public.blob.vercel-storage.com/reviews/1.jpg");
    await deleteUploadedImage("https://i.pinimg.com/1.jpg");
    await deleteUploadedImage(null);
    expect(mockDel).toHaveBeenCalledTimes(1);
  });
});

describe("canOptimizeImage", () => {
  it("allows only known https hosts", () => {
    expect(canOptimizeImage("https://i.pinimg.com/736x/a.jpg")).toBe(true);
    expect(canOptimizeImage("https://abc.public.blob.vercel-storage.com/a.jpg")).toBe(true);
    for (const src of ["http://i.pinimg.com/a.jpg", "https://food.example/a.jpg", "https://i.pinimg.com.evil.example/a.jpg", "https://a.b.public.blob.vercel-storage.com/a.jpg", "//food.example/a.jpg"]) {
      expect(canOptimizeImage(src)).toBe(false);
    }
  });
});

describe("toIso8601Duration", () => {
  it.each([["15", "PT15M"], ["15 min", "PT15M"], ["1 hr 15 min", "PT1H15M"], ["1h30m", "PT1H30M"], ["1.5 hours", "PT1H30M"], ["1:20", "PT1H20M"], ["pt45m", "PT45M"], ["overnight", null], ["", null]])("reads %s", (value, expected) => {
    expect(toIso8601Duration(value)).toBe(expected);
  });
});
