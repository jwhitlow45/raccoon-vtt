import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { RoomState } from "#shared/model.ts";
import { STAMP_ART } from "#shared/stamps.ts";
import { STARTER_STAMPS } from "#shared/starterStamps.ts";
import type { StoreApi } from "zustand/vanilla";
import type { KeptTool } from "../lib/place.ts";
import { RoomScope } from "../state/scope.ts";
import { areaSlot } from "./areas/store.ts";
import { heightSlot } from "./builder/heights/store.ts";
import { stampSlot } from "./builder/stamps/store.ts";
import { builderSlot } from "./builder/store.ts";
import { drawSlot } from "./drawings/store.ts";
import { fogSlot } from "./fog/store.ts";
import { lightModeSlot } from "./lights/store.ts";
import { rulerSlot } from "./measure/rulerStore.ts";
import { keepTool, putToolBack, readTool, settleTool } from "./toolKeeps.ts";

const { TOOLS } = await import("./tools.ts");
const { imageAnswered } = await import("./builder/stamps/keptImage.ts");

const ROOM = { scenes: { crypt: {}, cellar: {} }, tokens: {}, characters: {}, stamps: {} } as unknown as RoomState;

type Any = StoreApi<Record<string, unknown>>;
const storeOf = (scope: RoomScope, slot: { create(): { store: unknown } }) => scope.get(slot).store as Any;

const CHEST = { art: { key: "chest" }, w: 0.75, h: 0.5, name: "Chest" };

/** Each store of a tool: choices other than those it starts with, and the rest of its fields, which start over. */
const STORES: readonly { tool: string; part: string | null; slot: { create(): { store: unknown } }; chosen: Record<string, unknown>; over: readonly string[] }[] = [
  { tool: "fog", part: null, slot: fogSlot, chosen: { mode: "hide", shape: "brush", width: 4 }, over: ["live", "rect", "poly", "stroke", "note", "said", "gesture"] },
  {
    tool: "build",
    part: "build",
    slot: builderSlot,
    chosen: { mode: "edge", terrain: "water", brush: 7, edge: "secret", labelSize: 1.1, snapCorners: false, linkKind: "ladder", linkTo: "cellar" },
    over: [
      ...["secretFound", "labelText", "unsent", "rect", "poly", "run", "labelMove", "note", "inSight", "line", "lineScene", "lineAt", "lineDrag", "asking", "linkDraft"],
      ...["wing", "wingDraft", "wingOpen", "wingGhost", "wingEdit", "wingRoom", "wingGenerate", "wingMaking"],
    ],
  },
  { tool: "build", part: "heights", slot: heightSlot, chosen: { paint: "stairs", shape: "area", height: -15, stairs: "3", rough: "clear" }, over: ["unsent", "area"] },
  { tool: "build", part: "lights", slot: lightModeSlot, chosen: { preset: "Daylight" }, over: ["paneOpen"] },
  { tool: "build", part: "stamps", slot: stampSlot, chosen: { chosen: CHEST, snap: false }, over: ["unseen", "selectedId", "preview", "pickerOpen"] },
  { tool: "draw", part: null, slot: drawSlot, chosen: { mode: "arrow", color: "#e93d82", width: 8, opacity: 0.3, fill: true, dmOnly: true }, over: ["draft", "textAt", "text"] },
  { tool: "area", part: null, slot: areaSlot, chosen: { shape: "line", snap: "free" }, over: ["draft", "shared", "selectedId", "live", "moving", "pickCaster", "query", "saved", "forTrap"] },
];

/** A scope with every tool set to other choices than those it starts with. */
function chosen(): RoomScope {
  const scope = new RoomScope();
  for (const { slot, chosen } of STORES) storeOf(scope, slot).setState(chosen);
  return scope;
}

/** What the tab stores, read by the next page. */
function stored(scope: RoomScope, tool: string, role: "dm" | "player" = "dm"): KeptTool | null {
  const kept = JSON.parse(JSON.stringify(keepTool(scope, { tool }))) as KeptTool | null;
  return kept && readTool(kept, role);
}

const opened = (kept: KeptTool): RoomScope => {
  const scope = new RoomScope();
  putToolBack(scope, kept);
  return scope;
};

const fieldsNow = (scope: RoomScope, slot: { create(): { store: unknown } }, names: readonly string[]) => {
  const now = storeOf(scope, slot).getState();
  return Object.fromEntries(names.map((name) => [name, now[name]]));
};

describe("the tool in hand over a reload (rk-8)", () => {
  for (const { tool, part, slot, chosen: choices, over } of STORES) {
    const what = part && part !== tool ? `${tool}'s ${part}` : tool;
    test(`${what} comes back with each of its choices, and the others start over`, () => {
      const kept = stored(chosen(), tool);
      assert.ok(kept);
      const page = opened(kept);
      settleTool(page, kept, true, ROOM);
      assert.deepEqual(fieldsNow(page, slot, Object.keys(choices)), choices);
      const first = fieldsNow(new RoomScope(), slot, Object.keys(choices));
      for (const name of Object.keys(choices)) assert.notDeepEqual(choices[name], first[name], `${name} is no other choice, so nothing here is tested`);
      // A field new in the store has to be said to be one or the other.
      assert.deepEqual(Object.keys(storeOf(page, slot).getState()).sort(), [...Object.keys(choices), ...over].sort());
    });

    test(`${what} is left at its first choices where its floor did not come back`, () => {
      const kept = stored(chosen(), tool)!;
      const page = opened(kept);
      settleTool(page, kept, false, ROOM);
      assert.deepEqual(fieldsNow(page, slot, Object.keys(choices)), fieldsNow(new RoomScope(), slot, Object.keys(choices)));
    });
  }

  test("what shows the players something at once starts off, and what keeps something from them stays on", () => {
    const scope = chosen();
    storeOf(scope, fogSlot).setState({ live: true });
    storeOf(scope, builderSlot).setState({ secretFound: true, labelText: "Ned's cellar" });
    storeOf(scope, areaSlot).setState({ shared: true, saved: { kind: "token", tokenId: "t1" }, forTrap: "trap1" });
    storeOf(scope, drawSlot).setState({ text: "Ned hides here" });
    storeOf(scope, rulerSlot).setState({ share: true });
    for (const tool of ["fog", "build", "area", "draw", "ruler"]) {
      const page = opened(stored(scope, tool)!);
      assert.deepEqual(fieldsNow(page, fogSlot, ["live"]), { live: false });
      assert.deepEqual(fieldsNow(page, builderSlot, ["secretFound", "labelText"]), { secretFound: false, labelText: "" });
      assert.deepEqual(fieldsNow(page, areaSlot, ["shared", "saved", "forTrap"]), { shared: false, saved: null, forTrap: null });
      assert.deepEqual(fieldsNow(page, drawSlot, ["text", "dmOnly"]), { text: "", dmOnly: tool === "draw" });
      assert.deepEqual(fieldsNow(page, rulerSlot, ["share"]), { share: false });
      assert.doesNotMatch(JSON.stringify(keepTool(scope, { tool })), /Ned|t1|trap1/);
    }
  });

  test("a stamp is kept without its name, which is looked up again with its size", () => {
    const scope = new RoomScope();
    const pick = (choice: object) => {
      storeOf(scope, stampSlot).setState({ chosen: choice });
      assert.doesNotMatch(JSON.stringify(keepTool(scope, { tool: "build" })), /"name"/);
      return storeOf(opened(stored(scope, "build")!), stampSlot).getState().chosen;
    };
    for (const { key, name, w, h } of [...STAMP_ART, ...STARTER_STAMPS]) assert.deepEqual(pick({ art: { key }, w, h, name }), { art: { key }, w, h, name });
    assert.deepEqual(pick({ art: { assetId: "a1" }, w: 1, h: 0.25, name: "Room image" }), { art: { assetId: "a1" }, w: 1, h: 0.25, name: "Room image" });
  });

  test("a room image counts as chosen only once the room is seen to have it: on a creature, a character or a stamp, or in its list of images", () => {
    const image = { art: { assetId: "a1" }, w: 1, h: 0.5, name: "Room image" };
    const kept = (() => {
      const scope = new RoomScope();
      storeOf(scope, builderSlot).setState({ mode: "stamp" });
      storeOf(scope, stampSlot).setState({ chosen: image });
      return stored(scope, "build")!;
    })();
    const settled = (more: object) => {
      const page = opened(kept);
      settleTool(page, kept, true, { ...ROOM, ...more } as unknown as RoomState);
      return page;
    };
    const stampNow = (page: RoomScope) => fieldsNow(page, stampSlot, ["chosen", "unseen"]);
    const on = (assetId: string) => [{ tokens: { t: { image: { assetId } } } }, { characters: { c: { defaultImage: { assetId } } } }, { stamps: { s: { art: { assetId } } } }];
    for (const room of on("a1")) assert.deepEqual(stampNow(settled(room)), { chosen: image, unseen: null });
    for (const room of [{}, ...on("a2")]) {
      const page = settled(room);
      assert.deepEqual(stampNow(page), { chosen: null, unseen: image });
      assert.deepEqual(stored(page, "build"), kept, "a second reload in a row loses it");
    }

    const answer = (row: object | null, before: (page: RoomScope, unseen: never) => void = () => {}) => {
      const page = settled({});
      const { unseen } = stampNow(page) as { unseen: never };
      const tools: string[] = [];
      before(page, unseen);
      imageAnswered(page, { setTool: (id) => void tools.push(id) }, unseen, row as never);
      return [stampNow(page), tools];
    };
    const row = { id: "a1", width: 400, height: 200 };
    assert.deepEqual(answer(row), [{ chosen: image, unseen: null }, []]);
    assert.deepEqual(answer(null), [{ chosen: null, unseen: null }, ["select"]], "deleted meanwhile");
    assert.deepEqual(answer(null, (page) => storeOf(page, builderSlot).setState({ mode: "paint" })), [{ chosen: null, unseen: null }, []], "the brush in use needs no stamp");
    assert.deepEqual(answer(null, (page) => storeOf(page, stampSlot).setState({ pickerOpen: true })), [{ chosen: null, unseen: null }, []], "the picker stays open to choose another");
    for (const late of [row, null]) {
      assert.deepEqual(answer(late, (page) => storeOf(page, stampSlot).setState({ chosen: CHEST })), [{ chosen: CHEST, unseen: null }, []], "another was picked meanwhile");
      assert.deepEqual(answer(late, (page) => storeOf(page, stampSlot).setState({ unseen: null })), [{ chosen: null, unseen: null }, []], "the tool was put down meanwhile");
    }
  });

  test("a floor that Between floors led to and that is gone starts over, and one that stands stays", () => {
    const kept = stored(chosen(), "build")!;
    for (const [scenes, linkTo] of [[{ crypt: {} }, null], [{ crypt: {}, cellar: {} }, "cellar"]] as const) {
      const page = opened(kept);
      settleTool(page, kept, true, { ...ROOM, scenes } as unknown as RoomState);
      assert.deepEqual(fieldsNow(page, builderSlot, ["mode", "linkTo"]), { mode: "edge", linkTo });
    }
  });

  test("the tools that come back, and those that come back as Select", () => {
    const back = (role: "dm" | "player") => TOOLS.filter((t) => t.roles.includes(role) && stored(chosen(), t.id, role)).map((t) => t.id);
    assert.deepEqual(back("dm").sort(), ["area", "build", "draw", "fog", "ping", "ruler"]);
    assert.deepEqual(back("player").sort(), ["area", "draw", "ping", "ruler"]);
    for (const id of ["fog", "build"]) assert.equal(readTool(keepTool(chosen(), { tool: id })!, "player"), null, `${id} is the DM's`);
    for (const id of ["select", "trap", "pin", "grid", "add-token", "__proto__", "constructor", "of-a-build-to-come"]) {
      assert.equal(keepTool(chosen(), { tool: id }), null, id);
      assert.equal(readTool({ id, choices: {} }, "dm"), null, id);
      assert.doesNotThrow(() => putToolBack(new RoomScope(), { id, choices: {} }));
    }
    assert.equal(keepTool(chosen(), { tool: "area", toolBorrowed: true }), null, "the Area tool as it aims a trap's area");
  });

  const wrong: Record<string, readonly unknown[]> = {
    width: [3, "4", 0.5, Number.NaN],
    brush: [0, 11, 2.5, "3"],
    height: [-25, 105, 7, null],
    shape: [4, "circle", "rough"],
    color: ["red", "#123456", 7],
    linkTo: ["", 4, "x".repeat(201)],
    chosen: [{}, "chest", { key: "no-such-stamp" }, { assetId: "a1" }, { assetId: "a1", w: 0, h: 1 }, { assetId: "a1", w: 0.1, h: 1 }, { assetId: "a1", w: 20, h: 20 }, { assetId: "a1", w: 0.5, h: 0.5 }, { assetId: "a1", w: 1, h: 0.33333 }, { assetId: "", w: 1, h: 1 }],
  };
  test("choices of which one cannot be read give Select", () => {
    for (const { tool, part, chosen: choices } of STORES) {
      for (const name of Object.keys(choices)) {
        // Any short word may be a floor's id, and the room drops one it does not hold.
        for (const bad of [undefined, {}, [], ...(name === "linkTo" ? [] : ["constructor", "toString"]), ...(wrong[name] ?? [])]) {
          const kept = JSON.parse(JSON.stringify(keepTool(chosen(), { tool }))) as { id: string; choices: Record<string, unknown> };
          const fields = part === null ? kept.choices : (kept.choices[part] as Record<string, unknown>);
          assert.ok(Object.hasOwn(fields, name));
          if (bad === undefined) delete fields[name];
          else fields[name] = bad;
          assert.equal(readTool(kept, "dm"), null, `${tool} ${name} ${JSON.stringify(bad)}`);
        }
      }
      if (part === null) continue;
      const kept = JSON.parse(JSON.stringify(keepTool(chosen(), { tool }))) as { id: string; choices: Record<string, unknown> };
      delete kept.choices[part];
      assert.equal(readTool(kept, "dm"), null, `${tool} without its ${part}`);
    }
    for (const id of ["fog", "build", "draw", "area"]) for (const choices of [null, undefined, "{}", 3, [], {}]) assert.equal(readTool({ id, choices }, "dm"), null, id);
  });

  test("whatever a record holds, a tool comes back with choices it would keep again, or not at all", () => {
    const ids = ["fog", "build", "draw", "area", "ruler", "ping"];
    const words = ["reveal", "hide", "rect", "poly", "brush", "edge", "link", "stamp", "stone", "area", "cone", "15", "free", "stairs", "a", "mark", "Torch", "#30a46c", "cellar"];
    const value = fc.oneof(fc.constantFrom<unknown>(...words, 1, 2, 4, 10, 0.6, 0.7, true, false, null, { key: "chest" }, { assetId: "a1", w: 1, h: 1 }), fc.jsonValue());
    let back = 0;
    fc.assert(
      fc.property(fc.constantFrom(...ids), fc.array(fc.tuple(fc.nat(), fc.nat(), value), { maxLength: 2 }), (id, changes) => {
        const raw = JSON.parse(JSON.stringify(keepTool(chosen(), { tool: id }))) as { id: string; choices: Record<string, unknown> | null };
        for (const [part, at, to] of changes) {
          if (raw.choices === null) break;
          const parts = id === "build" ? (Object.values(raw.choices) as Record<string, unknown>[]) : [raw.choices];
          const fields = parts[part % parts.length]!;
          const names = Object.keys(fields);
          fields[names[at % names.length]!] = to;
        }
        const read = readTool(raw, "dm");
        if (read === null) return;
        if (changes.length > 0) back += 1;
        const again = keepTool(opened(read), { tool: id });
        assert.deepEqual(again, read);
        if (id !== "ruler" && id !== "ping") assert.deepEqual(read, raw);
      }),
      { numRuns: 1_000 },
    );
    assert.ok(back > 50, `only ${back} changed records were read`);
  });
});
