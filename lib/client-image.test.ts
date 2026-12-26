import { afterEach, describe, expect, it, vi } from "vitest";

import { downscaleImageFile } from "@/lib/client-image";
import { MAX_UPLOAD_BYTES } from "@/lib/upload-limits";

const photo = (bytes: number, type = "image/jpeg") => new File([new Uint8Array(bytes)], "dinner.HEIC", { type });

function stubCanvas(encode: (type: string, quality: number) => Blob | null) {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn() }),
    toBlob: (done: (blob: Blob | null) => void, type: string, quality: number) => done(encode(type, quality)),
  };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() }));
  vi.stubGlobal("document", { createElement: () => canvas });
  return canvas;
}

afterEach(() => vi.unstubAllGlobals());

describe("downscaleImageFile", () => {
  it("keeps small files and files it cannot decode", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("no decoder")));
    const small = photo(1_000);
    const broken = photo(6_000_000);
    expect(await downscaleImageFile(small)).toBe(small);
    expect(await downscaleImageFile(broken)).toBe(broken);
  });

  it("resizes, and falls back to JPEG where WebP cannot be encoded", async () => {
    const canvas = stubCanvas((type) => new Blob([new Uint8Array(500_000)], { type: type === "image/webp" ? "image/png" : type }));
    const result = await downscaleImageFile(photo(6_000_000, "image/heic"));
    expect(result).toMatchObject({ name: "dinner.jpg", type: "image/jpeg", size: 500_000 });
    expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
  });

  it("lowers quality until the result fits", async () => {
    stubCanvas((type, quality) => new Blob([new Uint8Array(quality > 0.8 ? 5_000_000 : 900_000)], { type }));
    expect((await downscaleImageFile(photo(9_000_000))).size).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
  });
});
