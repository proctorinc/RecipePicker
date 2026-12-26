/** Vercel rejects request bodies over about 4.5 MB, so uploads must stay below that. */
export const MAX_UPLOAD_BYTES = 4_000_000;
export const MAX_UPLOAD_LABEL = "4 MB";
export const ALLOWED_UPLOAD_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
