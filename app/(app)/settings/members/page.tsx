import { Badge } from "@/components/ui/badge";
import { LocalDateTime } from "@/components/local-date-time";
import { KitchenSettingsForm } from "@/components/kitchen-settings-form";
import { KitchenInviteButton } from "@/components/kitchen-invite-button";
import { MembershipActionButton } from "@/components/membership-action-button";
import { PageIntro } from "@/components/page-shell";
import { PendingInviteCook } from "@/components/pending-invite-cook";
import { SettingsPanel } from "@/components/settings-panel";
import { getHouseholdInviteUrl } from "@/lib/household-invite-url";
import {
  leaveKitchenAction,
  removeKitchenCookAction,
  transferKitchenOwnershipAction,
} from "@/lib/actions/operations";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { getHouseholdMembersView, getLatestInvite } from "@/lib/server/queries";
import type { HouseholdMemberView } from "@/types/view-models";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const [context, access] = await Promise.all([
    requireHouseholdContext(),
    getCurrentUserAccess(),
  ]);
  const isOwner = context.role === "owner";
  // Every cook can open this page to leave, but only managers see kitchen details and invites.
  const canManageSettings = isOwner || access.isActualAdmin;
  const [members, latestInvite] = await Promise.all([
    getHouseholdMembersView(),
    canManageSettings ? getLatestInvite() : null,
  ]);
  const hasOtherOwner = members.some((member) => member.role === "owner" && !member.isCurrentUser);
  const leaveBlockedReason = members.length <= 1
    ? "You're the only person in this kitchen, so you can't leave. Nobody would be left to own its recipes and settings."
    : isOwner && !hasOtherOwner
      ? "You're the only owner. Make another cook the owner before you leave."
      : null;
  const inviteUrl = latestInvite
    ? getHouseholdInviteUrl(latestInvite.inviteToken)
    : null;

  return (
    <>
      <PageIntro title="Kitchen" />

      {canManageSettings ? (
        <SettingsPanel order={1}>
          <KitchenSettingsForm
            name={context.householdName}
            logoUrl={context.householdLogoUrl}
          />
        </SettingsPanel>
      ) : null}

      <SettingsPanel
        id="members"
        title="Members"
        order={2}
        actions={isOwner ? (
          <KitchenInviteButton kitchenName={context.householdName} inviteUrl={inviteUrl} />
        ) : null}
      >
        <ul className="divide-y divide-border">
          {members.map((member) => (
            <li key={member.clerkUserId} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-1 last:pb-0">
              <CookAvatar name={member.name} imageUrl={member.imageUrl} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">
                  {member.name}
                  {member.isCurrentUser ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  Joined <LocalDateTime value={member.joinedAt} />
                </p>
              </div>
              <Badge variant={member.role === "owner" ? "success" : "secondary"}>
                {member.role === "owner" ? "Owner" : "Cook"}
              </Badge>
              {isOwner ? <CookActions member={member} /> : null}
            </li>
          ))}
          {latestInvite && inviteUrl ? (
            <li className="pt-4">
              <PendingInviteCook
                inviteToken={latestInvite.inviteToken}
                inviteUrl={inviteUrl}
                expiresAt={latestInvite.expiresAt}
              />
            </li>
          ) : null}
        </ul>
      </SettingsPanel>

      <SettingsPanel
        title="Leave kitchen"
        order={3}
        description={leaveBlockedReason ??
          "You'll lose access to this kitchen's recipes, boards and history. Your reviews stay with the kitchen."}
      >
        {leaveBlockedReason ? null : (
          <MembershipActionButton
            action={leaveKitchenAction}
            fields={{ householdId: context.householdId }}
            confirmMessage={`Leave ${context.householdName}? You'll lose access to its recipes, and you'll need a new invite to come back.`}
            variant="destructive"
          >
            Leave kitchen
          </MembershipActionButton>
        )}
      </SettingsPanel>
    </>
  );
}

function CookActions({ member }: { member: HouseholdMemberView }) {
  if (member.isCurrentUser || member.role === "owner") return null;

  return (
    <div className="flex basis-full gap-2 pl-[3.75rem] sm:basis-auto sm:pl-0">
      <MembershipActionButton
        action={transferKitchenOwnershipAction}
        fields={{ clerkUserId: member.clerkUserId }}
        confirmMessage={`Make ${member.name} the owner? You'll become a cook and won't be able to manage this kitchen's settings, invites or connections.`}
        variant="secondary"
      >
        Make owner
      </MembershipActionButton>
      <MembershipActionButton
        action={removeKitchenCookAction}
        fields={{ clerkUserId: member.clerkUserId }}
        confirmMessage={`Remove ${member.name} from this kitchen? They'll lose access right away. Their reviews and meal history stay.`}
        variant="ghost"
      >
        Remove
      </MembershipActionButton>
    </div>
  );
}

function CookAvatar({
  name,
  imageUrl,
}: {
  name: string;
  imageUrl: string | null;
}) {
  if (imageUrl) {
    return (
      // Clerk profile images are displayed as the cook's avatar.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imageUrl}
        alt=""
        className="size-11 shrink-0 rounded-full object-cover"
      />
    );
  }

  return (
    <span
      aria-hidden
      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-lg font-semibold text-secondary-foreground"
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
