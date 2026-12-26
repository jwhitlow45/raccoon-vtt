import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ephEventSchema } from "#shared/protocol.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import { RoomScope } from "../../state/scope.ts";
import { lookHereEvent, sendLookHere } from "./lookHere.ts";

describe("look here", () => {
  const dm = (scale: number) => ({ scope: new RoomScope(), camera: () => ({ x: 0, y: 0, scale }) });

  test("a DM zoomed past 100 px per cell sends a focus the server accepts", () => {
    const e = lookHereEvent({ x: 12.5, y: 7 }, dm(160));
    assert.deepEqual(e, { k: "focus", x: 12.5, y: 7, zoom: 100 });
    assert.ok(ephEventSchema.safeParse(e).success);
  });

  test("a DM zoomed far out still shows players a readable spot", () => {
    assert.equal(lookHereEvent({ x: 0, y: 0 }, dm(6)).zoom, 24);
    assert.equal(lookHereEvent({ x: 0, y: 0 }, dm(48)).zoom, 48);
  });

  test("the spot goes out at the zoom the others have of the DM's map, where this screen's own is another", () => {
    const at = dm(31);
    at.scope.get(fitSlot).zoom = () => 47;
    assert.equal(lookHereEvent({ x: 0, y: 0 }, at).zoom, 47);
  });

  test("the map hears where it sent the others, as the event says it", () => {
    const [at, sent, told] = [dm(6), [] as unknown[], [] as unknown[]];
    at.scope.get(fitSlot).looks = (to) => void told.push(to);
    sendLookHere({ x: 12.5, y: 7 }, { ...at, actions: { sendEph: (e) => void sent.push(e) } });
    assert.deepEqual([sent, told], [[{ k: "focus", x: 12.5, y: 7, zoom: 24 }], [{ x: 12.5, y: 7, zoom: 24 }]]);
  });
});
