"use client";

import { startTransition } from "react";
import { useRouter } from "next/navigation";

import { KitchenMark } from "@/components/kitchen-mark";
import { PageGlow } from "@/components/page-glow";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ErrorScreenProps = {
  title?: string;
  description?: string;
  /** For pages that don't exist: going home is the only way on, since trying again won't help. */
  isNotFound?: boolean;
  /** Rendered inside the app shell, which already provides the page landmark. */
  embedded?: boolean;
  /** An error boundary's reset. Without it the button reloads the page. */
  onRetry?: () => void;
};

export function ErrorScreen({
  title = "We couldn't serve that up",
  description = "Something went wrong while loading this page.",
  isNotFound = false,
  embedded = false,
  onRetry,
}: ErrorScreenProps) {
  const Container = embedded ? "div" : "main";

  return (
    <Container className={cn("flex items-center justify-center px-5 py-10", embedded ? "min-h-[65vh]" : "relative isolate min-h-dvh")}>
      <PageGlow />
      <section aria-labelledby="error-title" className="w-full max-w-md animate-rise text-center">
        <KitchenMark />
        <h1 id="error-title" className="mt-6 text-[2.125rem] font-bold leading-[1.08]">
          {title}
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-muted-foreground">{description}</p>
        <div className="mx-auto mt-7 flex max-w-xs flex-col gap-2">
          {isNotFound ? (
            <Button asChild size="lg">
              <a href="/">Back to recipes</a>
            </Button>
          ) : (
            <>
              {onRetry ? (
                <RetryButton onRetry={onRetry} />
              ) : (
                <Button size="lg" onClick={() => window.location.reload()}>Try again</Button>
              )}
              <Button asChild variant="ghost">
                <a href="/">Back to recipes</a>
              </Button>
            </>
          )}
        </div>
      </section>
    </Container>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  const router = useRouter();

  return (
    <Button
      size="lg"
      onClick={() => {
        // reset() alone re-renders the failed server result, so fetch it again too.
        startTransition(() => {
          router.refresh();
          onRetry();
        });
      }}
    >
      Try again
    </Button>
  );
}
