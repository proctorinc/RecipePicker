import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

const BARE_LINK = String.raw`(?:www\.|(?:[a-z0-9-]+\.)+[a-z]{2,}/)`;
const STARTS_WITH_BARE_LINK = new RegExp(`^${BARE_LINK}`, "i");
// Commas and semicolons are legal inside a link, so they only separate when another link follows.
const SEPARATORS = new RegExp(String.raw`[\s<>"“”]+|\]\(|[,;|]+(?=https?://|${BARE_LINK})`, "i");
const CLOSING_BRACKETS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/**
 * Finds every link in pasted text, in order and without repeats. Links without
 * a scheme are accepted when they start with "www." or have a path.
 */
export function splitRecipeLinks(text: string): string[] {
  const links = new Map<string, string>();
  for (const part of text.split(SEPARATORS)) {
    const link = readLink(part);
    if (!link) continue;
    const key = normalizeRecipeSourceUrl(link) ?? link;
    if (!links.has(key)) links.set(key, link);
  }
  return [...links.values()];
}

function readLink(part: string) {
  const bare = trimTrailingPunctuation(part.replace(/^[^a-z0-9]+/i, ""));
  if (STARTS_WITH_BARE_LINK.test(bare)) {
    const link = `https://${bare}`;
    return readHostname(link)?.replace(/^www\./, "").includes(".") ? link : null;
  }

  // A malformed link is kept so the server can say what is wrong with it.
  const start = part.search(/https?:\/\/[^\s/]/i);
  return start === -1 ? null : trimTrailingPunctuation(part.slice(start));
}

function readHostname(link: string) {
  try {
    return new URL(link).hostname;
  } catch {
    return null;
  }
}

function trimTrailingPunctuation(value: string) {
  let end = value.length;
  while (end > 0) {
    const last = value[end - 1];
    if (last in CLOSING_BRACKETS) {
      const kept = value.slice(0, end);
      if (kept.split(CLOSING_BRACKETS[last]).length >= kept.split(last).length) break;
    } else if (!".,;:!?'’*…".includes(last)) {
      break;
    }
    end -= 1;
  }
  return value.slice(0, end);
}
