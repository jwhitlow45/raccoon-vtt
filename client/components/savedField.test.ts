import { PageEvent, place, press, settled, type as typeText, type PageInput } from "./testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Light, RoomState, Scene, Trap } from "#shared/model.ts";
import { PHASE_WORDS } from "#shared/reducer/phases.ts";
import { scene } from "#shared/testutil.ts";
import { Server, Window } from "../features/edits/testing.ts";
import { refusalText } from "../state/store.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useStore } = await import("zustand");
const { useSavedField } = await import("./useSavedField.ts");
const { NumberInput } = await import("../features/scenes/controls.tsx");
const { RoomProvider, useRoomView } = await import("../state/view.ts");
const { RoomScopeProvider } = await import("../state/scope.ts");

/*
 * A name or a number that saves as its field is left. Each of these fields
 * was written by hand, and one that somebody else changed meanwhile took the
 * room's value over what was being typed.
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), ResizeObserver: class { observe() {} disconnect() {} } });

let leave = () => {};
afterEach(() => leave());

async function drawn(what: () => ReturnType<typeof createElement> | null) {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(what));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  return { root: at.root, field: (label?: string) => at.root.querySelectorAll("input").find((i) => label === undefined || i.getAttribute("aria-label") === label) as PageInput };
}
async function write(field: PageInput, text: string): Promise<void> {
  field.focus();
  field.setSelectionRange(0, field.value.length);
  await typeText(text);
}

describe("a field that saves as it is left", () => {
  const made = (saved: string, save?: (typed: string) => "stays" | void, stands?: () => boolean) => {
    const at = createStore(() => ({ saved, here: true }));
    const sent: string[] = [];
    const Field = () => {
      const { field } = useSavedField(useStore(at, (s) => s.saved), save ?? ((typed) => void sent.push(typed)), { stands });
      return createElement("input", field);
    };
    const Place = () => (useStore(at, (s) => s.here) ? createElement(Field) : null);
    return { at, sent, Place, turn: async (next: Partial<{ saved: string; here: boolean }>) => (at.setState(next), await settled()) };
  };

  test("keeps what is being typed as the value changes under it, and follows the value while nobody types", async () => {
    const f = made("Cave");
    const { field } = await drawn(f.Place);
    await f.turn({ saved: "Cavern" });
    assert.equal(field().value, "Cavern");
    await write(field(), "Crypt");
    await f.turn({ saved: "Grotto" });
    assert.equal(field().value, "Crypt");
    field().blur();
    await settled();
    assert.deepEqual(f.sent, ["Crypt"]);
    assert.equal(field().value, "Grotto", "the room's value, as nothing took the text here");
  });

  test("saves once by Enter and the blur after it, and nothing where nobody typed or Escape let it go", async () => {
    const f = made("Cave");
    const { field } = await drawn(f.Place);
    field().focus();
    await press("Enter");
    field().blur();
    assert.deepEqual(f.sent, []);
    await write(field(), "Crypt");
    await press("Escape");
    assert.equal(field().value, "Cave");
    await write(field(), "Crypt");
    await press("Enter");
    field().blur();
    assert.deepEqual(f.sent, ["Crypt"]);
  });

  test("keeps a text that can't be saved, for the error under it, whatever the room says meanwhile", async () => {
    const f = made("Cave", () => "stays");
    const { field } = await drawn(f.Place);
    await write(field(), "Crypt");
    field().blur();
    await f.turn({ saved: "Grotto" });
    assert.equal(field().value, "Crypt");
  });

  test("saves as it goes with its place, unless the place no longer stands", async () => {
    for (const stands of [true, false]) {
      const f = made("Cave", undefined, () => stands);
      const { field } = await drawn(f.Place);
      await write(field(), "Crypt");
      await f.turn({ here: false });
      assert.deepEqual(f.sent, stands ? ["Crypt"] : []);
      leave();
    }
  });

  test("as a number sends what its bounds allow, and goes back where it is none", async () => {
    const sent: number[] = [];
    const { field } = await drawn(() => createElement(NumberInput, { label: "Bright", value: 20, min: 0, max: 60, onChange: (n) => void sent.push(n) }));
    for (const [typed, now] of [["abc", []], ["400", [60]], ["20", [60]], ["7.6", [60, 8]]] as const) {
      await write(field(), typed);
      field().blur();
      await settled();
      assert.deepEqual(sent, now, typed);
      assert.equal(field().value, "20");
    }
  });
});

describe("a name or number typed as another DM takes away what it is of", () => {
  /** A DM's window over a room that the other one changes. */
  async function window(state: Partial<RoomState>, what: () => ReturnType<typeof createElement> | null) {
    const server = new Server();
    server.state = { ...server.state, ...state };
    const w = new Window(server);
    const at = await drawn(() => createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(what) }) }));
    return { w, ...at, hear: async () => (w.hear(), await settled()) };
  }

  test("brings no phase back with its name", async () => {
    const { PhasesSection } = await import("../features/phases/PhasesSection.tsx");
    const phases = ["a", "b", "c"].map((id) => ({ id, name: `Phase ${id}`, assetId: id, widthPx: 2000, heightPx: 2000 }));
    const s1 = { ...scene("s1"), map: { assetId: "a", widthPx: 2000, heightPx: 2000, cellPx: 50, originPx: { x: 0, y: 0 } }, phases, phaseId: "a" } as unknown as Scene;
    const r = await window({ scenes: { s1 } }, () => {
      const now = useRoomView((s) => s.view?.scenes.s1);
      return now ? createElement(PhasesSection, { scene: now }) : null;
    });
    const row = r.root.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === "Edit Phase b")!;
    row.dispatchEvent(new PageEvent("click", { detail: 0 }));
    await settled();
    await write(r.field("Phase name"), "Flooded");
    r.w.server.change({ t: "scene.update", sceneId: "s1", patch: { phases: [phases[0], phases[2]] as never } });
    await r.hear();
    assert.ok(r.field("Phase name") === undefined);
    r.w.answerAll();
    assert.deepEqual(r.w.server.state.scenes.s1!.phases!.map((p) => p.name), ["Phase a", "Phase c"]);
    assert.deepEqual(r.w.says(), [refusalText("invalid", PHASE_WORDS.gone)], "the DM reads what became of the name");
  });

  test("brings no light back, and a name still being typed keeps the other's move of it", async () => {
    const { LightEditor } = await import("../features/lights/LightPane.tsx");
    const torch = { id: "l1", rev: 0, sceneId: "s1", x: 2, y: 2, bright: 20, dim: 20, on: true, walls: true } as unknown as Light;
    const r = await window({ lights: { l1: torch } }, () => {
      const light = useRoomView((s) => s.floorView?.lights.l1);
      return light ? createElement(LightEditor, { light, onClose() {}, sheet: false, controls: null }) : null;
    });
    await write(r.field("Name"), "Brazier");
    r.w.server.change({ t: "build.lights", sceneId: "s1", put: [{ id: "l1", x: 9, y: 9, bright: 20, dim: 20, on: true, walls: true } as never] });
    await r.hear();
    assert.equal(r.field("Name").value, "Brazier");
    r.field("Name").blur();
    await settled();
    assert.deepEqual(r.w.sent.map((op) => (op as { put: Partial<Light>[] }).put.map((l) => [l.label, l.x])), [[["Brazier", 9]]]);
    r.w.answerAll();
    await settled();
    await write(r.field("Name"), "Lantern");
    r.w.server.change({ t: "build.lights", sceneId: "s1", remove: ["l1"] });
    await r.hear();
    assert.ok(r.field("Name") === undefined);
    assert.equal(r.w.sent.length, 1);
  });

  test("saves a light's name that was being typed as its DM turned to another floor", async () => {
    const { LightEditor } = await import("../features/lights/LightPane.tsx");
    const torch = { id: "l1", rev: 0, sceneId: "s1", x: 2, y: 2, bright: 20, dim: 20, on: true, walls: true } as unknown as Light;
    const floor = (level: number) => ({ of: "s1", level, name: `Floor ${level}`, height: 10 });
    const r = await window({ lights: { l1: torch }, scenes: { s1: scene("s1", { floor: floor(0) }), s2: scene("s2", { floor: floor(1) }) } }, () => {
      const light = useRoomView((s) => s.floorView?.lights.l1);
      return light ? createElement(LightEditor, { light, onClose() {}, sheet: false, controls: null }) : null;
    });
    await write(r.field("Name"), "Brazier");
    r.w.store.showFloor("s2");
    await settled();
    assert.ok(r.field("Name") === undefined);
    assert.deepEqual(r.w.sent.map((op) => (op as { put: Partial<Light>[] }).put.map((l) => l.label)), [["Brazier"]]);
  });

  test("brings no check, damage or save back to a trap, and all of them are saved as the pane closes", async () => {
    const { default: TrapPane } = await import("../features/traps/TrapPane.tsx");
    const frame = { hidden: false, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 1280, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 }, onClose() {} };
    for (const gone of [true, false]) {
      const shown = createStore(() => ({ open: true }));
      const base = new Server().state.traps.pit!;
      const pit = { ...base, rig: { ...base.rig!, save: { ability: "dex", dc: 13, onPass: "half" }, damage: [{ formula: "1d6", type: "piercing" }, { formula: "2d6", type: "fire" }], find: [{ ability: "wis", skill: "perception", dc: 12 }] } } as unknown as Trap;
      const r = await window({ traps: { pit } }, () => {
        const trap = useRoomView((s) => s.view?.traps.pit);
        return useStore(shown, (s) => s.open) && trap ? createElement(TrapPane, { ...frame, trap }) : null;
      });
      for (const fold of ["Save and damage", "Finding and disarming"]) r.root.querySelectorAll("button").find((b) => b.textContent.startsWith(fold))!.dispatchEvent(new PageEvent("click", { detail: 0 }));
      await settled();
      await write(r.field("What it finds"), "the wire");
      if (gone) {
        r.w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { find: [] } } });
        await r.hear();
        const dice = r.root.querySelectorAll("input").filter((i) => i.getAttribute("aria-label") === "Damage dice") as PageInput[];
        await write(dice[1]!, "8d6");
        r.w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { damage: [pit.rig!.damage![0]!] } } });
        await r.hear();
        await write(r.field("Save DC"), "18");
        r.w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { save: null } } });
        await r.hear();
        assert.deepEqual(r.w.sent, []);
      } else {
        shown.setState({ open: false });
        await settled();
        assert.deepEqual(r.w.sent, [{ t: "trap.update", trapId: "pit", patch: { rig: { find: [{ ability: "wis", skill: "perception", dc: 12, what: "the wire" }] } } }]);
      }
      leave();
    }
  });

  test("never saves a trap's typed DC or dice into the row that took its place, and keeps them in their own", async () => {
    const { default: TrapPane } = await import("../features/traps/TrapPane.tsx");
    const frame = { hidden: false, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 1280, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 }, onClose() {} };
    const base = new Server().state.traps.pit!;
    const find = [{ ability: "wis", skill: "perception", dc: 12 }, { ability: "int", skill: "investigation", dc: 14 }];
    const damage = [{ formula: "1d6", type: "piercing" }, { formula: "2d6", type: "fire" }];
    const pit = { ...base, rig: { ...base.rig!, find, damage } } as unknown as Trap;
    // The row typed in, the one another DM takes away, and what may go out.
    for (const [list, fold, name, at, goes, typed, sends] of [
      ["find", "Finding and disarming", "Check DC", 0, 0, "18", null],
      ["find", "Finding and disarming", "Check DC", 1, 0, "18", [{ ...find[1], dc: 18 }]],
      ["damage", "Save and damage", "Damage dice", 0, 0, "8d6", null],
      ["damage", "Save and damage", "Damage dice", 1, 0, "8d6", [{ ...damage[1], formula: "8d6" }]],
    ] as const) {
      const r = await window({ traps: { pit } }, () => {
        const trap = useRoomView((s) => s.view?.traps.pit);
        return trap ? createElement(TrapPane, { ...frame, trap }) : null;
      });
      r.root.querySelectorAll("button").find((b) => b.textContent.startsWith(fold))!.dispatchEvent(new PageEvent("click", { detail: 0 }));
      await settled();
      const fields = () => r.root.querySelectorAll("input").filter((i) => i.getAttribute("aria-label") === name) as PageInput[];
      await write(fields()[at]!, typed);
      r.w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { [list]: (list === "find" ? find : damage).filter((_, i) => i !== goes) } } } as never);
      await r.hear();
      assert.equal(fields().length, 1);
      assert.equal(fields()[0]!.value, sends ? typed : list === "find" ? "14" : "2d6", `${name} ${at}`);
      fields()[0]!.focus();
      fields()[0]!.blur();
      await settled();
      assert.deepEqual(r.w.sent.map((op) => (op as unknown as { patch: { rig: Record<string, unknown> } }).patch.rig[list]), sends ? [sends] : [], `${name} ${at}`);
      leave();
    }
  });
});
