import { PageEvent, PageInput, pointer as press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { clientOpSchema, type Op } from "#shared/protocol.ts";
import { stableStringify } from "#shared/project.ts";
import { apply, DM, refused, room, scene } from "#shared/testutil.ts";
import { endPages, named, roomPage } from "../../components/testing/roomPage.ts";
import { heldFormsSlot } from "../../lib/drafts.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { RoomScope } from "../../state/scope.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";

/*
 * One change to a light, a stamp, a label or a pin says what it changes, so
 * what another DM changed of the same thing stays, whichever reaches the room
 * first. A page with no connection is one that has not heard of the other's
 * change yet.
 */

const { createElement: h } = await import("react");
const { builderTool } = await import("./tool.tsx");
const { builderSlot } = await import("./store.ts");
const { stampSlot } = await import("./stamps/store.ts");
const { ROTATE_HANDLE_PX } = await import("./stamps/rules.ts");
const { useStampSlots } = await import("./stamps/StampOptions.tsx");
const { pinTool } = await import("../pins/PinTool.tsx");
const { LightEditor } = await import("../lights/LightPane.tsx");
const { LabelEditor } = await import("./LabelPane.tsx");

Object.assign(PageInput.prototype, { select() {} });
Object.assign(globalThis, { getComputedStyle: () => ({ paddingBottom: "0px" }) });

afterEach(endPages);

const SCALE = 50;
const at5 = { rev: 0, sceneId: "s1", x: 5, y: 5 };

function table(): RoomState {
  const state = room();
  state.scenes.s2 = scene("s2", { order: 1 });
  state.lights = { t1: { ...at5, id: "t1", bright: 20, dim: 20, on: true, walls: true, label: "Torch" } };
  state.stamps = { t1: { ...at5, id: "t1", art: { key: "barrel" }, w: 2, h: 1, rotation: 0, z: 3, visibility: "all", tint: "#8d6e63", flip: true } };
  state.labels = { t1: { ...at5, id: "t1", text: "Cellar", size: 0.7 } };
  state.pins = { t1: { ...at5, id: "t1", label: "Door", color: "#f7df00", visibility: "all" } };
  return state;
}

type Kind = "lights" | "stamps" | "labels" | "pins";
const plain = (value: unknown) => JSON.parse(stableStringify(value)) as unknown;
const held = (state: RoomState, kind: Kind) => plain(state[kind].t1 ? { ...state[kind].t1, rev: 0 } : null);

/** What a tool sends for a drag over `points` on a page that shows `shown`, and `then` by the time the finger lifts, `on` a scene. */
function sentBy(kind: Kind, shown: RoomState, points: [number, number][], then: RoomState, on = "s1"): Op[] {
  let view = shown;
  const sent: Op[] = [];
  const ctx = {
    actions: { dispatch: (op: Op) => (sent.push(op), 1), newId: () => "new" },
    ui: { select() {}, notify() {} },
    getState: () => ({ view, floorView: view, local: { tool: kind === "pins" ? "pin" : "build" } }),
    scene: shown.scenes.s1!,
    role: "dm",
    camera: () => ({ x: 0, y: 0, scale: SCALE }),
    scope: new RoomScope(),
  } as unknown as ToolContext;
  const mode = ({ lights: "light", stamps: "stamp", labels: "label", pins: null } as const)[kind];
  if (mode) ctx.scope.get(builderSlot).store.setState({ mode });
  ctx.scope.get(stampSlot).store.setState({ selectedId: "t1" });
  const { pointer } = kind === "pins" ? pinTool : builderTool;
  const to = ([x, y]: [number, number]): ToolPointer => ({ world: { x, y }, screen: { x: x * SCALE, y: y * SCALE }, pointerId: 1, pointerType: "mouse", button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, tokenId: null });
  pointer!.down!(to(points[0]!), ctx);
  for (const p of points.slice(1)) pointer!.move!(to(p), ctx);
  view = then;
  pointer!.up!(to(points.at(-1)!), { ...ctx, scene: then.scenes[on]! });
  return sent;
}

function dragged(kind: Kind, shown: RoomState, points: [number, number][], then = shown): Op {
  const sent = sentBy(kind, shown, points, then);
  assert.equal(sent.length, 1, `${kind}: one op`);
  assert.ok(clientOpSchema.safeParse(sent[0]).success);
  return sent[0]!;
}

/** A drag of the thing from where it stands to 8, 7. A pin is pressed at the middle of its marker, which stands over its point. */
function path(kind: Kind): [number, number][] {
  const y = kind === "pins" ? 5 - 14 / SCALE : 5;
  return [[5, y], [6, y + 1], [8, y + 2]];
}
const moved = { x: 8, y: 7 };

/** What another DM's page sends meanwhile, and what the room then holds of it. */
const THEIRS: Record<Kind, { op: Op; left: object }[]> = {
  lights: [
    { op: { t: "build.lights", sceneId: "s1", put: [{ id: "t1", x: 5, y: 5, bright: 20, dim: 20, on: false, walls: true, label: "Torch" }], only: ["on"] }, left: { on: false } },
    { op: { t: "build.lights", sceneId: "s1", put: [{ id: "t1", x: 5, y: 5, bright: 20, dim: 20, on: true, walls: true }], only: ["label"] }, left: { label: undefined } },
  ],
  stamps: [
    { op: { t: "build.stamps", sceneId: "s1", put: [{ id: "t1", x: 5, y: 5, art: { key: "barrel" }, w: 2, h: 1, rotation: 90, z: 3, visibility: "all", tint: "#c98a2b" }], only: ["tint", "rotation"] }, left: { tint: "#c98a2b", rotation: 90 } },
    { op: { t: "build.stamps", sceneId: "s1", put: [{ id: "t1", x: 5, y: 5, art: { key: "barrel" }, w: 2, h: 1, rotation: 0, z: 3, visibility: "dm" }], only: ["visibility"] }, left: { visibility: "dm" } },
  ],
  labels: [{ op: { t: "build.label", sceneId: "s1", labelId: "t1", label: { x: 5, y: 5, text: "Crypt", size: 0.7 }, only: ["text"] }, left: { text: "Crypt" } }],
  pins: [
    { op: { t: "pin.put", pin: { id: "t1", sceneId: "s1", x: 5, y: 5, label: "Trapdoor", color: "#f7df00", visibility: "all" }, only: ["label"] }, left: { label: "Trapdoor" } },
    { op: { t: "pin.put", pin: { id: "t1", sceneId: "s1", x: 5, y: 5, label: "Door", color: "#3b82f6", visibility: "all" }, only: ["color"] }, left: { color: "#3b82f6" } },
    { op: { t: "pin.put", pin: { id: "t1", sceneId: "s1", x: 5, y: 5, label: "Door", color: "#f7df00", visibility: "dm" }, only: ["visibility"] }, left: { visibility: "dm" } },
  ],
};
const DELETES: Record<Kind, Op> = {
  lights: { t: "build.lights", sceneId: "s1", remove: ["t1"] },
  stamps: { t: "build.stamps", sceneId: "s1", remove: ["t1"] },
  labels: { t: "build.label", sceneId: "s1", labelId: "t1", label: null },
  pins: { t: "pin.remove", pinId: "t1" },
};

describe("a drag of a thing that another DM changes meanwhile", () => {
  for (const kind of Object.keys(THEIRS) as Kind[]) {
    test(`of the ${kind} keeps both changes, whichever comes first, and whether or not the page has heard of the other`, () => {
      const start = table();
      for (const { op: theirs, left } of THEIRS[kind]) {
        const wanted = plain({ ...start[kind].t1!, ...moved, ...left });
        for (const mine of [dragged(kind, start, path(kind)), dragged(kind, start, path(kind), apply(start, theirs))]) {
          for (const ops of [[mine, theirs], [theirs, mine]]) assert.deepEqual(held(ops.reduce<RoomState>((s, op) => apply(s, op), start), kind), wanted);
        }
      }
    });

    test(`leaves one of the ${kind} deleted and says so, whether it went under the finger or the page had not heard of it`, () => {
      const start = table();
      const gone = apply(start, DELETES[kind]);
      for (const then of [start, gone]) {
        const r = refused(gone, dragged(kind, start, path(kind), then));
        assert.equal(r.code, "invalid", "a page says nothing at all of a thing that is gone");
        assert.match(r.message, new RegExp(`That ${kind.slice(0, -1)} was deleted\\.$`));
      }
      assert.equal(held(apply(apply(start, dragged(kind, start, path(kind))), DELETES[kind]), kind), null);
    });

    test(`moves none of the ${kind} once the DM has turned to another scene`, () => {
      const start = table();
      for (const then of [start, { ...start, [kind]: {} }]) assert.deepEqual(sentBy(kind, start, path(kind), then, "s2"), []);
    });
  }

  test("sends nothing for a light or a stamp let go where the other DM has put it, and all of it where one side agrees", () => {
    const start = table();
    for (const kind of ["lights", "stamps"] as const) {
      const at = (place: object) => ({ ...start, [kind]: { t1: { ...start[kind].t1!, ...place } } }) as RoomState;
      assert.deepEqual(sentBy(kind, start, path(kind), at(moved)), []);
      for (const place of [{ x: 8 }, { y: 7 }]) assert.equal(sentBy(kind, start, path(kind), at(place)).length, 1);
    }
  });

  test("of a stamp, a turn and a new size each keep the others", () => {
    const start = table();
    const turn = dragged("stamps", start, [[5, 5 - 0.5 - ROTATE_HANDLE_PX / SCALE], [6, 4.1], [8, 5.1]]);
    const grow = dragged("stamps", start, [[6.2, 5.7], [7.4, 6.4]]);
    const all = [dragged("stamps", start, path("stamps")), turn, grow].reduce<RoomState>((s, op) => apply(s, op), start).stamps.t1!;
    assert.deepEqual([all.x, all.y, all.rotation, all.tint], [8, 7, 90, "#8d6e63"]);
    assert.ok(all.w > 2);
  });
});

describe("the options and the panes name what their DM changed", () => {
  const last = (sent: unknown[]) => sent.at(-1) as { only?: string[] };

  test("of a stamp, each button its own field", async () => {
    const start = table();
    start.stamps.t2 = { ...start.stamps.t1!, id: "t2", z: 9 };
    const at = roomPage(start, DM as never);
    at.scope.get(stampSlot).store.setState({ selectedId: "t1" });
    const Slots = () => h("div", null, ...useStampSlots({ more: () => null }).slots.map((s) => h("div", { key: s.id, "data-slot": s.id }, s.control)));
    await at.draw(h(Slots));
    for (const [name, field] of [[/^Flip$/, "flip"], [/^Bring to front$/, "z"], [/^DM only$/, "visibility"]] as const) {
      await press(named(at.root, "button", name)[0]!);
      assert.deepEqual(last(at.sent).only, [field]);
    }
    assert.equal(apply(start, at.sent[0] as Op).stamps.t1!.flip, undefined, "turned off, it is taken away");
  });

  test("of a light, each control its own fields", async () => {
    const start = table();
    const at = roomPage(start, DM as never);
    await at.draw(h(LightEditor, { light: start.lights.t1!, onClose() {}, sheet: false, controls: null }));
    const input = (name: string) => (at.root.querySelectorAll("input") as PageInput[]).find((i) => i.getAttribute("aria-label") === name || i.closest("label")?.textContent === name)!;
    await press(named(at.root, "button", /^Lit$/)[0]!);
    assert.deepEqual(last(at.sent).only, ["on"]);
    await press(named(at.root, "button", /^Walls cast shadows$/)[0]!);
    assert.deepEqual(last(at.sent).only, ["walls"]);
    await press(input("Lamp"));
    assert.deepEqual(last(at.sent).only, ["bright", "dim", "label"]);
    input("Name").focus();
    await type("y");
    input("Name").blur();
    await settled();
    assert.deepEqual(last(at.sent).only, ["label"]);
    assert.ok(at.sent.every((op) => clientOpSchema.safeParse(op).success));

    const before = at.sent.length;
    input("Name").focus();
    await type("z");
    await at.changes({ ...start, lights: {} });
    endPages();
    assert.equal(at.sent.length, before, "a name typed for a light that another DM deleted");
  });

  test("a name typed for a light is told of as another DM deletes the light, and not as this DM does", async () => {
    for (const [label, of] of [["Torch", "the name typed for the light Torch"], [undefined, "the name typed for a light"]] as const) {
      const start = table();
      start.lights.t1 = { ...start.lights.t1!, label };
      const gone = { view: { ...start, lights: {} }, you: DM, projectedSceneId: "s1" } as never;
      const at = roomPage(start, DM as never);
      const lost = () => [...at.scope.get(heldFormsSlot).takeStopped(gone)];
      const open = async () => {
        await at.draw(h(LightEditor, { light: start.lights.t1!, onClose() {}, sheet: false, controls: null }));
        (at.root.querySelectorAll("input") as PageInput[]).find((i) => i.getAttribute("aria-label") === "Name")!.focus();
      };
      await open();
      assert.deepEqual(lost(), [], "nothing typed");
      await type("s");
      assert.deepEqual(lost(), [["The light was deleted.", [of]]]);
      await type("s");
      // On an iPhone a tap on a button leaves the focus in the field.
      const tap = async (timeStamp: number) => {
        named(at.root, "button", /Delete/)[0]!.dispatchEvent(new PageEvent("click", { detail: 1, timeStamp }));
        await settled();
      };
      await tap(performance.now());
      await tap(performance.now() + PRESS_AGAIN_MS);
      assert.ok(at.sent.some((op) => "remove" in (op as object)), "deleted");
      assert.deepEqual(lost(), []);
      endPages();
    }
  });

  test("of a label: what its DM has not changed follows the room, and Done sends none of it", async () => {
    let label = table().labels.t1!;
    const at = roomPage(table(), DM as never);
    const room = (patch: object) => {
      label = { ...label, ...patch };
      return at.draw(h(LabelEditor, { key: "t1", label, onClose() {}, sheet: false, controls: null }));
    };
    const holds = new Set<symbol>();
    Object.assign(at.store.ui, { holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.add(key)) });
    await room({});
    const inputs = () => at.root.querySelectorAll("input") as PageInput[];
    const field = () => inputs().find((i) => i.getAttribute("aria-label") === "Label text")!;
    const size = (name: string) => inputs().find((i) => i.type === "radio" && i.closest("label")?.textContent === name)!;
    const done = async () => {
      field().dispatchEvent(new PageEvent("keydown", { key: "Enter" }));
      await settled();
      return last(at.sent);
    };
    field().focus();
    await type("s");
    assert.equal(holds.size, 1, "a label changed and not saved yet holds the page's reload and a swipe");
    await room({ size: 1.3 });
    assert.deepEqual((await done()).only, ["text"]);
    await room({ size: 0.7, text: field().value });
    assert.equal(holds.size, 0);

    await press(size("L"));
    await room({ text: "Crypt", x: 9 });
    assert.equal(field().value, "Crypt");
    assert.equal(field().getAttribute("data-saved-value"), "Crypt", "so a swipe reads nothing typed in it");
    assert.deepEqual(await done(), { t: "build.label", sceneId: "s1", labelId: "t1", label: { x: 9, y: 5, text: "Crypt", size: 1.1 }, only: ["size"] });

    field().focus();
    await type("s");
    await room({ size: 0.45, text: "Vault" });
    assert.equal(field().value, "Crypts", "the DM's own words stay");
    assert.deepEqual((await done()).only, ["text", "size"]);
    await press(size("S"));
    await room({ size: 0.7 });
    assert.deepEqual(await done(), { t: "build.label", sceneId: "s1", labelId: "t1", label: { x: 9, y: 5, text: "Crypts", size: 0.7 }, only: ["text"] });
  });
});
