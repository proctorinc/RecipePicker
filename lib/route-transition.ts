/** Long enough to absorb a double click, short enough to retry a navigation that stalled. */
export const REPEAT_CLICK_BLOCK_MS = 1_500;

export type PendingNavigation = { href: string; startedAt: number };

export function isRepeatNavigation(pending: PendingNavigation | null, href: string, now = Date.now()) {
  return pending?.href === href && now - pending.startedAt < REPEAT_CLICK_BLOCK_MS;
}
