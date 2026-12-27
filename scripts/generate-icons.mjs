// Draws every favicon, app icon and the link preview from the spoon logo.
// Run `node scripts/generate-icons.mjs` after changing the shape or colours,
// and keep the path in step with components/kitchen-mark.tsx.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OLIVE = "#5F6430";
const CREAM = "#FBF1E4";

const MARK = "M271 423.3A168 168 0 1 0 241 423.3L245 254.4A50 66 0 1 1 267 254.4Z";
// A wider spoon, so it survives at browser-tab sizes.
const SMALL_MARK = "M279 422.4A168 168 0 1 0 233 422.4L239 257A58 72 0 1 1 273 257Z";

/** `scale` is the share of the tile that the 336-unit plate fills. */
function tile({ mark = MARK, scale = 0.656, radius = 0, background = OLIVE, color = CREAM }) {
  const size = (scale * 512) / 336;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${
    background ? `<rect width="512" height="512" rx="${radius}" fill="${background}"/>` : ""
  }<path fill="${color}" transform="translate(256 256) scale(${size.toFixed(4)}) rotate(42) translate(-256 -256)" d="${mark}"/></svg>`;
}

function png(svg, size) {
  return sharp(Buffer.from(svg), { density: 288 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico file is a small directory followed by ordinary PNGs. */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

const favicon = tile({ mark: SMALL_MARK, scale: 0.8, radius: 116 });
const rounded = tile({ radius: 116 });
const square = tile({});
// Android crops maskable icons to a circle that is 80% of the tile.
const maskable = tile({ scale: 0.56 });
const monochrome = tile({ scale: 0.56, background: null, color: "#FFFFFF" });

const write = (file, data) => writeFile(path.join(ROOT, file), data);
await mkdir(path.join(ROOT, "public/icons"), { recursive: true });

await Promise.all([
  write("app/icon.svg", favicon),
  write("app/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(favicon, size) }))))),
  // iOS rounds the corners itself.
  write("app/apple-icon.png", await png(square, 180)),
  write("public/icons/icon-192.png", await png(rounded, 192)),
  write("public/icons/icon-512.png", await png(rounded, 512)),
  write("public/icons/icon-maskable-192.png", await png(maskable, 192)),
  write("public/icons/icon-maskable-512.png", await png(maskable, 512)),
  write("public/icons/icon-monochrome-512.png", await png(monochrome, 512)),
  write(
    "app/opengraph-image.png",
    await sharp({ create: { width: 1200, height: 630, channels: 3, background: OLIVE } })
      .composite([{ input: await png(tile({ scale: 1, background: null }), 340) }])
      .png({ compressionLevel: 9 })
      .toBuffer(),
  ),
]);
