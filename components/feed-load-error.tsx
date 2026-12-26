import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function FeedLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card role="alert" className="flex animate-rise flex-col items-center gap-4 px-6 py-10 text-center">
      <p className="text-lg font-semibold">{message}</p>
      <Button type="button" onClick={onRetry}>
        Retry
      </Button>
    </Card>
  );
}
