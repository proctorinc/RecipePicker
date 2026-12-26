import { LoaderCircle } from "lucide-react";

import { Icon, type IconSize } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export function ActivityIndicator({
  label = "In progress",
  size = "xs",
  className,
}: {
  label?: string;
  size?: IconSize;
  className?: string;
}) {
  return (
    <>
      <Icon icon={LoaderCircle} size={size} className={cn("status-activity-spinner", className)} />
      <span className="sr-only">{label}</span>
    </>
  );
}
