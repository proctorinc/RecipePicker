import type { Metadata } from "next";
import type { ReactNode } from "react";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { LocalDateTime } from "@/components/local-date-time";
import { PageIntro, PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { joinHouseholdInviteAction } from "@/lib/actions/operations";
import { getHouseholdInvitePreview } from "@/lib/server/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Join a kitchen",
  robots: { index: false, follow: false },
};

// This page sits outside the (app) group on purpose: that layout creates a
// kitchen for anyone who has none, which an invited cook does not need.
export default async function JoinHouseholdPage({ params }: { params: Promise<{ inviteToken: string }> }) {
  const [{ inviteToken }, { userId, redirectToSignIn }] = await Promise.all([params, auth()]);
  if (!userId) return redirectToSignIn({ returnBackUrl: `/join/${encodeURIComponent(inviteToken)}` });

  const invite = await getHouseholdInvitePreview({ inviteToken, clerkUserId: userId });

  if (invite.status === "ready") {
    return (
      <JoinCard
        title={invite.householdName}
        description={<>This link expires on <LocalDateTime value={invite.expiresAt} />.</>}
      >
        <p className="text-sm text-muted-foreground">
          Joining this kitchen will give you access to the same synced boards, recipes, and Pinterest connection state.
          {invite.currentHouseholdName ? ` You will leave ${invite.currentHouseholdName}.` : null}
        </p>
        <ActionForm action={joinHouseholdInviteAction} fields={{ inviteToken }} buttonVariant="default">
          Join kitchen
        </ActionForm>
      </JoinCard>
    );
  }

  const titles = {
    already_member: "You're already in this kitchen",
    invalid_invite: "This invite can't be used",
    sole_owner_blocked: "You can't join right now",
  };
  return (
    <JoinCard title={titles[invite.status]} description={invite.message}>
      <Button asChild>
        <Link href="/" prefetch={false}>Go to my kitchen</Link>
      </Button>
    </JoinCard>
  );
}

function JoinCard({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <main className="min-h-screen px-4 py-8 sm:px-6 sm:py-12">
      <PageShell>
        <PageIntro
          title="Join shared kitchen"
          description="Accept an invite to share one Pinterest-backed recipe space with another cook."
        />
        <Card className="max-w-2xl bg-white/90">
          <CardHeader>
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">{children}</CardContent>
        </Card>
      </PageShell>
    </main>
  );
}
