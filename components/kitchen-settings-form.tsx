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
    <div className="relative flex flex-col items-center rounded-[28px] border border-border/60 bg-secondary/20 px-5 py-7 text-center sm:px-8">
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
        className="group relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 disabled:cursor-wait"
        aria-label="Upload kitchen logo"
      >
        {logoUrl ? (
          // Blob uploads are public kitchen assets.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoUrl}
            alt="Kitchen logo"
            className="h-28 w-28 rounded-full object-cover shadow-soft sm:h-32 sm:w-32"
          />
        ) : (
          <div className="flex h-28 w-28 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-soft sm:h-32 sm:w-32">
            <Soup className="h-12 w-12" />
          </div>
        )}
        <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
          {isUploading ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : (
            <Camera className="h-6 w-6" />
          )}
        </span>
      </button>
      <Dialog open={isNameDialogOpen} onOpenChange={setIsNameDialogOpen}>
        <DialogTrigger asChild>
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-2 rounded-lg px-2 py-1 font-[family-name:var(--font-serif)] text-2xl font-semibold tracking-tight transition hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Edit kitchen name: ${name}`}
          >
            <span>{name}</span>
            <Pencil className="h-4 w-4" aria-hidden />
          </button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit kitchen name</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitWithoutReset(nameAction)} className="mt-6 space-y-4">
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
            <Button type="submit" disabled={isSavingName}>{isSavingName ? "Saving..." : "Save"}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
