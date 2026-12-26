import { clerkClient } from "@clerk/nextjs/server";

import { logWarn } from "@/lib/server/logger";

export type ClerkUserSummary = {
  displayName: string;
  firstName: string | null;
  imageUrl: string | null;
  email: string | null;
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_USERS = 2_000;
const MAX_IDS_PER_REQUEST = 100;

type CacheEntry = { expiresAt: number; user: Promise<ClerkUserSummary | null> };
const cache = new Map<string, CacheEntry>();

/** Looks up users in one Clerk call. Never throws: users that cannot be loaded are absent. */
export async function getClerkUsersByIds(ids: string[]): Promise<Map<string, ClerkUserSummary>> {
  const now = Date.now();
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const missing = uniqueIds.filter((id) => (cache.get(id)?.expiresAt ?? 0) <= now);

  if (cache.size + missing.length > MAX_CACHED_USERS) cache.clear();

  for (let start = 0; start < missing.length; start += MAX_IDS_PER_REQUEST) {
    const batch = missing.slice(start, start + MAX_IDS_PER_REQUEST);
    const request = fetchUsers(batch);
    for (const id of batch) {
      const entry: CacheEntry = {
        expiresAt: now + CACHE_TTL_MS,
        user: request.then((users) => {
          if (!users && cache.get(id) === entry) cache.delete(id);
          return users?.get(id) ?? null;
        }),
      };
      cache.set(id, entry);
    }
  }

  const found = await Promise.all(
    uniqueIds.map(async (id) => [id, (await cache.get(id)?.user) ?? null] as const),
  );
  return new Map(found.filter((entry): entry is [string, ClerkUserSummary] => entry[1] !== null));
}

export function clearClerkUserCache() {
  cache.clear();
}

async function fetchUsers(ids: string[]): Promise<Map<string, ClerkUserSummary> | null> {
  try {
    const client = await clerkClient();
    const { data } = await client.users.getUserList({ userId: ids, limit: ids.length });
    return new Map(data.map((user) => [user.id, {
      displayName: [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.username?.trim() || "Kitchen cook",
      firstName: user.firstName ?? null,
      imageUrl: user.imageUrl ?? null,
      email: user.primaryEmailAddress?.emailAddress ?? null,
    }]));
  } catch (error) {
    logWarn("clerk.user_lookup_failed", {
      result: { userCount: ids.length, reason: error instanceof Error ? error.name : "UnknownError" },
    });
    return null;
  }
}
