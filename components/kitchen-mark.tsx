import { Soup } from "lucide-react";

import { Icon } from "@/components/ui/icon";

/** The bowl logo, for screens that stand outside a kitchen. */
export function KitchenMark() {
  return (
    <div className="mx-auto flex size-20 items-center justify-center rounded-full bg-primary text-primary-foreground">
      <Icon icon={Soup} size="xl" />
    </div>
  );
}
