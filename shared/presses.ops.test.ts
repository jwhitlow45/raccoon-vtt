import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_PARTS } from "./editParts.ts";
import { PRESS_CHANGED } from "./presses.ts";
import { clientOpSchema, clientOps, type ClientOp } from "./protocol.ts";

/**
 * What a press goes by when it lands on a room that changed since
 * (docs/design/design-v1-one-roll-once.md Appendix A). A new op does not
 * compile until someone says it here.
 *
 * - `pressed`: names what it was pressed on, what its roll had done, or the critical hit it spends (docs/design/design-v1-one-roll-once.md).
 * - `edited`: says what each long part it sends was made from (shared/edits.ts).
 * - `guarded`: has a guard of its own: the turn, track, occurrence, check or step it is about.
 * - `adds`: adds a thing and takes nothing away.
 * - `names`: takes away what it names by id.
 * - `all`: takes away all there is as it lands, which Undo brings back.
 * - `joins`: may say what it changes or what it was made over, and the room puts that into what stands there (docs/design/design-v1-two-at-once.md).
 * - `newest`: sets one value or one place, and the newest one wins.
 * - `more`: is one more of what it says each time, by id or cell, or playback that the next press puts right.
 */
type Goes = "pressed" | "edited" | "guarded" | "adds" | "names" | "all" | "joins" | "newest" | "more";
const GOES: Record<ClientOp["t"], Goes> = {
  "room.setPlayerScene": "pressed",
  "scene.delete": "pressed",
  "actor.hp": "pressed",
  "actor.outcome": "pressed",
  "fog.publish": "pressed",
  "encounter.end": "pressed",
  "clock.stop": "pressed",
  "clock.update": "pressed",
  "dice.roll": "pressed",
  "token.update": "edited",
  "character.update": "edited",
  "monster.update": "edited",
  "companionBlock.update": "edited",
  "savedEncounter.update": "edited",
  "trap.update": "edited",
  "playlist.update": "edited",
  "journal.update": "edited",
  "journal.reveal": "edited",
  "vision.holders": "guarded",
  "actor.checkPass": "guarded",
  "actor.saveDue": "guarded",
  "actor.prompt": "guarded",
  "trap.act": "guarded",
  "trap.settle": "guarded",
  "encounter.next": "guarded",
  "encounter.prev": "guarded",
  "music.queue": "guarded",
  "music.jump": "guarded",
  "sound.scene": "guarded",
  "log.revise": "guarded",
  "roll.reopen": "guarded",
  "roll.change": "guarded",
  "roll.close": "guarded",
  "actor.deathRoll": "guarded",
  "actor.rechargeRoll": "guarded",
  undo: "guarded",
  redo: "guarded",
  "actor.effect.remove": "guarded",
  "scene.create": "adds",
  "floorLink.put": "adds",
  "scene.duplicate": "adds",
  "token.create": "adds",
  "token.attach": "adds",
  "token.detach": "adds",
  "character.create": "adds",
  "monster.create": "adds",
  "companionBlock.create": "adds",
  "savedEncounter.create": "adds",
  "template.create": "adds",
  "drawing.create": "adds",
  "trap.create": "adds",
  "trap.spring": "adds",
  "encounter.start": "adds",
  "encounter.add": "adds",
  "clock.start": "adds",
  "sound.create": "adds",
  "playlist.create": "adds",
  "playlist.add": "adds",
  "music.play": "adds",
  "loop.start": "adds",
  "effect.fire": "adds",
  "log.chat": "adds",
  "log.whisper": "adds",
  "handout.show": "adds",
  "handoutDoc.create": "adds",
  "journal.create": "adds",
  "roll.ask": "adds",
  "roll.answer": "adds",
  "cast.ask": "adds",
  "roll.dice": "adds",
  "actor.hitDieRoll": "adds",
  "actor.effect.add": "adds",
  "floorLink.delete": "names",
  "token.delete": "names",
  "character.delete": "names",
  "monster.delete": "names",
  "companionBlock.delete": "names",
  "savedEncounter.delete": "names",
  "template.delete": "names",
  "drawing.delete": "names",
  "trap.delete": "names",
  "fall.settle": "names",
  "encounter.remove": "names",
  "sound.delete": "names",
  "playlist.delete": "names",
  "loop.stop": "names",
  "handout.close": "names",
  "handoutDoc.delete": "names",
  "token.deleteMany": "names",
  "journal.delete": "names",
  "pin.remove": "names",
  "cast.close": "names",
  "drawing.clear": "all",
  "fog.discard": "all",
  "fog.reset": "all",
  "build.clear": "all",
  "scene.update": "joins",
  "scene.setMap": "joins",
  "scene.setGrid": "joins",
  "encounter.setValues": "joins",
  "build.label": "joins",
  "build.stamps": "joins",
  "build.lights": "joins",
  "pin.put": "joins",
  "room.update": "newest",
  "view.follow": "newest",
  "view.blackout": "newest",
  "member.update": "newest",
  "scene.reorder": "newest",
  "floor.order": "newest",
  "floor.open": "newest",
  "floorLink.update": "newest",
  "scene.setPhase": "newest",
  "token.move": "newest",
  "token.moveMany": "newest",
  "token.countLeg": "newest",
  "token.climb": "newest",
  "actor.deathSave": "newest",
  "actor.life": "newest",
  "monster.setSrdImage": "newest",
  "template.update": "newest",
  "door.set": "newest",
  "encounter.setValue": "newest",
  "encounter.reorder": "newest",
  "encounter.update": "newest",
  "clock.set": "newest",
  "sound.update": "newest",
  "music.set": "newest",
  "loop.set": "newest",
  "sound.mix": "newest",
  "token.updateMany": "newest",
  "actor.effect.update": "newest",
  "actor.damageMany": "more",
  "actor.rest": "more",
  "actor.use": "more",
  "fog.draft": "more",
  "fog.live": "more",
  "build.paint": "more",
  "build.erase": "more",
  "build.rect": "more",
  "build.poly": "more",
  "build.edge": "more",
  "build.walls": "more",
  "build.height": "more",
  "build.stairs": "more",
  "build.rough": "more",
  "build.ask": "more",
  "clock.advance": "more",
  "music.pause": "more",
  "music.resume": "more",
  "music.skip": "more",
  "music.stop": "more",
  "sound.stopAll": "more",
  "actor.effects": "more",
};
const MAP = { assetId: "a1", widthPx: 1000, heightPx: 800, cellPx: 50, originPx: { x: 0, y: 0 } };
const ops = (goes: Goes) => Object.entries(GOES).filter(([, g]) => g === goes).map(([t]) => t).sort();

describe("what each op a page sends goes by", () => {
  test("those that name what they were pressed on, and the edits that say what they were made from, are the ones the room compares", () => {
    assert.deepEqual(ops("pressed"), [...Object.keys(PRESS_CHANGED), "actor.hp", "actor.outcome", "clock.update", "dice.roll"].sort());
    assert.deepEqual([...ops("edited"), "clock.update"].sort(), [...Object.keys(EDIT_PARTS), "journal.reveal"].sort());
  });

  test("those that say what they change take the fields that say it", () => {
    const fields: Partial<Record<ClientOp["t"], object[]>> = {
      "scene.update": [{ sceneId: "s1", patch: { phase: { id: "p1", set: { light: null } } } }, { sceneId: "s1", patch: { vision: { perPlayer: true } } }],
      "scene.setMap": [{ sceneId: "s1", map: MAP, phaseId: "p1" }],
      "scene.setGrid": [{ sceneId: "s1", cellPx: 50, originPx: { x: 0, y: 0 }, of: { widthPx: 1000, heightPx: 800 } }],
      "encounter.setValues": [{ values: [{ entryId: "n1", value: 12, was: null }] }],
      "build.label": [{ sceneId: "s1", labelId: "l1", label: { x: 1, y: 1, text: "Cellar", size: 1 }, only: ["x", "y"] }],
      "build.stamps": [{ sceneId: "s1", put: [], only: ["rotation"] }],
      "build.lights": [{ sceneId: "s1", put: [], only: ["on"] }],
      "pin.put": [{ pin: { id: "p1", sceneId: "s1", x: 1, y: 1, color: "#ff0000", visibility: "all" }, only: ["visibility"], expect: "0123456789ab" }],
    };
    assert.deepEqual(ops("joins"), Object.keys(fields).sort());
    for (const [t, each] of Object.entries(fields)) for (const more of each) assert.ok(clientOpSchema.safeParse({ t, ...more }).success, `${t} ${JSON.stringify(more)}`);
  });

  test("every op a page sends is listed, and no other", () => {
    const sent = new Set<string>();
    for (const op of clientOps) {
      let shape = op as unknown as { shape?: { t: { def: { values: string[] } } }; def: { in?: unknown; innerType?: unknown } };
      while (!shape.shape) shape = (shape.def.in ?? shape.def.innerType) as typeof shape;
      for (const t of shape.shape.t.def.values) sent.add(t);
    }
    assert.deepEqual(Object.keys(GOES).sort(), [...sent].sort());
  });

  test("the other ops take no such field, so a page that means to name what it was pressed on is not ignored", () => {
    for (const [op, field] of [[{ t: "encounter.start", entries: [] }, "expect"], [{ t: "music.stop" }, "expect"], [{ t: "drawing.clear", sceneId: "s1", scope: "all" }, "expect"], [{ t: "actor.rest", target: { tokenId: "g1" }, kind: "short" }, "landed"]] as const) {
      assert.ok(clientOpSchema.safeParse(op).success, op.t);
      assert.equal(clientOpSchema.safeParse({ ...op, [field]: field === "landed" ? [] : "0123456789ab" }).success, false, op.t);
    }
  });
});
