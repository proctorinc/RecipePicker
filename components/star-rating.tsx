import { cn } from "@/lib/utils";

/** Five stars filled to `value`. Decorative: show the number beside it. Sized by the text size. */
export function StarRating({ value, className }: { value: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center gap-0.5 text-xl leading-none", className)}>
      {Array.from({ length: 5 }, (_, index) => (
        <Star key={index} fill={value - index} />
      ))}
    </span>
  );
}

/** One star, filled from the left by a share between 0 and 1. */
export function Star({ fill, className }: { fill: number; className?: string }) {
  const percent = Math.max(0, Math.min(1, fill)) * 100;

  return (
    <span className={cn("relative block size-[1em]", className)}>
      <StarShape className="text-input" />
      <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${percent}%` }}>
        <StarShape className="text-gold" />
      </span>
    </span>
  );
}

function StarShape({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("block size-[1em] max-w-none", className)} fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round">
      <path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" />
    </svg>
  );
}
