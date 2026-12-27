import { PageIntro } from "@/components/page-shell";
import { RecipeOpsTable } from "@/components/recipe-ops-table";
import { ADDED_HERE_BOARD } from "@/lib/recipe-board-filter";
import { requireOwnerOrAdminSettingsAccess } from "@/lib/server/access";
import { getRecipeOpsList, getRecipeParseJobSummaries, getStoredBoards } from "@/lib/server/queries";
import { isAuthorizationError } from "@/lib/server/errors";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function RecipeSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  try {
    await requireOwnerOrAdminSettingsAccess();
  } catch (error) {
    if (isAuthorizationError(error)) notFound();
    throw error;
  }

  const params = (await searchParams) ?? {};
  const query = typeof params.q === "string" ? params.q : "";
  const [items, boards, jobs] = await Promise.all([
    getRecipeOpsList(query),
    getStoredBoards(),
    getRecipeParseJobSummaries(),
  ]);
  const boardLabelById = new Map(boards.map((board) => [board.boardId, board.name ?? board.boardId]));
  const boardOptions = [...new Set(items.flatMap((item) => item.boardId ?? []))]
    .sort((left, right) => (boardLabelById.get(left) ?? left).localeCompare(boardLabelById.get(right) ?? right))
    .map((boardId) => ({
      value: boardId,
      label: boardLabelById.get(boardId) ?? boardId,
    }));
  if (items.some((item) => item.boardId === null)) {
    boardOptions.unshift({ value: ADDED_HERE_BOARD, label: "Added here" });
  }

  return (
    <>
      <PageIntro title="Recipes" description="Check a recipe's state, or read it from its source again." />
      <RecipeOpsTable items={items} boardOptions={boardOptions} jobs={jobs} />
    </>
  );
}
