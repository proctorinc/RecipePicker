import type { ReactNode } from "react";
import { Plus } from "lucide-react";

import { AppShellProgress } from "@/components/app-route-transition";
import { AppShellUserButton } from "@/components/app-shell-user-button";
import { AppTransitionLink } from "@/components/app-transition-link";
import { DesktopNav } from "@/components/desktop-nav";
import { KitchenSummaryMenu } from "@/components/kitchen-summary-menu";
import { MobileAwareAppHeader } from "@/components/mobile-aware-app-header";
import { MobileNav } from "@/components/mobile-nav";
import { RecipeHeaderBackButton, RecipeHeaderBackButtonProvider } from "@/components/recipe-header-back-button";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { HouseholdCookRatingView } from "@/types/view-models";

export async function AppShell({
  children,
  householdName,
  householdLogoUrl,
  cooks,
  topContent,
  showAiPicker = false,
  showSettings = true,
  mobileProfileLinksToSettings = false,
}: {
  children: ReactNode;
  householdName: string;
  householdLogoUrl: string | null;
  cooks: HouseholdCookRatingView[];
  topContent?: ReactNode;
  showAiPicker?: boolean;
  showSettings?: boolean;
  mobileProfileLinksToSettings?: boolean;
}) {
  const kitchen = { householdName, householdLogoUrl, cooks, showAiPicker };

  const addButton = (
    <Button asChild size="icon" aria-label="Add recipes" title="Add recipes">
      <AppTransitionLink href="/recipe/new">
        <Icon icon={Plus} size="md" />
      </AppTransitionLink>
    </Button>
  );

  return (
    <RecipeHeaderBackButtonProvider>
      <AppShellProgress />
      {/* `isolate` keeps page glows above the page background and below its content. */}
      <div className="relative isolate min-h-screen">
        <MobileAwareAppHeader mobileLogo={<KitchenSummaryMenu {...kitchen} size="small" />} mobileAction={addButton}>
          <div className="mx-auto grid h-[5.5rem] max-w-[82rem] grid-cols-[1fr_auto_1fr] items-center gap-4 px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-1">
              <RecipeHeaderBackButton />
              <KitchenSummaryMenu {...kitchen} size="large" />
            </div>
            <DesktopNav showAiPicker={showAiPicker} showSettings={showSettings} />
            <div className="flex items-center justify-end gap-3">
              {addButton}
              <AppShellUserButton />
            </div>
          </div>
        </MobileAwareAppHeader>

        <main className="mx-auto flex w-full max-w-[76rem] flex-col px-3 pb-32 pt-[var(--shell-top)] md:px-6 md:pb-16 lg:px-8">
          {topContent ? <div className="w-screen self-center">{topContent}</div> : null}
          {children}
        </main>
        <MobileNav profileLinksToSettings={mobileProfileLinksToSettings} />
      </div>
    </RecipeHeaderBackButtonProvider>
  );
}
