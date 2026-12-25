import assert from "node:assert/strict";
import { test } from "node:test";
import { RoomScope } from "../../state/scope.ts";
import { requestPan, watchPans, type PanRequest } from "./pan.ts";

const row: PanRequest = { sceneId: "s1", how: "showIfHidden", tokenId: "gob", by: "hand" };

test("a request reaches every canvas of its own Room page, whatever scene it shows, and none of another's", () => {
  const scope = new RoomScope();
  const preview = new RoomScope();
  const heard: PanRequest[] = [];
  const elsewhere: PanRequest[] = [];
  watchPans(scope, (r) => void heard.push(r));
  watchPans(preview, (r) => void elsewhere.push(r));
  requestPan(scope, row);
  requestPan(scope, { ...row, sceneId: "upper" });
  assert.deepEqual(heard.map((r) => r.sceneId), ["s1", "upper"]);
  assert.deepEqual(elsewhere, []);
});

test("one with no canvas to hear it is dropped, not kept for the next", () => {
  const scope = new RoomScope();
  requestPan(scope, row);
  const heard: PanRequest[] = [];
  const stop = watchPans(scope, (r) => void heard.push(r));
  assert.deepEqual(heard, []);
  requestPan(scope, row);
  stop();
  requestPan(scope, row);
  assert.deepEqual(heard, [row]);
});
