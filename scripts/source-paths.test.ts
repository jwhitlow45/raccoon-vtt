import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { namesUnder, slashed } from "./source-paths.ts";

test("a path Windows writes reads as the scans' lists write it", () => {
  assert.equal(slashed(path.win32.relative("C:\\repo\\client", "C:\\repo\\client\\canvas\\relief\\IsoBoard.tsx")), "canvas/relief/IsoBoard.tsx");
  assert.equal(slashed(path.win32.join("client", "lib", "tokenView.ts")), "client/lib/tokenView.ts");
  assert.equal(slashed("builder\\LabelPane.tsx"), "builder/LabelPane.tsx");
  assert.equal(slashed("pages/typedHold.ts"), "pages/typedHold.ts");
});

test("a walk names nested files with forward slashes", () => {
  assert.ok(namesUnder(new URL("../shared/", import.meta.url)).includes("srd/notice.test.ts"));
});
