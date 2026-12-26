"use client";

import type { ComponentProps } from "react";
import { usePathname } from "next/navigation";

import { AppTransitionLink } from "@/components/app-transition-link";

export function ShellNavLink({ href, ...props }: Omit<ComponentProps<typeof AppTransitionLink>, "href"> & { href: string }) {
  const pathname = usePathname();
  const isCurrent = href === "/" ? pathname === "/" : pathname.startsWith(href);

  return <AppTransitionLink {...props} href={href} aria-current={isCurrent ? "page" : undefined} />;
}
