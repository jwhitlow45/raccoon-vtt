import { PIXEL_LIMITS, SIDE_LIMITS } from "#shared/imagePixels.ts";
import { LIMITS } from "#shared/limits.ts";
import { ApiError, type ApiErrorCodeOrNetwork } from "../../lib/api.ts";

/**
 * Plain words for the asset routes' refusals (server/http/assets.ts and
 * search.ts answer `{error: code}`). When a search quota runs out, the
 * picker says which one and points at the ways that still work (design
 * section 11.3).
 *
 * Image search falls back to Openverse whenever Google cannot answer
 * (docs/design/design-v1-dm-tools.md 3.13), so every quota a search can still run
 * out of is one of Openverse's, and each is counted per day.
 */

const OTHER_WAYS = "You can still pick an icon, upload, paste or use an image link.";

/** An AVIF picked on this device that its browser could not draw again for upload, which the server needs, since it reads no AVIF. */
export const AVIF_NOT_CONVERTED_MESSAGE = "This browser could not convert that AVIF for upload. Save it as a JPEG, PNG or WebP and try again.";

/**
 * An AVIF the server fetched from a link or an image search
 * (`unsupported_avif`). The server reads no AVIF, and the app draws one
 * picked on the device again before it uploads, so that is the way in.
 */
export const AVIF_LINK_MESSAGE = "That image is an AVIF, which the server cannot read from a link. Save it, then upload it from your device, where the app converts it.";

/** A refusal that clears within this is Openverse's per-minute budget, worth waiting out. Longer is the day's. */
const SHORT_WAIT_MS = 2 * 60_000;

const MESSAGES: Partial<Record<ApiErrorCodeOrNetwork, string>> = {
  quota_member: `You have used your ${LIMITS.openverseMemberPerDay} image searches in this room for today. ${OTHER_WAYS}`,
  quota_room: `This room has used its image searches for today. ${OTHER_WAYS}`,
  quota_ip: `Too many image searches from this network today. ${OTHER_WAYS}`,
  quota_global: `The server's image searches are used up for today. ${OTHER_WAYS}`,
  search_failed: "The image search did not answer. Try again in a moment.",
  bad_query: "Type what to search for.",
  too_large: "That image is too large. Token images can be up to 10 MB.",
  unsupported_type: "That file type is not supported. Use a JPEG, PNG, WebP, GIF or AVIF image.",
  bad_image: "That file could not be read as an image.",
  unsupported_avif: AVIF_LINK_MESSAGE,
  quota_exceeded: "This room is out of storage space. The DM can free some up.",
  storage_full: "The server is out of storage space. Try again later.",
  rate_limited: "Too many images in a short time. Wait a little and try again.",
  read_only: "This room is read-only right now.",
  bad_url: "That link cannot be imported. Use a public https:// link to an image.",
  fetch_failed: "That link did not give an image the server could fetch. Try downloading the image and uploading it.",
  bad_fallback: "That search result has expired. Search again.",
  too_slow: "The upload was too slow and was stopped. Try again on a better connection.",
  upload_aborted: "The upload was interrupted. Try again.",
  busy: "The server is busy. Try again in a minute.",
  forbidden: "You do not have access to that.",
  asset_in_use: "That image is in use again, so it was kept.",
  state_unknown: "The room's images can't be checked right now.",
};

const FORMAT_NAMES: Readonly<Record<string, string>> = { jpeg: "JPEG", png: "PNG", webp: "WebP", gif: "GIF" };

/**
 * The words for an image over its format's pixel limit or side limit
 * (`image_size`, shared/imagePixels.ts), from the format and the limit the
 * server answered with. Below the 100 megapixels a JPEG or PNG may have,
 * or the longest side a plain JPEG may have, saving it in another format
 * lets it keep its size.
 */
export function imageSizeMessage(detail: Readonly<Record<string, unknown>>): string {
  const name = typeof detail.format === "string" ? FORMAT_NAMES[detail.format] : undefined;
  const max = typeof detail.maxPixels === "number" && detail.maxPixels > 0 ? detail.maxPixels : undefined;
  const maxSide = typeof detail.maxSide === "number" && detail.maxSide > 0 ? detail.maxSide : undefined;
  const other = detail.format === "png" ? "a JPEG" : detail.format === "jpeg" ? "a PNG" : "a JPEG or PNG";
  const remedy = (canKeep: boolean) => (canKeep ? `Save it smaller, or as ${other}, and try again.` : "Save it smaller and try again.");
  if (name && maxSide) {
    const limit = `${name} images like it can be up to ${maxSide.toLocaleString("en-US")} pixels on their longest side`;
    return `That image is wider or taller than the server can read: ${limit}. ${remedy(maxSide < SIDE_LIMITS.jpeg)}`;
  }
  if (!name || !max) return "That image has more pixels than the server can read. Save it smaller and try again.";
  const side = Math.floor(Math.sqrt(max)).toLocaleString("en-US");
  const limit = `${name} images can be up to ${Math.floor(max / 1_000_000)} megapixels, such as ${side} by ${side}`;
  return `That image has more pixels than the server can read: ${limit}. ${remedy(max < PIXEL_LIMITS.png)}`;
}

export function imageErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (isShortWait(err)) return "Openverse is busy. Try again in a minute.";
    if (err.code === "image_size") return imageSizeMessage(err.detail);
    if (err.code && MESSAGES[err.code]) return MESSAGES[err.code]!;
    return err.message;
  }
  if (err instanceof DOMException && err.name === "AbortError") return "Cancelled.";
  return "Something went wrong with that image.";
}

/** Search quota refusals, after which the picker steers to the other tabs. */
export function isQuotaError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === "quota_member" || err.code === "quota_room" || err.code === "quota_ip" || err.code === "quota_global")
  );
}

/** A refusal for Openverse's per-minute budget or its own 429, which a minute's wait clears. */
export function isShortWait(err: unknown): boolean {
  return err instanceof ApiError && err.code === "quota_global" && err.retryAfterMs !== null && err.retryAfterMs <= SHORT_WAIT_MS;
}
