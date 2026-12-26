import { ALLOWED_UPLOAD_IMAGE_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

const SMALL_ENOUGH_BYTES = 1_000_000;
const ATTEMPTS = [
  { maxDimension: 1600, quality: 0.85 },
  { maxDimension: 1600, quality: 0.7 },
  { maxDimension: 1200, quality: 0.6 },
];

/**
 * Shrinks a photo in the browser before upload. Returns the original file when
 * it is already small or the browser cannot decode it, so callers must still
 * check the size of the result.
 */
export async function downscaleImageFile(file: File): Promise<File> {
  if (file.size <= SMALL_ENOUGH_BYTES && ALLOWED_UPLOAD_IMAGE_TYPES.includes(file.type)) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }

  try {
    for (const { maxDimension, quality } of ATTEMPTS) {
      const blob = await encode(bitmap, maxDimension, quality);
      if (!blob || blob.size > MAX_UPLOAD_BYTES) continue;
      if (blob.size >= file.size && file.size <= MAX_UPLOAD_BYTES && ALLOWED_UPLOAD_IMAGE_TYPES.includes(file.type)) {
        return file;
      }
      const baseName = file.name.replace(/\.[^.]*$/, "") || "image";
      const extension = blob.type === "image/webp" ? "webp" : "jpg";
      return new File([blob], `${baseName}.${extension}`, { type: blob.type });
    }
    return file;
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}

async function encode(bitmap: ImageBitmap, maxDimension: number, quality: number) {
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  const webp = await toBlob(canvas, "image/webp", quality);
  if (webp?.type === "image/webp") return webp;

  // Safari cannot encode WebP. JPEG has no transparency, so put white behind it.
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return toBlob(canvas, "image/jpeg", quality);
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}
