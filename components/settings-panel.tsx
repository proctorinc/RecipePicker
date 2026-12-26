import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";

import { AppTransitionLink } from "@/components/app-transition-link";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/** One flat panel on a settings page. Pass `order` to have it rise in with the page. */
export function SettingsPanel({
  title,
  description,
  actions,
  id,
  order,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
  order?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-[calc(var(--shell-top)+1rem)] rounded-panel bg-card p-5 text-card-foreground md:p-6",
        order !== undefined && "animate-rise stagger",
        className,
      )}
      style={order !== undefined ? { "--i": order } as CSSProperties : undefined}
    >
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={cn("min-w-0 flex-1 space-y-1", description && "basis-52")}>
            {title ? <h2 className="text-xl font-bold leading-tight">{title}</h2> : null}
            {description ? <p className="max-w-2xl text-[0.9375rem] text-muted-foreground">{description}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children ? <div className={cn((title || actions) && "mt-4 empty:hidden")}>{children}</div> : null}
    </section>
  );
}

/** Links to other pages, one per row, divided by hairlines. */
export function SettingsLinkGroup({ children, order }: { children: ReactNode; order: number }) {
  return (
    <ul
      className="animate-rise stagger divide-y divide-border rounded-panel bg-card px-5"
      style={{ "--i": order } as CSSProperties}
    >
      {children}
    </ul>
  );
}

export function SettingsLinkRow({
  href,
  icon,
  label,
  value,
  needsAttention = false,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  value?: ReactNode;
  needsAttention?: boolean;
}) {
  return (
    <li>
      <AppTransitionLink
        href={href}
        className="group flex min-h-[3.75rem] items-center gap-4 rounded-tile outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring active:opacity-60"
        pendingClassName="opacity-60"
      >
        <Icon icon={icon} size="md" className="text-muted-foreground" />
        <span className="shrink-0 font-semibold">{label}</span>
        <span className={cn("ml-auto min-w-0 truncate", needsAttention ? "font-medium text-warning" : "text-muted-foreground")}>
          {value}
        </span>
        <SettingsChevron />
      </AppTransitionLink>
    </li>
  );
}

export function SettingsChevron() {
  return (
    <Icon
      icon={ChevronRight}
      size="sm"
      className="text-muted-foreground transition-transform duration-200 ease-kitchen group-hover:translate-x-0.5"
    />
  );
}

/** Label on the left, value on the right. */
export function FactList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("divide-y divide-border", className)}>{children}</dl>;
}

export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-6 py-2.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

export function Notice({ tone = "neutral", children, className }: { tone?: "neutral" | "warning" | "destructive"; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-tile px-4 py-3 text-[0.9375rem]",
        tone === "neutral" && "bg-secondary text-secondary-foreground",
        tone === "warning" && "bg-warning/15",
        tone === "destructive" && "bg-destructive/10 text-destructive",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-muted-foreground">{children}</p>;
}
