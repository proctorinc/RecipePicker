import { AppTransitionLink } from "@/components/app-transition-link";
import { RatingPill } from "@/components/rating-pill";
import { RecipeImage } from "@/components/recipe-image";
import { FEED_LEAD_CLASS } from "@/lib/feed-layout";
import { cn } from "@/lib/utils";
import type { FeedPinCard } from "@/types/view-models";

/** The feed's first recipe, as a photo that fills the top of the screen behind the header and search. */
export function FeedLead({ card }: { card: FeedPinCard }) {
  return (
    <AppTransitionLink
      href={card.destinationHref}
      prefetch={false}
      photo={card}
      data-immersive
      className="bleed group block rounded-b-hero outline-none dark:rounded-none"
      pendingClassName="opacity-85"
    >
      <div
        data-photo
        className={cn(FEED_LEAD_CLASS, "relative animate-fade bg-secondary text-white")}
        style={card.dominantColor ? { backgroundColor: card.dominantColor } : undefined}
      >
        {card.imageUrl ? (
          <div className="drift absolute inset-0">
            <RecipeImage
              src={card.imageUrl}
              previewSrc={card.previewImageUrl}
              alt=""
              fill
              priority
              sizes="(max-width: 767px) 200vw, 100vw"
              previewClassName="object-cover"
              className="object-cover"
            />
          </div>
        ) : null}
        <div aria-hidden="true" className="scrim absolute inset-0" />
        <div aria-hidden="true" className="scrim-melt absolute inset-0" />
        <div aria-hidden="true" className="scrim-top absolute inset-x-0 top-0 h-44" />
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-[76rem] animate-rise space-y-2 px-5 pb-6 md:px-6 md:pb-10 lg:px-8">
          <h2
            className={cn(
              "line-clamp-3 max-w-4xl font-bold underline-offset-8 group-focus-visible:underline md:line-clamp-2 md:text-5xl md:leading-[1.2]",
              card.title.length > 36 ? "text-[2.125rem] leading-[1.18]" : "text-[2.75rem] leading-[1.15]",
            )}
          >
            {card.title}
          </h2>
          {card.reviewCount > 0 && card.averageRating !== null ? <RatingPill rating={card.averageRating} className="dark:bg-card" /> : null}
        </div>
      </div>
    </AppTransitionLink>
  );
}
