import { cn } from "@/lib/utils";

/** The logo: a spoon cut out of a plate. It takes the text colour; set the size with `size-*`. */
export function SpoonMark({ className }: { className?: string }) {
  return (
    <svg viewBox="88 88 336 336" fill="currentColor" aria-hidden="true" focusable="false" className={cn("block shrink-0", className)}>
      <path
        transform="rotate(42 256 256)"
        d="M271 423.3A168 168 0 1 0 241 423.3L245 254.4A50 66 0 1 1 267 254.4Z"
      />
    </svg>
  );
}

/** The logo at full size, for screens that stand outside a kitchen. */
export function KitchenMark() {
  return <SpoonMark className="mx-auto size-20 text-primary" />;
}
