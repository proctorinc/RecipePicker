import { ActivityIndicator } from "@/components/activity-indicator";
import { Badge } from "@/components/ui/badge";

const labels: Record<string, string> = { success: "Succeeded", error: "Failed", cancelled: "Cancelled" };

export function SyncStatusBadge({ status }: { status: string }) {
  return (
    <Badge className="shrink-0" variant={status === "success" ? "success" : status === "error" ? "destructive" : "secondary"}>
      {status === "running" ? <ActivityIndicator label="Pinterest sync running" className="mr-1.5" /> : null}
      {labels[status] ?? "Running"}
    </Badge>
  );
}
