import { canOptimizeImage } from "@/lib/image-hosts";

/** A photo's colours, blurred, bleeding out from behind the header. Strong at night, faint by day. */
export function PageGlow({ imageUrl, color }: { imageUrl?: string | null; color?: string | null }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem] overflow-hidden">
      <div
        className="page-glow absolute -inset-x-16 -top-16 bottom-0 animate-fade bg-cover bg-top"
        style={{
          backgroundColor: color ?? "#8a5a2b",
          // The blur hides all detail, so the smallest optimized size is enough.
          backgroundImage: imageUrl
            ? `url("${canOptimizeImage(imageUrl) ? `/_next/image?url=${encodeURIComponent(imageUrl)}&w=64&q=75` : encodeURI(imageUrl)}")`
            : undefined,
        }}
      />
    </div>
  );
}
