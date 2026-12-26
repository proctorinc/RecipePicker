"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { ImagePlus } from "lucide-react";
import { toast } from "sonner";

import {
  createRecipeReviewAction,
  updateRecipeReviewAction,
} from "@/lib/actions/operations";
import type { ActionState } from "@/lib/actions/types";
import { downscaleImageFile } from "@/lib/client-image";
import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";
import type { RecipeReviewView } from "@/types/view-models";
import { useObjectUrl } from "@/lib/use-object-url";
import { formatDay, getTodayDayString } from "@/lib/utils";
import { RatingValuePicker } from "@/components/rating-value-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";

const initialActionState: ActionState = {
  status: "idle",
  message: "",
};

type RecipeReviewDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipeId: string;
  recipeTitle: string;
  review?: RecipeReviewView | null;
  initialRating?: number;
  viewRecipeHref?: string;
  eventId?: string | null;
  initialEatenOn?: string | null;
  showDateField?: boolean;
  allowDateEditing?: boolean;
  dismissLabel?: string;
  onSuccess?: () => void;
};

export function RecipeReviewDialog({
  open,
  onOpenChange,
  recipeId,
  recipeTitle,
  review,
  initialRating,
  viewRecipeHref,
  eventId,
  initialEatenOn,
  showDateField = true,
  allowDateEditing = true,
  dismissLabel = "Cancel",
  onSuccess,
}: RecipeReviewDialogProps) {
  const action = review ? updateRecipeReviewAction : createRecipeReviewAction;
  const defaultRating = useMemo(
    () => review?.ratingValue ?? initialRating ?? 3.5,
    [initialRating, review?.ratingValue],
  );
  const defaultEatenOn = review?.eatenOn ?? initialEatenOn ?? "";
  const [ratingValue, setRatingValue] = useState(defaultRating);
  const [eatenOn, setEatenOn] = useState(defaultEatenOn);
  const dateIncluded = Boolean(eatenOn) || Boolean(eventId);
  const [note, setNote] = useState(review?.note ?? "");
  const [removeImage, setRemoveImage] = useState(false);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const selectedImageUrl = useObjectUrl(selectedImage);
  const photoUrl = selectedImageUrl ?? (removeImage ? null : review?.imageUrl ?? null);
  const [pending, startTransition] = useTransition();
  const openDatePickerRef = useRef(false);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    setRatingValue(defaultRating);
    setEatenOn(defaultEatenOn);
    setNote(review?.note ?? "");
    setRemoveImage(false);
    setSelectedImage(null);
    if (imageInputRef.current) imageInputRef.current.value = "";
  }, [defaultEatenOn, defaultRating, open, review?.note]);

  useEffect(() => {
    if (!dateIncluded || !openDatePickerRef.current) return;
    openDatePickerRef.current = false;

    dateInputRef.current?.focus();
    try {
      dateInputRef.current?.showPicker?.();
    } catch {
      // Browsers may refuse to open the picker; the focused field still works.
    }
  }, [dateIncluded]);

  // Submitted by hand so React does not reset the form: after a failed save the
  // chosen photo is still attached.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        if (selectedImage) {
          const prepared = await downscaleImageFile(selectedImage);
          if (prepared.size > MAX_UPLOAD_BYTES || !ALLOWED_UPLOAD_IMAGE_TYPES.includes(prepared.type)) {
            toast.error("That image can't be used. Choose a smaller JPG, PNG, or WebP.");
            return;
          }
          formData.set("image", prepared);
        }
        const result = await action(initialActionState, formData);
        if (result.status === "success") {
          toast.success(result.message);
          onOpenChange(false);
          onSuccess?.();
        } else {
          toast.error(result.message);
        }
      } catch (error) {
        unstable_rethrow(error);
        toast.error("Couldn't save the review. Check your connection and try again.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[32rem]">
        <DialogHeader>
          <DialogTitle>{review ? "Edit review" : "How was it?"}</DialogTitle>
          <DialogDescription className="text-base">{recipeTitle}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-5 space-y-5">
          <input type="hidden" name="recipeId" value={recipeId} />
          {eventId ? <input type="hidden" name="eventId" value={eventId} /> : null}
          {review ? (
            <input type="hidden" name="reviewId" value={review.reviewId} />
          ) : null}
          <input type="hidden" name="ratingValue" value={ratingValue} />
          {removeImage ? <input type="hidden" name="removeImage" value="true" /> : null}

          <RatingValuePicker value={ratingValue} onChange={setRatingValue} />

          {!review && viewRecipeHref ? (
            <Button asChild variant="secondary" className="w-full">
              <Link href={viewRecipeHref}>View recipe</Link>
            </Button>
          ) : null}

          <label className="block space-y-2">
            <span className="font-semibold">Notes</span>
            <Textarea
              name="note"
              placeholder="What worked, and what to change next time"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>

          {showDateField ? (
            <div className="space-y-2">
              <p className="font-semibold">Date eaten</p>
              {allowDateEditing ? (
                <>
                  <SegmentedControl
                    label="Date eaten"
                    value={dateIncluded ? "date" : "none"}
                    onChange={(choice) => {
                      if (choice === "none") {
                        setEatenOn("");
                      } else if (!dateIncluded) {
                        openDatePickerRef.current = true;
                        setEatenOn(getTodayDayString());
                      }
                    }}
                    options={[
                      { value: "none", label: "No date" },
                      { value: "date", label: "Add a date" },
                    ]}
                  />
                  {dateIncluded ? (
                    <Input
                      ref={dateInputRef}
                      type="date"
                      name="eatenOn"
                      value={eatenOn}
                      onChange={(event) => setEatenOn(event.target.value)}
                      aria-label="Date eaten"
                      className="animate-rise"
                      max={getTodayDayString()}
                    />
                  ) : (
                    <input type="hidden" name="eatenOn" value="" />
                  )}
                </>
              ) : (
                <>
                  <input type="hidden" name="eatenOn" value={eatenOn} />
                  <p className="text-muted-foreground">{formatDay(eatenOn)}</p>
                </>
              )}
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="font-semibold">Photo</p>
            <label className="press relative flex min-h-14 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-tile bg-secondary font-semibold focus-within:ring-2 focus-within:ring-ring">
              {photoUrl ? (
                // Review photos are trusted public Blob URLs, or the file just chosen.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt={selectedImage ? "Chosen photo" : "Current review photo"} className="h-52 w-full animate-fade object-cover" />
              ) : (
                <>
                  <Icon icon={ImagePlus} size="md" />
                  Add a photo
                </>
              )}
              <input
                ref={imageInputRef}
                type="file"
                className="sr-only"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Review photo"
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  setSelectedImage(file);
                  if (file) setRemoveImage(false);
                }}
              />
            </label>
            {photoUrl ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (!selectedImage) setRemoveImage(true);
                  setSelectedImage(null);
                  if (imageInputRef.current) imageInputRef.current.value = "";
                }}
              >
                Remove photo
              </Button>
            ) : null}
            {removeImage ? (
              <Button type="button" variant="ghost" onClick={() => setRemoveImage(false)}>
                Keep current photo
              </Button>
            ) : null}
          </div>

          {/* Reaches past the dialog's own padding, so nothing scrolls by underneath. */}
          <div className="sticky bottom-[calc(-1.25rem-env(safe-area-inset-bottom))] -mx-5 -mb-[calc(1.25rem+env(safe-area-inset-bottom))] flex gap-2.5 bg-popover px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6">
            <Button type="button" size="lg" variant="secondary" onClick={() => onOpenChange(false)}>
              {dismissLabel}
            </Button>
            <Button type="submit" size="lg" className="flex-1" disabled={pending} aria-busy={pending || undefined}>
              {pending ? "Saving…" : review ? "Save changes" : "Save review"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
