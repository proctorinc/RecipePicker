import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { PageIntro } from "@/components/page-shell";
import { Fact, FactList, SettingsPanel } from "@/components/settings-panel";
import { Badge } from "@/components/ui/badge";
import { updateRoleOverrideAction, updateSubscriptionTierAction } from "@/lib/actions/operations";
import { getCurrentUserAccess } from "@/lib/server/access";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const access = await getCurrentUserAccess();

  if (!access.isActualAdmin) {
    notFound();
  }

  const nextTier = access.subscriptionTier === "premium" ? "free" : "premium";

  return (
    <>
      <PageIntro title="Admin" />

      <SettingsPanel title="Subscription" order={1}>
        <FactList>
          <Fact label="Tier">
            <Badge variant={access.isPremium ? "success" : "secondary"}>{capitalize(access.subscriptionTier)}</Badge>
          </Fact>
          <Fact label="AI settings">{access.isPremium ? "Can be edited" : "Read-only"}</Fact>
        </FactList>
        <ActionForm
          action={updateSubscriptionTierAction}
          fields={{ subscriptionTier: nextTier }}
          buttonVariant={access.isPremium ? "secondary" : "default"}
          className="mt-3"
        >
          Switch to {nextTier}
        </ActionForm>
      </SettingsPanel>

      <SettingsPanel
        title="View the app as"
        description="Changes what you see, not what you can do. You always keep this page."
        order={2}
      >
        <div className="grid max-w-md grid-cols-3 gap-2">
          {(["user", "owner", "admin"] as const).map((role) => (
            <ActionForm
              key={role}
              action={updateRoleOverrideAction}
              fields={{ appRole: role }}
              buttonVariant={access.appRole === role ? "default" : "secondary"}
              buttonClassName="w-full px-3"
            >
              <span className="sr-only">View as </span>{capitalize(role)}
            </ActionForm>
          ))}
        </div>
        <FactList className="mt-3">
          <Fact label="Your real role">{capitalize(access.actualAppRole)}</Fact>
          <Fact label="Viewing as">
            {access.roleOverride ? `${capitalize(access.roleOverride)} (preview)` : "Your real role"}
          </Fact>
        </FactList>
      </SettingsPanel>
    </>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
