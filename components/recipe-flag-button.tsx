import { Flag } from "lucide-react";

import { ActionForm } from "@/components/action-form";
import { Icon } from "@/components/ui/icon";
import { toggleRecipeFlagAction } from "@/lib/actions/operations";

export function RecipeFlagButton({
  recipeId,
  isFlagged,
}: {
  recipeId: string;
  isFlagged: boolean;
}) {
  return (
    <ActionForm
      action={toggleRecipeFlagAction}
      fields={{ recipeId }}
      buttonVariant={isFlagged ? "destructive" : "outline"}
      buttonClassName={isFlagged ? undefined : "border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"}
    >
      <Icon icon={Flag} size="sm" className={isFlagged ? "fill-current" : undefined} />
      {isFlagged ? "Flagged" : "Flag"}
    </ActionForm>
  );
}
