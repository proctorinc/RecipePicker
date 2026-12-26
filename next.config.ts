import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

import { OPTIMIZED_IMAGE_HOSTS } from "./lib/image-hosts";

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
];

export default function nextConfig(phase: string): NextConfig {
  return {
    // Keep dev output separate so agent-run `next build` jobs do not clobber
    // the live dev server's module graph.
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next",
    serverExternalPackages: ["drizzle-orm", "better-sqlite3", "@libsql/client"],
    experimental: {
      serverActions: {
        bodySizeLimit: "5mb",
      },
    },
    images: {
      remotePatterns: OPTIMIZED_IMAGE_HOSTS.map((hostname) => ({ protocol: "https" as const, hostname })),
      minimumCacheTTL: 60 * 60 * 24 * 31,
      deviceSizes: [640, 828, 1200, 1920],
    },
    async headers() {
      return [{ source: "/:path*", headers: SECURITY_HEADERS }];
    },
  };
}
