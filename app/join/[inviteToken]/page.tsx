import type { Metadata } from "next";
import type { ReactNode } from "react";
import { auth } from "@clerk/nextjs/server";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { LocalDateTime } from "@/components/local-date-time";
import { Button } from "@/components/ui/button";
import { WelcomeScreen } from "@/components/welcome-screen";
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
        title={`Join ${invite.householdName}`}
        description={<>This link expires on <LocalDateTime value={invite.expiresAt} />.</>}
      >
        <p>
          You'll share one recipe library with everyone in this kitchen.
          {invite.currentHouseholdName ? ` You will leave ${invite.currentHouseholdName}.` : null}
        </p>
        <ActionForm action={joinHouseholdInviteAction} fields={{ inviteToken }} buttonSize="lg" buttonClassName="w-full">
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
      <Button asChild size="lg" className="w-full">
        <Link href="/" prefetch={false}>Go to my kitchen</Link>
      </Button>
    </JoinCard>
  );
}

function JoinCard({ title, description, children }: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <WelcomeScreen>
      <section className="w-full max-w-md space-y-5 rounded-panel bg-card p-6 text-center">
        <div className="space-y-2">
          <h1 className="text-[2.125rem] font-bold leading-[1.08]">{title}</h1>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {children}
      </section>
    </WelcomeScreen>
  );
}
