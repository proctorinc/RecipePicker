"use client";

import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { disconnectPinterestAction } from "@/lib/actions/operations";

export function PinterestConnectionSettings() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary">
          Disconnect
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Disconnect Pinterest?</DialogTitle>
          <DialogDescription>
            Boards stop syncing. Your recipes stay, and you can reconnect at any time.
          </DialogDescription>
        </DialogHeader>
        <ActionForm
          action={disconnectPinterestAction}
          buttonVariant="destructive"
          buttonSize="lg"
          confirmMessage="Disconnect Pinterest? Boards stop syncing until you reconnect. Your recipes stay in your library."
          className="mt-5"
          buttonClassName="w-full"
        >
          Disconnect Pinterest
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
