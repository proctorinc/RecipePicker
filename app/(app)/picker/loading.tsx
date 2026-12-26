import { PageGlow } from "@/components/page-glow";
import { PageShell } from "@/components/page-shell";

export default function PickerLoading() {
  return (
    <PageShell className="max-w-6xl">
      <PageGlow />
      <h1 className="px-1.5 pt-3 text-[2.125rem] font-bold leading-[1.08] md:pt-6 md:text-5xl">What should we cook?</h1>
      <div aria-hidden="true" className="space-y-5">
        <div className="h-14 rounded-full bg-card md:h-16" />
        <div className="mx-auto aspect-[10/11] w-[min(78vw,20rem)] animate-pulse rounded-panel bg-secondary md:aspect-[4/5] md:w-[23rem]" />
      </div>
    </PageShell>
  );
}
