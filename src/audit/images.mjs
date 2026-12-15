/**
 * Images: alt text, reserved dimensions, files heavy enough to slow the page, and rasters served
 * without the framework's image optimisation.
 */
import { finding, isIndexable, readHref } from "./check.mjs";
import { imageFix, linkWhere } from "./fixes.mjs";

export const CHECKS = {
  "images.alt.missing": "Every image has an `alt` attribute",
  "images.dimensions.missing": "Every image reserves its space (width and height)",
  "images.large-file": "No image file is over 300 KB",
  "images.format": "Large rasters are served in a modern format",
};

export const LARGE_IMAGE_BYTES = 300_000;
export const RASTER_BYTES = 100_000;

const kb = (bytes) => `${Math.round(bytes / 1000)} KB`;
const shortSrc = (src) => (src.length > 80 ? `${src.slice(0, 40)}…${src.slice(-30)}` : src) || "(no src)";
const TRACKER = /(^|[/.])(pixel|track|beacon|analytics|collect)\b|facebook\.com\/tr|\.gif\?/i;

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function imageChecks(pages, site) {
  const out = [];
  for (const page of pages) {
    if (!isIndexable(page, site)) continue;
    for (const img of page.images) {
      if (img.spread || TRACKER.test(img.src)) continue;
      const at = { page, file: img.file ?? page.file, line: img.line, target: shortSrc(img.src) };
      if (img.alt === null && !img.hidden) {
        out.push(finding("images.alt.missing", "fail", `Image ${shortSrc(img.src)} has no \`alt\` attribute.`, `Add \`alt\` text that says what the image shows at ${linkWhere(img, page)} (\`alt=""\` if it is decoration).`, at));
      }
      if ((!img.width || !img.height) && !img.component && !/^data:/.test(img.src)) {
        out.push(finding("images.dimensions.missing", "warn", `Image ${shortSrc(img.src)} has no ${!img.width && !img.height ? "width and height" : !img.width ? "width" : "height"}, so the page shifts when it loads.`, `Add \`width\` and \`height\` attributes (the file's pixel size) at ${linkWhere(img, page)}; CSS can still scale it.`, at));
      }
      const ref = readHref({ href: img.src }, page, site);
      const bytes = ref.kind === "internal" ? site.assetBytes.get(ref.path) : undefined;
      if (bytes !== undefined && bytes > RASTER_BYTES && bytes <= LARGE_IMAGE_BYTES && /\.(png|jpe?g|gif|bmp)$/i.test(ref.path) && !img.component) {
        out.push(finding("images.format", "warn", `${ref.path} is a ${kb(bytes)} ${ref.path.split(".").pop().toUpperCase()} in a plain \`<img>\`.`, `${imageFix(site)}, at ${linkWhere(img, page)}.`, at));
      }
    }
  }
  for (const asset of site.assets) {
    out.push(finding("images.large-file", "warn", `${asset.file} is ${kb(asset.bytes)}; an image that size delays the largest paint on a phone.`, `Resize ${asset.file} to the largest size it is shown at and export it as AVIF or WebP (under ${kb(LARGE_IMAGE_BYTES)}).`, { file: asset.file, target: asset.file }));
  }
  return out;
}
