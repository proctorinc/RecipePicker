import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export function PageShell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("mx-auto flex w-full max-w-5xl flex-col gap-5 md:gap-7", className)}>
      {children}
    </section>
  );
}

export function PageIntro({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  /** Kept so existing pages compile; titles stand on their own without an icon. */
  icon?: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <header className="flex animate-rise flex-wrap items-center justify-between gap-x-6 gap-y-3 px-1.5 pt-3 md:pt-6">
      <div className="space-y-1.5">
        <h1 className="text-[2.125rem] font-bold leading-[1.08] md:text-5xl">{title}</h1>
        {description ? <p className="max-w-2xl text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
    </header>
  );
}
