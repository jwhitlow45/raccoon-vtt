import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ApiError } from "../../lib/api.ts";
import { uploadErrorText } from "../scenes/upload.ts";
import { imageErrorMessage, imageSizeMessage, isQuotaError, isShortWait } from "./errors.ts";

const refusal = (code: ConstructorParameters<typeof ApiError>[2], retryAfterMs: number | null = null) => new ApiError(429, "raw", code, retryAfterMs);

describe("image search refusals", () => {
  test("each Openverse quota is named, per day, with the ways that still work", () => {
    assert.equal(imageErrorMessage(refusal("quota_member")), "You have used your 20 image searches in this room for today. You can still pick an icon, upload, paste or use an image link.");
    assert.match(imageErrorMessage(refusal("quota_room")), /^This room has used its image searches for today\./);
    assert.match(imageErrorMessage(refusal("quota_ip")), /today\. You can still pick an icon/);
    assert.match(imageErrorMessage(refusal("quota_global", 6 * 3600_000)), /used up for today\./);
    for (const code of ["quota_member", "quota_room", "quota_ip", "quota_global"] as const) {
      assert.ok(isQuotaError(refusal(code)), code);
      assert.doesNotMatch(imageErrorMessage(refusal(code, 3 * 3600_000)), /month/);
    }
  });

  test("Openverse's per-minute budget asks for a minute, and does not steer away", () => {
    const busy = refusal("quota_global", 30_000);
    assert.equal(imageErrorMessage(busy), "Openverse is busy. Try again in a minute.");
    assert.ok(isShortWait(busy));
    assert.ok(!isShortWait(refusal("quota_global", 5 * 3600_000)));
    assert.ok(!isShortWait(refusal("quota_member", 30_000)));
  });

  test("a library delete refused for an image in use says it was kept", () => {
    assert.equal(imageErrorMessage(new ApiError(409, "raw", "asset_in_use", null)), "That image is in use again, so it was kept.");
  });

  test("a library delete on a room whose state cannot be read says so, not that the room is read-only", () => {
    assert.equal(imageErrorMessage(new ApiError(409, "raw", "state_unknown", null)), "The room's images can't be checked right now.");
  });
});

describe("an image over its format's pixel limit", () => {
  const refused = (detail: Record<string, unknown>) => new ApiError(422, "raw", "image_size", null, { error: "image_size", ...detail });

  test("names the format and its limit, with a size to save at and another format that keeps it larger", () => {
    assert.equal(
      imageErrorMessage(refused({ format: "avif", maxPixels: 8_000_000 })),
      "That image has more pixels than the server can read: AVIF images can be up to 8 megapixels, such as 2,828 by 2,828. Save it smaller, or as a JPEG or PNG, and try again.",
    );
    assert.match(imageSizeMessage({ format: "png", maxPixels: 26_000_000 }), /PNG images can be up to 26 megapixels, such as 5,099 by 5,099\. Save it smaller, or as a JPEG, and try again\.$/);
    assert.match(imageSizeMessage({ format: "jpeg", maxPixels: 45_000_000 }), /Save it smaller, or as a PNG, and try again\.$/);
  });

  test("at the 100 megapixels every format stops at, says only to save it smaller", () => {
    assert.equal(
      imageSizeMessage({ format: "webp", maxPixels: 100_000_000 }),
      "That image has more pixels than the server can read: WebP images can be up to 100 megapixels, such as 10,000 by 10,000. Save it smaller and try again.",
    );
  });

  test("an AVIF built from tiles or layers says to save it in another format, for an image link and for a map", () => {
    const refused = new ApiError(422, "raw", "image_layout", null);
    assert.equal(imageErrorMessage(refused), "That AVIF is built in a way the server does not read, such as from tiles or layers. Save it as a JPEG, PNG or WebP and try again.");
    assert.equal(uploadErrorText(refused), imageErrorMessage(refused));
  });

  test("an answer without the format or the limit still says what to do", () => {
    assert.equal(imageSizeMessage({}), "That image has more pixels than the server can read. Save it smaller and try again.");
    assert.equal(imageSizeMessage({ format: "tiff", maxPixels: 5 }), "That image has more pixels than the server can read. Save it smaller and try again.");
  });
});
