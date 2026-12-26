import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export function FeedLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card role="alert" className="mb-10 border-dashed border-white/80 bg-white/70">
      <CardContent className="flex flex-col items-center gap-3 py-6 text-center text-muted-foreground">
        <p>{message}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </CardContent>
    </Card>
  );
}
