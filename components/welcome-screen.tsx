import type { ReactNode } from "react";

import { KitchenMark } from "@/components/kitchen-mark";
import { PageGlow } from "@/components/page-glow";

/** A warm full page with the spoon logo, for sign-in, sign-up and invites. */
export function WelcomeScreen({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-dvh flex-col items-center justify-center gap-7 px-3 py-12">
      <PageGlow />
      <div className="animate-pop">
        <KitchenMark />
      </div>
      <div className="flex w-full animate-rise flex-col items-center">{children}</div>
    </main>
  );
}
