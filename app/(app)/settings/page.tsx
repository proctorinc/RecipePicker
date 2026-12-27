import type { CSSProperties } from "react";
import { BookOpen, Carrot, House, Pin, ShieldCheck, Sparkles, UsersRound, WandSparkles } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { PageIntro } from "@/components/page-shell";
import { SettingsChevron, SettingsLinkGroup, SettingsLinkRow, SettingsPanel } from "@/components/settings-panel";
import { ThemeSwitch } from "@/components/theme";
import { type AiConnectionStatus, getHouseholdAiConnectionSummary } from "@/lib/server/ai-provider";
import { getCurrentUserAccess } from "@/lib/server/access";
import { requireHouseholdContext } from "@/lib/server/auth";
import { type PinterestConnectionStatus, getPinterestConnectionSummary } from "@/lib/server/pinterest";
import {
  getDashboardSummary,
  getHouseholdMembersView,
  getStoredBoards,
} from "@/lib/server/queries";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [context, access] = await Promise.all([
    requireHouseholdContext(),
    getCurrentUserAccess(),
  ]);
  const canManageIntegrations = context.role === "owner" || access.isActualAdmin;
  const [members, managed] = await Promise.all([
    getHouseholdMembersView(),
    canManageIntegrations ? getManagedSettings(context.householdId) : null,
  ]);
  const me = members.find((member) => member.isCurrentUser);

  return (
    <>
      <PageIntro title="Settings" />

      <AppTransitionLink
        href="/settings/profile"
        className="group flex animate-rise items-center gap-4 rounded-panel bg-card p-5 outline-none transition-opacity stagger focus-visible:ring-2 focus-visible:ring-ring active:opacity-60"
        pendingClassName="opacity-60"
        style={{ "--i": 1 } as CSSProperties}
      >
        <ProfilePhoto name={me?.name ?? "Me"} imageUrl={me?.imageUrl ?? null} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-2xl font-bold leading-tight">{me?.name ?? "My profile"}</span>
          <span className="block text-muted-foreground">Photo, email and password</span>
        </span>
        <SettingsChevron />
      </AppTransitionLink>

      <SettingsPanel title="Appearance" order={2}>
        <ThemeSwitch className="max-w-md" />
      </SettingsPanel>

      <SettingsLinkGroup order={3}>
        {canManageIntegrations ? (
          <SettingsLinkRow href="/settings/members" icon={House} label="Kitchen" value={context.householdName} />
        ) : null}
        <SettingsLinkRow href="/settings/members#members" icon={UsersRound} label="Members" value={members.length} />
        {managed ? (
          <SettingsLinkRow href="/settings/pinterest" icon={Pin} label="Pinterest" {...describePinterest(managed.pinterest.status, managed.syncedBoardCount)} />
        ) : null}
      </SettingsLinkGroup>

      {managed ? (
        <SettingsLinkGroup order={4}>
          <SettingsLinkRow href="/settings/ingredients" icon={Carrot} label="Ingredients" {...describeReviews(managed.ingredientReviews)} />
          <SettingsLinkRow href="/settings/ai" icon={Sparkles} label="AI" {...describeAi(managed.ai.status, managed.ai.providerLabel)} />
          <SettingsLinkRow href="/settings/recipes" icon={BookOpen} label="Recipes" {...describeReviews(managed.recipeReviews)} />
        </SettingsLinkGroup>
      ) : null}

      {access.isPremium || access.isActualAdmin ? (
        <SettingsLinkGroup order={5}>
          {access.isPremium ? <SettingsLinkRow href="/picker" icon={WandSparkles} label="AI picker" /> : null}
          {access.isActualAdmin ? <SettingsLinkRow href="/settings/admin" icon={ShieldCheck} label="Admin" /> : null}
        </SettingsLinkGroup>
      ) : null}
    </>
  );
}

async function getManagedSettings(householdId: string) {
  const [summary, pinterest, ai, boards] = await Promise.all([
    getDashboardSummary(),
    getPinterestConnectionSummary(householdId),
    getHouseholdAiConnectionSummary(householdId),
    getStoredBoards(),
  ]);

  return {
    pinterest,
    ai,
    syncedBoardCount: boards.filter((board) => board.syncEnabled).length,
    recipeReviews: summary.pendingRecipes + summary.failedRecipes + summary.reviewNeeded,
    ingredientReviews: summary.pendingIngredients,
  };
}

function ProfilePhoto({ name, imageUrl }: { name: string; imageUrl: string | null }) {
  if (imageUrl) {
    return (
      // Clerk profile images are displayed as the cook's avatar.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={imageUrl} alt="" className="size-14 shrink-0 rounded-full object-cover" />
    );
  }

  return (
    <span aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-full bg-secondary text-2xl font-bold text-secondary-foreground">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function describePinterest(status: PinterestConnectionStatus, syncedBoardCount: number) {
  if (status === "not_connected") return { value: "Not connected" };
  if (status !== "active") return { value: "Needs attention", needsAttention: true };
  if (syncedBoardCount === 0) return { value: "Choose boards", needsAttention: true };
  return { value: `${syncedBoardCount} ${syncedBoardCount === 1 ? "board" : "boards"}` };
}

function describeAi(status: AiConnectionStatus, providerLabel: string | null) {
  if (status === "not_connected") return { value: "Not set up" };
  if (status !== "active") return { value: "Needs attention", needsAttention: true };
  return { value: providerLabel ?? "Connected" };
}

function describeReviews(count: number) {
  return count > 0 ? { value: `${count.toLocaleString("en-US")} to review`, needsAttention: true } : { value: "All good" };
}
