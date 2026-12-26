import type { ReactNode } from "react";

/** Fades each page in. Only opacity: a transform would break the fixed elements inside. */
export default function PageTransition({ children }: { children: ReactNode }) {
  return <div className="animate-fade">{children}</div>;
}
