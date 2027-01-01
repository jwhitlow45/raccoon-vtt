import assert from "node:assert/strict";
import { test } from "node:test";
import { projectState } from "#shared/project.ts";
import { DM, P1, room, scene } from "#shared/testutil.ts";
import type { RoomView } from "../../state/types.ts";
import { mapThingStops } from "./formStops.ts";

test("what is changed of a label or a pin is lost with it, with its scene and with the DM seat, and not as the DM goes to another scene", () => {
  const label = { id: "l", rev: 0, sceneId: "s1", x: 1, y: 1, text: "Ford", size: 0.7 };
  const pin = { id: "p", rev: 0, sceneId: "s1", x: 1, y: 1, color: "#fff", visibility: "dm" as const };
  const all = room({ scenes: { s1: scene("s1"), s2: scene("s2") }, labels: { l: label }, pins: { p: pin } });
  const on = (sceneId: string, state = all, you = DM) => ({ view: projectState(state, you, { sceneId }) as RoomView["view"], you, projectedSceneId: sceneId });
  for (const [kind, thing, gone] of [["label", label, { ...all, labels: {} }], ["pin", pin, { ...all, pins: {} }]] as const) {
    const why = mapThingStops(kind, thing);
    assert.equal(why(on("s1")), null);
    assert.equal(why(on("s1", gone)), `The ${kind} was deleted.`);
    assert.equal(why(on("s2")), null, "on another scene");
    assert.equal(why(on("s2", { ...gone, scenes: { s2: all.scenes.s2! } })), "The scene was deleted.");
    assert.equal(why(on("s1", all, P1)), "You are no longer a DM here.");
    assert.equal(why({ view: null, you: DM, projectedSceneId: "s1" }), null, "before the room is there");
  }
});
