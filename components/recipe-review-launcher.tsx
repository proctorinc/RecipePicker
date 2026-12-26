"use client";

import { useState } from "react";

import { ReviewDeleteButton } from "@/components/review-delete-button";
import { RecipeReviewDialog } from "@/components/recipe-review-dialog";
import { StarRating } from "@/components/star-rating";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { RecipeReviewView } from "@/types/view-models";
import { formatDay, formatRatingValue } from "@/lib/utils";

type RecipeReviewLauncherProps = {
  recipeId: string;
  recipeTitle: string;
  averageRating: number | null;
  reviewCount: number;
  reviews: RecipeReviewView[];
  buttonOnly?: boolean;
};

const PREVIEW_COUNT = 3;

export function RecipeReviewLauncher({
  recipeId,
  recipeTitle,
  averageRating,
  reviewCount,
  reviews,
  buttonOnly = false,
}: RecipeReviewLauncherProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  // Kept after closing, so the dialog doesn't change to a new review while it slides away.
  const [editingReview, setEditingReview] = useState<RecipeReviewView | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  function edit(review: RecipeReviewView) {
    setEditingReview(review);
    setEditOpen(true);
  }

  if (buttonOnly) {
    return (
      <>
        <Button type="button" size="lg" variant="secondary" className="md:h-12" onClick={() => setCreateOpen(true)}>
          Review
        </Button>
        <RecipeReviewDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          recipeId={recipeId}
          recipeTitle={recipeTitle}
        />
      </>
    );
  }

  const summary = `${formatRatingValue(averageRating)} from ${reviewCount} review${reviewCount === 1 ? "" : "s"}`;

  return (
    <>
      <Card className="p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 className="text-2xl font-bold leading-tight">Reviews</h2>
          {reviewCount > 1 ? <p className="text-muted-foreground">{summary}</p> : null}
        </div>
        {reviews.length > 0 ? (
          <ReviewList reviews={reviews.slice(0, PREVIEW_COUNT)} onEdit={edit} />
        ) : (
          <p className="mt-2 text-muted-foreground">No reviews yet.</p>
        )}
        {reviews.length > PREVIEW_COUNT ? (
          <Button type="button" variant="secondary" className="mt-2 w-full" onClick={() => setReviewsOpen(true)}>
            See all {reviewCount} reviews
          </Button>
        ) : null}
      </Card>

      <Dialog open={reviewsOpen} onOpenChange={setReviewsOpen}>
        <DialogContent className="sm:max-w-[40rem]">
          <DialogHeader>
            <DialogTitle>Reviews</DialogTitle>
            <DialogDescription className="text-base">{summary}</DialogDescription>
          </DialogHeader>
          <ReviewList reviews={reviews} onEdit={edit} />
        </DialogContent>
      </Dialog>

      <RecipeReviewDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        recipeId={recipeId}
        recipeTitle={recipeTitle}
        review={editingReview}
      />
    </>
  );
}

function ReviewList({ reviews, onEdit }: { reviews: RecipeReviewView[]; onEdit: (review: RecipeReviewView) => void }) {
  return (
    <ul className="divide-y">
      {reviews.map((review) => (
        <li key={review.reviewId} className="space-y-2 py-4">
          <div className="flex items-center gap-2.5">
            <StarRating value={review.ratingValue} />
            <span className="font-bold tabular-nums">
              <span className="sr-only">Rated </span>
              {formatRatingValue(review.ratingValue)}
              <span className="sr-only"> out of 5</span>
            </span>
          </div>
          {review.note ? <p className="whitespace-pre-line leading-relaxed">{review.note}</p> : null}
          {review.imageUrl ? (
            // Review photos are trusted public Blob URLs.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={review.imageUrl}
              alt={`Photo from ${review.reviewerName}'s review`}
              loading="lazy"
              className="max-h-72 w-full rounded-tile object-cover"
            />
          ) : null}
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
            <p className="text-sm text-muted-foreground">
              {[
                review.reviewerName,
                review.eatenOn ? formatDay(review.eatenOn) : null,
                review.recipeVersionNumber > 1 ? `Version ${review.recipeVersionNumber}` : null,
              ].filter(Boolean).join(" · ")}
            </p>
            {review.canEdit || review.canDelete ? (
              <div className="-mr-3 flex">
                {review.canEdit ? (
                  <Button type="button" variant="ghost" className="px-4" onClick={() => onEdit(review)}>
                    Edit
                  </Button>
                ) : null}
                {review.canDelete ? <ReviewDeleteButton reviewId={review.reviewId} /> : null}
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
