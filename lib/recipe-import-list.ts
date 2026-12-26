/** The number of links or recipe ids the import API takes in one request. */
export const IMPORT_BATCH_SIZE = 25;
const MAX_SAVED_ITEMS = 100;

export type RecipeImportResult = {
  url: string;
  status: "queued" | "duplicate" | "invalid";
  recipeId: string | null;
  message: string | null;
};

export type RecipeImportUpdate = {
  recipeId: string;
  title: string | null;
  sourceUrl: string | null;
  status: "importing" | "ready" | "needs_review" | "failed";
  canPaste: boolean;
  message: string | null;
};

export type RecipeImportItem = {
  recipeId: string;
  url: string;
  title: string | null;
  status: RecipeImportUpdate["status"] | "duplicate";
  canPaste: boolean;
  message: string | null;
};

export function toBatches<Value>(values: Value[]) {
  const batches: Value[][] = [];
  for (let start = 0; start < values.length; start += IMPORT_BATCH_SIZE) {
    batches.push(values.slice(start, start + IMPORT_BATCH_SIZE));
  }
  return batches;
}

/** Puts new imports first. A link that is already listed keeps its row and status. */
export function addImportResults(items: RecipeImportItem[], results: RecipeImportResult[]) {
  const added = new Map<string, RecipeImportItem>();
  for (const { recipeId, status, url, message } of results) {
    if (!recipeId || status === "invalid" || added.has(recipeId)) continue;
    const listed = items.find((item) => item.recipeId === recipeId);
    added.set(recipeId, status === "duplicate" && listed
      ? listed
      : { recipeId, url, title: null, status: status === "queued" ? "importing" : "duplicate", canPaste: false, message });
  }
  return [...added.values(), ...items.filter((item) => !added.has(item.recipeId))];
}

/** Applies a poll. A requested recipe the server no longer knows about stops importing. */
export function applyImportUpdates(items: RecipeImportItem[], requestedIds: string[], updates: RecipeImportUpdate[]) {
  return items.map((item): RecipeImportItem => {
    if (item.status !== "importing" || !requestedIds.includes(item.recipeId)) return item;
    const update = updates.find((candidate) => candidate.recipeId === item.recipeId);
    if (!update) return { ...item, status: "failed", canPaste: false, message: "This recipe is no longer in your library." };
    return {
      ...item,
      url: item.url || update.sourceUrl || "",
      title: update.title,
      status: update.status,
      canPaste: update.canPaste,
      message: update.message,
    };
  });
}

/** Only ids and links are saved; the current status is fetched again after a reload. */
export function serializeImportItems(items: RecipeImportItem[]) {
  return JSON.stringify(
    items
      .filter((item) => item.status !== "duplicate")
      .slice(0, MAX_SAVED_ITEMS)
      .map(({ recipeId, url }) => ({ recipeId, url })),
  );
}

export function restoreImportItems(saved: string | null): RecipeImportItem[] {
  try {
    const parsed: unknown = JSON.parse(saved ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => typeof item?.recipeId === "string" && typeof item?.url === "string")
      .map(({ recipeId, url }) => ({ recipeId, url, title: null, status: "importing", canPaste: false, message: null }));
  } catch {
    return [];
  }
}

export function summarizeImports(items: RecipeImportItem[]) {
  const count = (...statuses: RecipeImportItem["status"][]) => items.filter((item) => statuses.includes(item.status)).length;
  const importing = count("importing");
  const labels = [
    [importing, "importing"],
    [count("ready"), "ready"],
    [count("needs_review"), "to review"],
    [count("duplicate"), "already in your library"],
    [count("failed"), "couldn't be imported"],
  ] as const;
  const summary = labels.filter(([total]) => total > 0).map(([total, label]) => `${total} ${label}`).join(", ");
  if (!summary) return "";
  return importing > 0 ? `${summary}. You can leave this page while we finish.` : `${summary}.`;
}
