/**
 * Hosts the image optimizer may fetch from. Anything else is loaded directly by
 * the browser, because an open list would let anyone spend our image quota.
 */
export const OPTIMIZED_IMAGE_HOSTS = ["i.pinimg.com", "*.public.blob.vercel-storage.com"];

export function canOptimizeImage(src: string) {
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  try {
    const url = new URL(src);
    return url.protocol === "https:" && !url.port && OPTIMIZED_IMAGE_HOSTS.some((host) =>
      host.startsWith("*.")
        ? /^[^.]+$/.test(url.hostname.slice(0, -(host.length - 1))) && url.hostname.endsWith(host.slice(1))
        : url.hostname === host);
  } catch {
    return false;
  }
}
