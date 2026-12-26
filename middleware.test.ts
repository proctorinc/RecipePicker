import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@clerk/nextjs/server", async () => {
  const { createRouteMatcher } = await vi.importActual<typeof import("@clerk/nextjs/server")>("@clerk/nextjs/server");
  return { createRouteMatcher, clerkMiddleware: (handler: unknown) => handler };
});

import middleware from "@/middleware";

async function isProtected(path: string) {
  const protect = vi.fn();
  const run = middleware as unknown as (auth: { protect: () => void }, request: NextRequest) => Promise<Response>;
  await run({ protect }, new NextRequest(`https://app.example${path}`));
  return protect.mock.calls.length > 0;
}

describe("route protection", () => {
  it.each(["/recipe/abc", "/recipe/new", "/recipes", "/r", "/join/token", "/", "/api/recipes/import"])("protects %s", async (path) => {
    expect(await isProtected(path)).toBe(true);
  });

  it.each(["/r/abc", "/r/abc/v/2", "/sign-in", "/sign-up/verify", "/api/inngest"])("leaves %s public", async (path) => {
    expect(await isProtected(path)).toBe(false);
  });
});
