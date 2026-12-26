"use client";

import {
  useRef,
  useState,
  useTransition,
} from "react";
import { unstable_rethrow } from "next/navigation";
import { Camera, Loader2, Pencil, Soup } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { submitWithoutReset, useActionResult, useSafeActionState } from "@/components/use-action-result";
import {
  updateKitchenNameAction,
  uploadKitchenLogoAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { downscaleImageFile } from "@/lib/client-image";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

const initialState: ActionState = { status: "idle", message: "" };

export function KitchenSettingsForm({
  name,
  logoUrl,
}: {
  name: string;
  logoUrl: string | null;
}) {
  const [state, nameAction, isSavingName] = useSafeActionState(
    updateKitchenNameAction,
    initialState,
  );
  const [isNameDialogOpen, setIsNameDialogOpen] = useState(false);
  const [isUploading, startUpload] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useActionResult(state, (result) => {
    if (result.status === "success") {
      toast.success(result.message);
      setIsNameDialogOpen(false);
    } else {
      toast.error(result.message);
    }
  });

  function uploadLogo(file: File | null) {
    if (!file) return;
    startUpload(async () => {
      try {
        const prepared = await downscaleImageFile(file);
        if (prepared.size > MAX_UPLOAD_BYTES || !ALLOWED_UPLOAD_IMAGE_TYPES.includes(prepared.type)) {
          toast.error("That image can't be used. Choose a smaller JPG, PNG, or WebP.");
          return;
        }
        const formData = new FormData();
        formData.set("logo", prepared);
        const result = await uploadKitchenLogoAction(formData);
        if (result.status === "success") {
          toast.success(result.message);
        } else {
          toast.error(result.message);
        }
      } catch (error) {
        unstable_rethrow(error);
        toast.error("Couldn't upload the logo. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="relative flex flex-col items-center gap-2 py-1 text-center">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(event) => {
          uploadLogo(event.target.files?.[0] ?? null);
          event.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={isUploading}
        className="press relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card disabled:cursor-wait"
        aria-label="Upload kitchen logo"
      >
        {logoUrl ? (
          // Blob uploads are public kitchen assets.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt="Kitchen logo" className="size-28 rounded-full object-cover" />
        ) : (
          <span className="flex size-28 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Icon icon={Soup} size="xl" />
          </span>
        )}
        <span className="absolute -bottom-1 -right-1 flex size-11 items-center justify-center rounded-full border-4 border-card bg-secondary text-secondary-foreground">
          <Icon icon={isUploading ? Loader2 : Camera} size="sm" className={isUploading ? "animate-spin" : undefined} />
        </span>
      </button>
      <Dialog open={isNameDialogOpen} onOpenChange={setIsNameDialogOpen}>
        <DialogTrigger asChild>
          <button
            type="button"
            className="press inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-2xl font-bold leading-tight outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Edit kitchen name: ${name}`}
          >
            <span>{name}</span>
            <Icon icon={Pencil} size="sm" className="text-muted-foreground" />
          </button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit kitchen name</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitWithoutReset(nameAction)} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="kitchen-name"
                className="sr-only"
              >
                Kitchen name
              </label>
              <Input
                id="kitchen-name"
                name="name"
                defaultValue={name}
                maxLength={80}
                required
                autoFocus
              />
            </div>
            <Button type="submit" size="lg" className="w-full" disabled={isSavingName}>{isSavingName ? "Saving..." : "Save"}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
