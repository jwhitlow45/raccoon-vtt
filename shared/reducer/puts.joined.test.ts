import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "../model.ts";
import type { Op } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import { stableStringify } from "../project.ts";
import { apply, chance, DM, env, pick, refused, rng, room, scene } from "../testutil.ts";
import { withFields } from "../records.ts";

/** Lights, stamps, labels and pins put by the fields a change is about, and a scene's vision by its parts (docs/design/design-v1-two-at-once.md 6). */

type Fields = Record<string, unknown>;
type Kind = { name: string; made: Fields; put: (fields: Fields, only?: string[]) => Op; remove: Op; held: (s: RoomState) => Fields | undefined; others: Fields[] };

const KINDS: Kind[] = [
  {
    name: "light",
    made: { x: 2, y: 2, bright: 20, dim: 20, on: true, walls: true, label: "Torch", color: "#ffcc00" },
    put: (f, only) => ({ t: "build.lights", sceneId: "s1", put: [{ id: "t1", ...f }], ...(only ? { only } : {}) }) as Op,
    remove: { t: "build.lights", sceneId: "s1", remove: ["t1"] },
    held: (s) => s.lights.t1 as unknown as Fields,
    others: [{ x: 5 }, { y: 6.5 }, { bright: 30 }, { dim: 0 }, { on: false }, { walls: false }, { label: undefined }, { label: "Lamp" }, { color: "#ff0000" }, { color: undefined }],
  },
  {
    name: "stamp",
    made: { art: { key: "barrel" }, x: 3, y: 3, w: 1, h: 1, rotation: 0, z: 0, visibility: "all", tint: "#00ff00", flip: true },
    put: (f, only) => ({ t: "build.stamps", sceneId: "s1", put: [{ id: "t1", ...f }], ...(only ? { only } : {}) }) as Op,
    remove: { t: "build.stamps", sceneId: "s1", remove: ["t1"] },
    held: (s) => s.stamps.t1 as unknown as Fields,
    others: [{ x: 8 }, { y: 9 }, { w: 2, h: 2 }, { rotation: 90 }, { z: 4 }, { visibility: "dm" }, { tint: undefined }, { flip: undefined }, { art: { key: "oak-tree" } }],
  },
  {
    name: "label",
    made: { x: 1, y: 1, text: "Cellar", size: 1 },
    put: (f, only) => ({ t: "build.label", sceneId: "s1", labelId: "t1", label: f, ...(only ? { only } : {}) }) as Op,
    remove: { t: "build.label", sceneId: "s1", labelId: "t1", label: null },
    held: (s) => s.labels.t1 as unknown as Fields,
    others: [{ x: 9 }, { y: 4 }, { text: "Crypt" }, { size: 2 }],
  },
  {
    name: "pin",
    made: { sceneId: "s1", x: 2, y: 2, label: "Door", color: "#ff0000", visibility: "all" },
    put: (f, only) => ({ t: "pin.put", pin: { id: "t1", ...f }, ...(only ? { only } : {}) }) as Op,
    remove: { t: "pin.remove", pinId: "t1" },
    held: (s) => s.pins.t1 as unknown as Fields,
    others: [{ x: 7 }, { y: 8 }, { label: undefined }, { label: "Old door" }, { color: "#00ff00" }, { visibility: "dm" }, { pageId: "page1" }],
  },
];

function table(): RoomState {
  const state = room({ scenes: { s1: scene("s1"), s2: scene("s2", { order: 1 }) } });
  state.journal = { page1: { id: "page1", rev: 0, title: "Cellar", access: "all", blocks: [] } } as never;
  return state;
}
const without = ({ id: _id, rev: _rev, sceneId: _scene, ...rest }: Fields): Fields => rest;
const plain = (value: unknown) => JSON.parse(stableStringify(value)) as unknown;

for (const kind of KINDS) {
  describe(`a ${kind.name} put by the fields a change is about`, () => {
    const start = apply(table(), kind.put(kind.made));
    /** What a page that shows `shown` sends for one change. */
    const change = (shown: Fields, patch: Fields) => kind.put({ ...shown, ...patch }, Object.keys(patch));
    const shown = kind.made;

    test("two DMs' changes to different fields both stay, whichever comes first", () => {
      for (const a of kind.others) {
        for (const b of kind.others) {
          if (Object.keys(a).some((k) => k in b)) continue;
          for (const ops of [[a, b], [b, a]]) {
            const next = ops.reduce<RoomState>((s, patch) => apply(s, change(shown, patch)), start);
            assert.deepEqual(plain(without(kind.held(next)!)), plain(without({ ...kind.made, ...a, ...b })), JSON.stringify(ops));
          }
        }
      }
    });

    test("one that is not there is refused in words, and stays so", () => {
      const gone = apply(start, kind.remove);
      const r = refused(gone, change(shown, kind.others[0]!));
      assert.deepEqual([r.code, r.message], ["invalid", `That ${kind.name} was deleted.`]);
      assert.ok(kind.held(apply(gone, kind.put(kind.made))), "a put that names no field makes it, as it always did");
    });

    test("without the fields a put replaces all of it", () => {
      const changed = apply(start, change(shown, kind.others[1]!));
      assert.deepEqual(plain(without(kind.held(apply(changed, kind.put(kind.made)))!)), plain(without(kind.made)));
    });

    test("its Undo takes back the change alone, and is refused once another DM changed the same thing", () => {
      const one = applyOp(start, change(shown, kind.others[0]!), DM, env(1));
      assert.ok(one.ok);
      const undo = { t: "sys.restore", entries: one.inverse!, from: "undo", ops: [1] } as Op;
      assert.deepEqual(plain(without(kind.held(apply(one.state, undo))!)), plain(without(kind.made)));
      assert.equal(refused(apply(one.state, change(shown, kind.others[2]!)), undo).code, "invalid");
    });
  });
}

test("random changes to one thing leave every field as the newest change that named it", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const kind = pick(r, KINDS);
    let state = apply(table(), kind.put(kind.made));
    let wanted = kind.made;
    // Two pages that each fall behind the room now and then.
    const pages = [kind.made, kind.made];
    for (let i = 0; i < 8; i++) {
      const at = chance(r, 0.5) ? 0 : 1;
      const patch = pick(r, kind.others);
      state = apply(state, kind.put({ ...pages[at], ...patch }, Object.keys(patch)));
      wanted = withFields(wanted, patch, Object.keys(patch));
      if (chance(r, 0.4)) pages[at] = wanted;
      assert.deepEqual(plain(without(kind.held(state)!)), plain(without(wanted)), `seed ${seed}, a ${kind.name}`);
    }
  }
});

describe("what a put of some fields is judged by", () => {
  const light = KINDS[0]!;
  const at = (x: number, only: string[]) => light.put({ ...light.made, x }, only);

  test("a light is placed inside the scene, and one the scene shrank away from can still be put out", () => {
    const start = apply(table(), light.put(light.made));
    assert.equal(refused(start, at(99, ["x"])).message, "light outside the scene");
    const small = apply(apply(start, at(30, ["x"])), { t: "scene.update", sceneId: "s1", patch: { bounds: { w: 10, h: 10 } } });
    assert.equal(apply(small, light.put({ ...light.made, x: 30, on: false }, ["on"])).lights.t1!.on, false);
    assert.equal(refused(small, light.put({ ...light.made, y: 5 }, ["y"])).message, "light outside the scene");
  });

  test("a pin keeps the page it links to unless the change names it, and a page that is gone is refused as it was", () => {
    const pin = KINDS[3]!;
    const linked = apply(table(), pin.put({ ...pin.made, pageId: "page1" }));
    const moved = apply(linked, pin.put({ ...pin.made, x: 9 }, ["x"]));
    assert.equal(moved.pins.t1!.pageId, "page1");
    assert.equal(apply(moved, pin.put({ ...pin.made, pageId: "nope", x: 3 }, ["x"])).pins.t1!.pageId, "page1", "a page it does not name is not asked about");
    assert.deepEqual([refused(linked, pin.put({ ...pin.made, pageId: "nope" }, ["pageId"])).code], ["gone"]);
  });

  test("a thing of another scene is refused", () => {
    for (const kind of KINDS) {
      const op = kind.put(kind.made, ["x"]) as unknown as Fields;
      const there = { ...op, ...("pin" in op ? { pin: { ...(op.pin as Fields), sceneId: "s2" } } : { sceneId: "s2" }) } as unknown as Op;
      assert.equal(refused(apply(table(), kind.put(kind.made)), there).message, `${kind.name} belongs to another scene`);
    }
  });
});

describe("a scene's vision by its parts", () => {
  const set = (state: RoomState, vision: object, more: object = {}) => apply(state, { t: "scene.update", sceneId: "s1", patch: { vision, ...more } } as Op);
  const of = (state: RoomState) => state.scenes.s1!.vision;
  const night = () => set(table(), { on: true, light: "dark" });

  test("Sight, Explore and the light set by two DMs all stay", () => {
    assert.deepEqual(of(set(night(), { perPlayer: true })), { on: true, light: "dark", perPlayer: true });
    const explore = set(set(table(), { light: "dark", byClock: false }), { on: true }, { fogEnabled: true });
    assert.deepEqual([of(explore), explore.scenes.s1!.fogEnabled], [{ on: true, light: "dark" }, true]);
    assert.deepEqual(of(set(set(night(), { byClock: true }), { light: "dim", byClock: false })), { on: true, light: "dim" });
    assert.deepEqual(of(set(set(night(), { perPlayer: true }), { perPlayer: false })), { on: true, light: "dark" });
    assert.deepEqual(of(set(set(night(), { perPlayer: true }), { light: "dim" })), { on: true, light: "dim", perPlayer: true });
  });

  test("a scene that never had any reads as off and bright", () => {
    assert.deepEqual([of(set(table(), { light: "dark" })), of(set(table(), { on: true })), of(set(table(), { perPlayer: true }))], [{ on: false, light: "dark" }, { on: true, light: "bright" }, { on: false, light: "bright", perPlayer: true }]);
  });

  test("turning party vision on turns the fog on, and a change of the light alone does not", () => {
    assert.equal(set(table(), { on: true }).scenes.s1!.fogEnabled, true);
    assert.equal(set(table(), { light: "dark" }).scenes.s1!.fogEnabled, false);
    const clear = set(night(), { on: true }, { fogEnabled: false });
    assert.equal(set(clear, { light: "bright" }).scenes.s1!.fogEnabled, false);
  });
});
