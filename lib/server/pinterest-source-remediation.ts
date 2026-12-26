import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";

import { openDatabase } from "@/lib/server/database";
import { getAffectedRows } from "@/lib/server/pinterest";
import { normalizeRecipeSourceUrl } from "@/lib/recipe-source-url";

type Database = Awaited<ReturnType<typeof openDatabase>>["db"];

type RecipeRow = {
  recipe_id: string;
  pin_id: string;
  created_at: string;
  title_overridden: number;
  description_overridden: number;
  image_url_overridden: number;
  is_flagged: number;
  tag_membership_count: number;
  manual_folder_membership_count: number;
  review_count: number;
  event_count: number;
  feedback_count: number;
  extraction_feedback_count: number;
};

type PinRow = {
  pin_id: string;
  household_id: string;
  pinterest_pin_id: string;
  pinterest_board_id: string;
  link: string | null;
  source_url_key: string | null;
};

export type PinterestSourceRemediationGroup = {
  normalizedSourceUrl: string;
  rawSourceUrls: string[];
  householdId: string;
  pinterestPinId: string;
  survivorRecipeId: string;
  survivorPinId: string;
  duplicateRecipeIds: string[];
  duplicatePinIds: string[];
  identityPinIds: string[];
  boardIds: string[];
  dependentRowCounts: Record<string, number>;
  recipeUserData: Array<{
    recipeId: string;
    titleOverridden: boolean;
    descriptionOverridden: boolean;
    imageUrlOverridden: boolean;
    isFlagged: boolean;
    tagMembershipCount: number;
    manualFolderMembershipCount: number;
    reviewCount: number;
    eventCount: number;
    feedbackCount: number;
    extractionFeedbackCount: number;
    hasUserManagedData: boolean;
  }>;
  selectionReason: "earliest_created_at" | "unique_user_managed_data" | "no_user_managed_data" | "multiple_recipes_have_user_managed_data";
  actions: string[];
  blockedReason: string | null;
};

export type PinterestSourceRemediationReport = {
  version: 1;
  generatedAt: string;
  target: string;
  groups: PinterestSourceRemediationGroup[];
  blockingGroups: PinterestSourceRemediationGroup[];
  sourceUrlKeyBackfills: Array<{ pinId: string; sourceUrlKey: string }>;
  fingerprint: string;
};

// Children come before the tables they reference, so rows can be deleted in this order.
const RECIPE_TABLES = [
  "pinterest_sync_job_seen_recipes",
  "household_recipe_ingredient_measurements",
  "household_recipe_ingredient_alternatives",
  "household_recipe_ingredients",
  "household_recipe_steps",
  "household_recipe_reviews",
  "household_recipe_events",
  "household_recipe_feedback",
  "household_recipe_extraction_feedback",
  "household_recipe_parse_job_items",
  "recipe_tag_memberships",
  "recipe_folder_memberships",
  "pinterest_sync_recipe_changes",
  "household_recipe_versions",
  "household_recipe_instructions",
] as const;
const PIN_TABLES = [
  "household_recipe_extraction_attempts",
  "household_recipe_extractions",
  "household_recipe_sources",
] as const;
const DEPENDENT_TABLES = [...RECIPE_TABLES, ...PIN_TABLES];

function valuesList(values: string[]) {
  return sql.join(values.map((value) => sql`${value}`), sql`, `);
}

function reportFingerprint(args: {
  groups: PinterestSourceRemediationGroup[];
  sourceUrlKeyBackfills: Array<{ pinId: string; sourceUrlKey: string }>;
}) {
  return createHash("sha256").update(JSON.stringify(args)).digest("hex");
}

function userDataEvidence(recipe: RecipeRow) {
  const evidence = {
    recipeId: recipe.recipe_id,
    titleOverridden: Boolean(recipe.title_overridden),
    descriptionOverridden: Boolean(recipe.description_overridden),
    imageUrlOverridden: Boolean(recipe.image_url_overridden),
    isFlagged: Boolean(recipe.is_flagged),
    tagMembershipCount: Number(recipe.tag_membership_count),
    manualFolderMembershipCount: Number(recipe.manual_folder_membership_count),
    reviewCount: Number(recipe.review_count),
    eventCount: Number(recipe.event_count),
    feedbackCount: Number(recipe.feedback_count),
    extractionFeedbackCount: Number(recipe.extraction_feedback_count),
  };
  return {
    ...evidence,
    hasUserManagedData: evidence.titleOverridden
      || evidence.descriptionOverridden
      || evidence.imageUrlOverridden
      || evidence.isFlagged
      || evidence.tagMembershipCount > 0
      || evidence.manualFolderMembershipCount > 0
      || evidence.reviewCount > 0
      || evidence.eventCount > 0
      || evidence.feedbackCount > 0
      || evidence.extractionFeedbackCount > 0,
  };
}

const RECIPE_USER_DATA_COLUMNS = sql`
  r.recipe_id, r.pin_id, r.created_at, r.title_overridden, r.description_overridden, r.image_url_overridden, r.is_flagged,
  (SELECT count(*) FROM recipe_tag_memberships m WHERE m.household_id = r.household_id AND m.recipe_id = r.recipe_id) AS tag_membership_count,
  (SELECT count(*) FROM recipe_folder_memberships m WHERE m.household_id = r.household_id AND m.recipe_id = r.recipe_id AND m.source <> 'pinterest') AS manual_folder_membership_count,
  (SELECT count(*) FROM household_recipe_reviews v WHERE v.recipe_id = r.recipe_id) AS review_count,
  (SELECT count(*) FROM household_recipe_events v WHERE v.recipe_id = r.recipe_id) AS event_count,
  (SELECT count(*) FROM household_recipe_feedback v WHERE v.recipe_id = r.recipe_id) AS feedback_count,
  (SELECT count(*) FROM household_recipe_extraction_feedback v WHERE v.recipe_id = r.recipe_id) AS extraction_feedback_count`;

const PARSE_FINISH_ALLOWANCE_MS = 10_000;

/**
 * Whether anyone has used or edited this recipe. Step edits can leave no trace
 * but a recipe saved well after it was parsed, so that counts as an edit too.
 */
export async function isRecipeTouchedByUsers(db: Pick<Database, "get">, recipeId: string) {
  const recipe = await db.get<RecipeRow & {
    added_via: string | null;
    updated_at: string;
    parsed_at: string | null;
    user_version_count: number;
    reviewed_ingredient_count: number;
  } | undefined>(sql`
    SELECT ${RECIPE_USER_DATA_COLUMNS}, r.added_via, r.updated_at, i.updated_at AS parsed_at,
           (SELECT count(*) FROM household_recipe_versions v WHERE v.recipe_id = r.recipe_id AND v.version_number > 1) AS user_version_count,
           (SELECT count(*) FROM household_recipe_ingredients g WHERE g.recipe_id = r.recipe_id
             AND (g.review_disposition <> 'pending' OR g.matched_by = 'manual_entry')) AS reviewed_ingredient_count
    FROM household_recipes r
    LEFT JOIN household_recipe_instructions i ON i.recipe_id = r.recipe_id
    WHERE r.recipe_id = ${recipeId}
  `);
  if (!recipe) return false;
  return recipe.added_via !== null
    || userDataEvidence(recipe).hasUserManagedData
    || Number(recipe.user_version_count) > 0
    || Number(recipe.reviewed_ingredient_count) > 0
    || (recipe.parsed_at !== null
      && Date.parse(recipe.updated_at) - Date.parse(recipe.parsed_at) > PARSE_FINISH_ALLOWANCE_MS);
}

async function countRows(db: Awaited<ReturnType<typeof openDatabase>>["db"], query: ReturnType<typeof sql>) {
  const row = await db.get<{ count: number }>(query);
  return Number(row?.count ?? 0);
}

async function getDependentRowCounts(
  db: Awaited<ReturnType<typeof openDatabase>>["db"],
  recipeIds: string[],
  pinIds: string[],
) {
  const counts: Record<string, number> = Object.fromEntries(DEPENDENT_TABLES.map((table) => [table, 0]));
  for (const [tables, column, ids] of [[RECIPE_TABLES, "recipe_id", recipeIds], [PIN_TABLES, "pin_id", pinIds]] as const) {
    if (ids.length === 0) continue;
    for (const table of tables) {
      counts[table] = await countRows(db, sql`
        SELECT count(*) AS count FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} IN (${valuesList(ids)})
      `);
    }
  }
  return counts;
}

export async function planPinterestSourceRemediation(sqlitePath?: string): Promise<PinterestSourceRemediationReport> {
  const { db, sqlite, targetLabel } = await openDatabase(sqlitePath);
  try {
    const rows = await db.all<RecipeRow & PinRow>(sql`
      SELECT ${RECIPE_USER_DATA_COLUMNS}, p.household_id, p.pinterest_pin_id, p.pinterest_board_id,
             p.link, p.source_url_key
      FROM household_recipes r
      INNER JOIN household_pins p ON p.pin_id = r.pin_id
      WHERE p.pinterest_pin_id NOT LIKE 'personal:%'
      ORDER BY p.household_id, r.created_at, r.recipe_id
    `);
    const recipesByIdentity = new Map<string, (RecipeRow & PinRow)[]>();
    for (const row of rows) {
      const sourceUrlKey = row.source_url_key ?? normalizeRecipeSourceUrl(row.link);
      if (!sourceUrlKey) continue;
      const key = `${row.household_id}\u0000${sourceUrlKey}`;
      recipesByIdentity.set(key, [...(recipesByIdentity.get(key) ?? []), row]);
    }

    const groups: PinterestSourceRemediationGroup[] = [];
    for (const [identity, recipes] of recipesByIdentity) {
      const [householdId, normalizedSourceUrl] = identity.split("\u0000");
      let survivor = recipes[0]!;
      let selectionReason: PinterestSourceRemediationGroup["selectionReason"] = "earliest_created_at";
      let blockedReason: string | null = null;
      const tiedForEarliest = recipes.filter((recipe) => recipe.created_at === survivor.created_at);
      if (tiedForEarliest.length > 1) {
        const recipesWithUserData = recipes.filter((recipe) => userDataEvidence(recipe).hasUserManagedData);
        if (recipesWithUserData.length === 1) {
          survivor = recipesWithUserData[0]!;
          selectionReason = "unique_user_managed_data";
        } else if (recipesWithUserData.length === 0) {
          survivor = [...recipes].sort((left, right) => left.recipe_id.localeCompare(right.recipe_id))[0]!;
          selectionReason = "no_user_managed_data";
        } else {
          selectionReason = "multiple_recipes_have_user_managed_data";
          blockedReason = "Multiple recipes tied for earliest created_at contain user-managed data; choose the survivor manually.";
        }
      }
      const duplicates = recipes.filter((recipe) => recipe.recipe_id !== survivor.recipe_id);
      if (duplicates.length === 0) continue;

      const duplicatePinIds = [...new Set(duplicates.map((recipe) => recipe.pin_id))];
      const identityPinIds = [...new Set(recipes.map((recipe) => recipe.pin_id))];
      const removedPinIds = duplicatePinIds;
      const counts = await getDependentRowCounts(db, duplicates.map((recipe) => recipe.recipe_id), removedPinIds);
      groups.push({
        normalizedSourceUrl: normalizedSourceUrl!, rawSourceUrls: [...new Set(recipes.map((recipe) => recipe.link).filter((link): link is string => Boolean(link)))],
        householdId: householdId!, pinterestPinId: survivor.pinterest_pin_id, survivorRecipeId: survivor.recipe_id,
        survivorPinId: survivor.pin_id,
        duplicateRecipeIds: duplicates.map((recipe) => recipe.recipe_id), duplicatePinIds, identityPinIds,
        boardIds: [...new Set(recipes.map((recipe) => recipe.pinterest_board_id))],
        dependentRowCounts: counts,
        recipeUserData: recipes.map(userDataEvidence),
        selectionReason,
        actions: [
          ...(duplicates.length ? ["delete later duplicate recipes and dependent records"] : []),
          "backfill the retained Pin source URL key",
        ],
        blockedReason,
      });
    }
    const duplicatePinIds = new Set(groups.flatMap((group) => group.duplicatePinIds));
    const sourceUrlKeyBackfills = rows.flatMap((row) => {
      const sourceUrlKey = normalizeRecipeSourceUrl(row.link);
      return !duplicatePinIds.has(row.pin_id) && sourceUrlKey && sourceUrlKey !== row.source_url_key
        ? [{ pinId: row.pin_id, sourceUrlKey }]
        : [];
    });
    const blockingGroups = groups.filter((group) => group.blockedReason);
    return {
      version: 1,
      generatedAt: new Date().toISOString(),
      target: targetLabel,
      groups,
      blockingGroups,
      sourceUrlKeyBackfills,
      fingerprint: reportFingerprint({ groups, sourceUrlKeyBackfills }),
    };
  } finally {
    await sqlite.close();
  }
}

/** Run inside a transaction. */
export async function deleteDuplicateData(db: Pick<Database, "run">, recipeIds: string[], pinIds: string[]) {
  // Extraction history can belong to the recipe, its pin, or both.
  const owned = sql`(recipe_id IN (${valuesList(recipeIds)}) OR pin_id IN (${valuesList(pinIds)}))`;
  if (recipeIds.length) {
    const recipes = valuesList(recipeIds);
    for (const table of RECIPE_TABLES) {
      await db.run(sql`DELETE FROM ${sql.identifier(table)} WHERE recipe_id IN (${recipes})`);
    }
  }
  if (recipeIds.length || pinIds.length) {
    const extractions = sql`SELECT extraction_id FROM household_recipe_extractions WHERE ${owned}`;
    const sources = sql`SELECT source_id FROM household_recipe_sources WHERE ${owned}`;
    await db.run(sql`DELETE FROM household_recipe_extraction_feedback WHERE extraction_id IN (${extractions})`);
    await db.run(sql`DELETE FROM household_recipe_parse_job_items WHERE last_extraction_id IN (${extractions})`);
    await db.run(sql`DELETE FROM household_recipe_extraction_attempts WHERE extraction_id IN (${extractions}) OR source_id IN (${sources})`);
    for (const table of PIN_TABLES) {
      await db.run(sql`DELETE FROM ${sql.identifier(table)} WHERE ${owned}`);
    }
  }
  if (recipeIds.length) await db.run(sql`DELETE FROM household_recipes WHERE recipe_id IN (${valuesList(recipeIds)})`);
  if (pinIds.length) await db.run(sql`DELETE FROM household_pins WHERE pin_id IN (${valuesList(pinIds)})`);
}

export async function applyPinterestSourceRemediation(args: {
  reviewedReport: PinterestSourceRemediationReport;
  sqlitePath?: string;
}) {
  const current = await planPinterestSourceRemediation(args.sqlitePath);
  if (current.fingerprint !== args.reviewedReport.fingerprint) {
    throw new Error("The reviewed report no longer matches the database. Run a new dry run and review it before applying cleanup.");
  }
  const applicableGroups = current.groups.filter((group) => !group.blockedReason);
  const { sqlite } = await openDatabase(args.sqlitePath);
  let backfilledPins = 0;
  try {
    await sqlite.transaction(async (transaction) => {
      const tx = transaction as unknown as Database;
      await tx.run(sql`PRAGMA defer_foreign_keys = ON`);
      for (const group of applicableGroups) {
        await deleteDuplicateData(tx, group.duplicateRecipeIds, group.duplicatePinIds);
      }
      // Free every key that changes before assigning any, and never take one another pin still owns.
      for (const backfill of current.sourceUrlKeyBackfills) {
        await tx.run(sql`UPDATE household_pins SET source_url_key = NULL WHERE pin_id = ${backfill.pinId}`);
      }
      for (const backfill of current.sourceUrlKeyBackfills) {
        const result = await tx.run(sql`
          UPDATE household_pins SET source_url_key = ${backfill.sourceUrlKey}
          WHERE pin_id = ${backfill.pinId} AND NOT EXISTS (
            SELECT 1 FROM household_pins AS other
            WHERE other.household_id = household_pins.household_id AND other.source_url_key = ${backfill.sourceUrlKey}
          )
        `);
        backfilledPins += getAffectedRows(result);
      }
    });
    return {
      appliedGroups: applicableGroups.length,
      skippedBlockedGroups: current.blockingGroups.length,
      backfilledPins,
      fingerprint: current.fingerprint,
    };
  } finally {
    await sqlite.close();
  }
}
