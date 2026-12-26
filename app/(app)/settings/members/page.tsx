import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LocalDateTime } from "@/components/local-date-time";
import { KitchenSettingsForm } from "@/components/kitchen-settings-form";
import { KitchenInviteButton } from "@/components/kitchen-invite-button";
import { MembershipActionButton } from "@/components/membership-action-button";
import { PendingInviteCook } from "@/components/pending-invite-cook";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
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
    <div className="space-y-6">
      {canManageSettings ? (
        <Card>
          <CardContent className="p-4 sm:p-6">
            <KitchenSettingsForm
              name={context.householdName}
              logoUrl={context.householdLogoUrl}
            />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div className="space-y-1.5">
            <CardTitle>Cooks</CardTitle>
            <CardDescription>
              {canManageSettings
                ? "Can't have too many cooks in this kitchen! Share to add more people to your family"
                : `Everyone who cooks in ${context.householdName}`}
            </CardDescription>
          </div>
          {isOwner ? (
            <KitchenInviteButton
              kitchenName={context.householdName}
              inviteUrl={inviteUrl}
            />
          ) : null}
        </CardHeader>
        <CardContent>
          <div className="space-y-3 md:hidden">
            {members.map((member) => (
              <div
                key={member.clerkUserId}
                className="rounded-2xl border border-border/60 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CookAvatar name={member.name} imageUrl={member.imageUrl} />
                    <span className="font-medium">{member.name}</span>
                    {member.isCurrentUser ? (
                      <Badge variant="outline">You</Badge>
                    ) : null}
                  </div>
                  <Badge
                    variant={member.role === "owner" ? "success" : "secondary"}
                  >
                    {member.role === "owner" ? "Owner" : "Cook"}
                  </Badge>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Joined <LocalDateTime value={member.joinedAt} />
                </p>
                {isOwner ? <CookActions member={member} className="mt-3" /> : null}
              </div>
            ))}
          </div>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Joined</TableHead>
                  {isOwner ? (
                    <TableHead><span className="sr-only">Actions</span></TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((member) => (
                  <TableRow key={member.clerkUserId}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <CookAvatar
                          name={member.name}
                          imageUrl={member.imageUrl}
                        />
                        <span className="font-medium">{member.name}</span>
                        {member.isCurrentUser ? (
                          <Badge variant="outline">You</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          member.role === "owner" ? "success" : "secondary"
                        }
                      >
                        {member.role === "owner" ? "Owner" : "Cook"}
                      </Badge>
                    </TableCell>
                    <TableCell><LocalDateTime value={member.joinedAt} /></TableCell>
                    {isOwner ? (
                      <TableCell>
                        <CookActions member={member} className="justify-end" />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {latestInvite && inviteUrl ? (
            <div className="mt-3">
              <PendingInviteCook
                inviteToken={latestInvite.inviteToken}
                inviteUrl={inviteUrl}
                expiresAt={latestInvite.expiresAt}
              />
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leave kitchen</CardTitle>
          <CardDescription>
            {leaveBlockedReason ??
              "You'll lose access to this kitchen's recipes, boards and history. Your reviews stay with the kitchen."}
          </CardDescription>
        </CardHeader>
        {leaveBlockedReason ? null : (
          <CardContent>
            <MembershipActionButton
              action={leaveKitchenAction}
              fields={{ householdId: context.householdId }}
              confirmMessage={`Leave ${context.householdName}? You'll lose access to its recipes, and you'll need a new invite to come back.`}
              variant="destructive"
            >
              Leave kitchen
            </MembershipActionButton>
          </CardContent>
        )}
      </Card>
    </div>
  );
}

function CookActions({ member, className }: { member: HouseholdMemberView; className?: string }) {
  if (member.isCurrentUser || member.role === "owner") return null;

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <MembershipActionButton
        action={transferKitchenOwnershipAction}
        fields={{ clerkUserId: member.clerkUserId }}
        confirmMessage={`Make ${member.name} the owner? You'll become a cook and won't be able to manage this kitchen's settings, invites or connections.`}
        variant="outline"
        size="sm"
      >
        Make owner
      </MembershipActionButton>
      <MembershipActionButton
        action={removeKitchenCookAction}
        fields={{ clerkUserId: member.clerkUserId }}
        confirmMessage={`Remove ${member.name} from this kitchen? They'll lose access right away. Their reviews and meal history stay.`}
        variant="ghost"
        size="sm"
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
        className="h-9 w-9 shrink-0 rounded-full object-cover"
      />
    );
  }

  return (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
