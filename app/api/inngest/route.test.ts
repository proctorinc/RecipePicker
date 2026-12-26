import { describe, expect, it, vi } from "vitest";

const { mockServe } = vi.hoisted(() => ({
  mockServe: vi.fn((_options: unknown) => ({
    GET: "get-handler",
    POST: "post-handler",
    PUT: "put-handler",
  })),
}));

vi.mock("inngest/next", () => ({ serve: mockServe }));
vi.mock("@/src/inngest/client", () => ({ inngest: "client" }));
vi.mock("@/src/inngest/functions/recipe-parse", () => ({
  recipeParseJobRunner: "recipe-runner",
  recipeParseJobRecovery: "recipe-recovery",
}));
vi.mock("@/src/inngest/functions/pinterest-sync", () => ({
  pinterestSyncRunner: "pinterest-runner",
  pinterestNightlySyncScheduler: "pinterest-scheduler",
}));

import * as route from "@/app/api/inngest/route";

describe("/api/inngest", () => {
  it("registers the recipe, Pinterest worker, and nightly scheduler", () => {
    expect(route.maxDuration).toBe(300);
    expect(mockServe).toHaveBeenCalledTimes(1);
    expect(mockServe).toHaveBeenCalledWith({
      client: "client",
      functions: ["recipe-runner", "recipe-recovery", "pinterest-runner", "pinterest-scheduler"],
    });
    expect(route.GET).toBe("get-handler");
    expect(route.POST).toBe("post-handler");
    expect(route.PUT).toBe("put-handler");
  });
});
