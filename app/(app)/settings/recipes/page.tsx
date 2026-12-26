import { ADDED_HERE_BOARD } from "@/lib/recipe-board-filter";
import { RecipeOpsTable } from "@/components/recipe-ops-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="space-y-6">
      <Card>
        <CardHeader className="p-4 sm:p-6">
          <CardTitle>Recipes</CardTitle>
          <CardDescription>Filter, check a recipe’s state, or re-parse a selection.</CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
          <RecipeOpsTable items={items} boardOptions={boardOptions} jobs={jobs} />
        </CardContent>
      </Card>
    </div>
  );
}
