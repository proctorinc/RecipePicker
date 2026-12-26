"use client";

import { Check, Loader2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

import { EmptyNote } from "@/components/settings-panel";
import { useActionResult, useSafeActionState } from "@/components/use-action-result";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { setBoardSyncEnabledAction } from "@/lib/actions/board-actions";
import { type ActionState } from "@/lib/actions/types";
import { cn } from "@/lib/utils";
import type { BoardSyncSummary } from "@/types/view-models";

const initialState: ActionState = {
  status: "idle",
  message: "",
};

export function BoardSyncPicker({ boards }: { boards: BoardSyncSummary[] }) {
  const availableBoards = boards.filter((board) => !board.syncEnabled);
  const [open, setOpen] = useState(false);
  const [selectedBoardId, setSelectedBoardId] = useState(availableBoards[0]?.boardId ?? "");
  const [state, formAction] = useSafeActionState(setBoardSyncEnabledAction, initialState);

  useEffect(() => {
    setSelectedBoardId(availableBoards[0]?.boardId ?? "");
  }, [boards]);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
      setOpen(false);
    } else {
      toast.error(result.message);
    }
  });

  const selectedBoard = availableBoards.find((board) => board.boardId === selectedBoardId) ?? null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button aria-label="Add Pinterest board" type="button">
          <Icon icon={Plus} size="sm" />
          Add
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a board</DialogTitle>
          <DialogDescription>
            Choose a Pinterest board to include in automatic syncs.
          </DialogDescription>
        </DialogHeader>
        <form action={formAction} className="mt-5 space-y-4">
          <input name="boardId" type="hidden" value={selectedBoard?.boardId ?? ""} />
          <input name="boardName" type="hidden" value={selectedBoard?.name ?? ""} />
          <input name="syncEnabled" type="hidden" value="true" />
          {availableBoards.length > 0 ? (
            <div aria-label="Available Pinterest boards" className="max-h-[50dvh] space-y-1 overflow-y-auto p-0.5" role="listbox">
              {availableBoards.map((board) => {
                const selected = board.boardId === selectedBoardId;
                const boardName = board.name ?? board.boardId;

                return (
                  <button
                    aria-selected={selected}
                    className={cn(
                      "flex min-h-14 w-full items-center gap-3 rounded-tile px-4 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "bg-primary text-primary-foreground"
                        : "hover:bg-secondary",
                    )}
                    key={board.boardId}
                    onClick={() => setSelectedBoardId(board.boardId)}
                    role="option"
                    type="button"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{boardName}</span>
                      {board.name ? <span className={cn("block truncate text-sm", !selected && "text-muted-foreground")}>{board.boardId}</span> : null}
                    </span>
                    {selected ? <Icon icon={Check} size="md" className="animate-pop" /> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyNote>All your Pinterest boards are already syncing.</EmptyNote>
          )}
          <PickerSubmitButton disabled={!selectedBoard} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PickerSubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();

  return (
    <Button size="lg" className="w-full" type="submit" disabled={pending || disabled}>
      {pending ? <Icon icon={Loader2} size="sm" className="animate-spin" /> : null}
      Add board
    </Button>
  );
}
