import { PageElement, PageInput, place, pointer, settled, type } from "./testing/dom.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test, type TestContext } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import type { MapPhase, PartyGroup, RoomState, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, member, room, scene, token } from "#shared/testutil.ts";
import { clientFiles } from "../../scripts/style-drift.ts";
import type { PanelHeader } from "../features/panels.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { openingTag } from "./testing/jsx.ts";

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const Kinds = await import("./kinds/index.ts");
const { useAsking } = await import("./kinds/useAsking.ts");
const { ROSE_ATTR } = await import("./rowsInPlace.ts");
const Tools = await import("../features/measure/optionKinds.tsx");
const { DeletePart } = await import("./DeletePart.tsx");
const { ConfirmAction } = await import("../features/dm/controls.tsx");
const { AwayRow } = await import("../features/tokens/AwayRow.tsx");
const { PartyEditor } = await import("../features/encounters/PartyEditor.tsx");
const { SceneDeleteDialog, useSceneDelete } = await import("../features/scenes/SceneDelete.tsx");
const { SceneList } = await import("../features/scenes/SceneList.tsx");
const { PhasesSection } = await import("../features/phases/PhasesSection.tsx");
const { SceneSettings } = await import("../features/scenes/SceneSettings.tsx");
const { GroupMoreSheet } = await import("../features/tokens/GroupMoreSheet.tsx");
const { ArrivalNotice } = await import("../features/scenes/ArrivalNotice.tsx");
const { sceneMade } = await import("../features/scenes/arrival.ts");
const { escapeStepsSlot } = await import("../lib/escape.ts");
const { PanelHeaderHost, subpageBack, usePanelHeader } = await import("../features/panels.ts");
const { useLeaveForm } = await import("../features/tokens/characterPage.ts");
const { SheetHeader } = await import("./SheetHeader.tsx");
const { dmMenuSections, itemsOf } = await import("../pages/chipMenus.ts");
const Chips = await import("../pages/ChipMenus.tsx");
const { SearchSheetHost } = await import("../features/search/SearchSheet.tsx");
const { setSearchSheet } = await import("../state/shortcuts.ts");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");

/*
 * An answer belongs to what was asked. The room changes while a question
 * stands, by another person's hand too: a third token joins the two that
 * "Delete 2 tokens?" names, the players come to the scene it would delete,
 * or a list closes up and brings another row to the place that asked. So
 * each question says what it is `about` (kinds/asking.ts aboutOf). Once that
 * changes, one asked in a button's own place is gone, and one that stands
 * open takes no answer until its new words could be read. Where its words
 * would not show the change it ends (kinds/Remove.tsx useEndsUnseen), and
 * the last line of a creature's card ends it at any change (AwayRow.tsx).
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
Object.assign(PageElement.prototype, { scrollIntoView() {} });

let leave = () => {};
afterEach(() => leave());

/** Something of the room's drawn for real, the ops it sends, and a way to change the room or the thing itself. */
async function drawn(first: ReactNode, view: RoomState = room({ members: { dm1: member("dm1", "dm") } })) {
  const at = place();
  const root = createRoot(at.root as never);
  const sent: ClientOp[] = [];
  const state = (v: RoomState) => ({ view: v, floorView: v, confirmed: v, you: DM, roomId: "r1", sceneId: "s1", projectedSceneId: "s1", connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } });
  const store = createStore(() => state(view));
  const scope = new RoomScope();
  const actions = { dispatch: (op: ClientOp) => sent.push(op), switchScene() {}, newId: () => "new" };
  const show = async (child: ReactNode) => {
    root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { notify() {}, holdReload() {} } as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: child }) }));
    await settled();
  };
  await show(first);
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  // A dialog's stand outside the root.
  const buttons = () => [...document.querySelectorAll("button")] as unknown as PageElement[];
  return {
    root: at.root,
    scope,
    sent,
    show,
    buttons,
    async room(next: RoomState) {
      store.setState(state(next));
      await settled();
    },
    /** The last one so named: a question's own button stands after the one that asked it. */
    button: (name: string | RegExp): PageElement => {
      const found = buttons().filter((b) => (typeof name === "string" ? b.textContent === name : name.test(b.getAttribute("aria-label") ?? b.textContent))).at(-1);
      assert.ok(found, `a button ${name} among ${buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent).join(", ")}`);
      return found;
    },
  };
}

const LATER = PRESS_AGAIN_MS + 50;
/** A press `ms` from now, by its own time. */
const press = (on: PageElement, ms = LATER) => pointer(on, { at: performance.now() + ms });

/** What a scene's three dots do with its Delete, without their menu. */
function DeletesScene(props: { scene: Scene; scenes: readonly Scene[] }) {
  const deletion = useSceneDelete(props.scene, props.scenes, true);
  const [asked, setAsked] = useState(false);
  return [
    createElement("button", { key: "asks", onClick: () => setAsked(true) }, "Delete scene…"),
    asked ? createElement(SceneDeleteDialog, { key: "question", scene: props.scene, deletion, onClose: () => setAsked(false) }) : null,
  ];
}

/** One of the app's Menu: it stands in a popover, which the test page has no layout for, so its hook is what is pressed here. */
function Line(props: { about: string; onPick(): void }) {
  const asking = useAsking<"gone">(
    () => props.about,
    () => true,
  );
  return createElement("button", { onClick: (e: { timeStamp: number }) => void (asking.tap("gone", e.timeStamp, "pointer") === "remove" && props.onPick()) }, "Delete");
}

describe("a question in a button's own place", () => {
  type Asker = (about: string, deed: () => void, words?: string) => ReactNode;
  const ASKERS: Record<string, Asker> = {
    "a Remove": (about, onRemove, words = "Delete") => createElement(Kinds.Remove, { about, onRemove, children: words }),
    "a Remove that is a sign": (about, onRemove, words = "Delete") => createElement(Kinds.Remove, { about, alone: true, onRemove, children: words }),
    "a menu's line": (about, onPick, words = "Delete") => createElement(Line, { about: Kinds.aboutOf(about, words), onPick }),
    "a tool's OptRemove": (about, onRemove, words = "Delete") => createElement(Tools.OptRemove, { about, onRemove, children: words }),
  };
  for (const [name, asker] of Object.entries(ASKERS)) {
    test(`of ${name} takes no answer from a double tap's second half, one a moment later, and asks again after its deed`, async () => {
      let done = 0;
      const one = (await drawn(asker("goblin", () => (done += 1)))).buttons()[0]!;
      await press(one, 0);
      for (const ms of [100, 300]) await press(one, ms);
      assert.equal(done, 0, "nor from a third tap");
      await press(one);
      assert.equal(done, 1, "the question still stood after them");
      await press(one, 0);
      assert.equal(done, 1, "the next tap asks");
    });

    test(`of ${name} is gone once it is about something else, so the next tap asks`, async () => {
      let done = 0;
      const draw = (about: string, words?: string) => asker(about, () => (done += 1), words);
      const r = await drawn(draw("goblin"));
      const one = () => r.buttons()[0]!;
      await press(one(), 0);
      await r.show(draw("goblin"));
      await press(one());
      assert.equal(done, 1, "a mere redraw leaves it");

      await press(one(), 0);
      await r.show(draw("ogre"));
      await press(one());
      assert.equal(done, 1, "the ogre was not asked about");
      await press(one());
      assert.equal(done, 2, "and is by now");

      await press(one(), 0);
      await r.show(draw("goblin"));
      await r.show(draw("ogre"));
      await press(one());
      assert.equal(done, 2, "one that was let go stays so as its subject comes back");
      await r.show(draw("ogre", "Delete both"));
      await press(one());
      assert.equal(done, 2, "other words ask another question");
    });
  }
});

test("the question of a Remove that goes off is over, and once it is on again the next press asks anew", async () => {
  let done = 0;
  const draw = (disabled: boolean) => createElement(Kinds.Remove, { about: "hall", disabled, onRemove: () => (done += 1), children: "Fog all" });
  const r = await drawn(draw(false));
  const one = () => r.buttons()[0]!;
  await press(one(), 0);
  await r.show(draw(true));
  await r.show(draw(false));
  await press(one());
  assert.equal(done, 0, "that press asks");
  await press(one());
  assert.equal(done, 1);
});

describe("a question that stands open", () => {
  type Way = { about: string; onLeave(): void; onRemove(): void; busy: boolean; busyWords: string };
  type Asker = (way: Way, words: string) => ReactNode;
  const onLeave = () => {};
  const ASKERS: Record<string, Asker> = {
    "a RemoveStep": (way, lost) => createElement(Kinds.RemoveStep, { ...way, lost, children: "Delete it" }),
    "a RemoveStep, whose words are drawn in parts": (way, words) => createElement(Kinds.RemoveStep, { ...way, lost: createElement("p", {}, createElement("b", {}, words)), children: "Delete it" }),
    "a RemoveStep with words beside it": (way, beside) => createElement(Kinds.RemoveStep, { ...way, beside, lost: "Delete it?", children: "Delete it" }),
    "a RemoveDialog, by its title": (way, title) => createElement(Kinds.RemoveDialog, { ...way, title, lost: "It is gone for good.", children: "Delete it" }),
    "a RemoveDialog, by what is lost": (way, words) => createElement(Kinds.RemoveDialog, { ...way, title: "Delete it?", lost: createElement("p", {}, words), children: "Delete it" }),
    "an AskRow": (way, beside) => createElement(Kinds.AskRow, { ...way, beside, children: "Delete it" }),
  };
  for (const [name, asker] of Object.entries(ASKERS)) {
    test(`of ${name} ends once its answer would take something else and its words read as before`, async () => {
      let left = 0;
      const draw = (about: string, words: string, busy = false) => asker({ about, onLeave: () => (left += 1), onRemove() {}, busy, busyWords: "Deleting" }, words);
      const r = await drawn(draw("a, b", "2 tokens go."));
      await r.show(draw("a, b", "2 tokens go."));
      await r.show(draw("a, b", "Both tokens go."));
      assert.equal(left, 0, "a redraw and new words for the same two leave it");
      await r.show(draw("a, b, c", "3 tokens go."));
      assert.equal(left, 0, "so do words that name the change");
      await r.show(draw("a, b, d", "3 tokens go."));
      assert.equal(left, 1, "nobody could tell that c gave way to d");
      await r.show(draw("a, b, d", "3 tokens go.", true));
      await r.show(draw("a, b, e", "3 tokens go.", true));
      assert.equal(left, 1, "it stays while the deed is under way");
      await r.show(draw("a, b, e", "3 tokens go."));
      assert.equal(left, 2, "and ends after it");
    });

    test(`of ${name} stays where its words name the change, and takes no answer for half a second`, async () => {
      let done = 0;
      const draw = (words: string) => asker({ about: words, onLeave, onRemove: () => (done += 1), busy: false, busyWords: "Deleting" }, words);
      const r = await drawn(draw("goblin"));
      const red = r.button("Delete it");
      await press(red, 100);
      assert.equal(done, 0, "a double tap's second half");
      await press(red);
      assert.equal(done, 1);
      const asked = performance.now();
      await new Promise((later) => setTimeout(later, 60));
      await r.show(draw("ogre"));
      assert.equal(r.button("Delete it") === red, true, "the same button, so the focus and what was typed beside it stay");
      await pointer(red, { at: asked + LATER });
      assert.equal(done, 1, "nobody has read the new question yet");
      await press(red);
      assert.equal(done, 2);
    });
  }

  test("closes in the place that opened it, and that place asks anew: a page's last section, a creature's Delete, and Change the password after more is typed", async () => {
    const PLACES: Record<string, (about: string, deed: () => void) => ReactNode> = {
      Delete: (about, onRemove) => createElement(DeletePart, { about, lost: "Removes it with its floors.", ask: "Delete Tower and its 2 floors?", deed: "Delete it", onRemove, children: "Delete" }),
      "Delete tokens": (about, onRemove) => createElement(AwayRow, { about, lost: "Their notes go too.", question: "Delete 2 tokens?", onRemove, children: "Delete tokens" }),
      Change: (about, onConfirm) => createElement(ConfirmAction, { about, label: "Change", confirmLabel: "Change it", warning: "Every player is signed out. Are you sure?", onConfirm }),
    };
    for (const [words, draw] of Object.entries(PLACES)) {
      let done = 0;
      const deed = () => void (done += 1);
      const r = await drawn(draw("one", deed));
      const open = () => r.root.querySelectorAll('[role="group"]').length;
      await press(r.button(`${words}\u2026`), 0);
      assert.equal(open(), 1, words);
      await r.show(draw("two", deed));
      assert.equal(open(), 0, `${words}: the question about the one is gone`);
      await r.show(draw("one", deed));
      assert.equal(open(), 0, `${words}: for good`);
      await press(r.button(`${words}\u2026`), 2 * LATER);
      assert.deepEqual([open(), done], [1, 0], words);
      leave();
    }
  });

  test("starts anew over other words too, and a screen reader hears them", async () => {
    let done = 0;
    const draw = (lost: string) => createElement(Kinds.RemoveStep, { about: "scene", lost, onLeave, onRemove: () => (done += 1), children: "Delete it" });
    const r = await drawn(draw("One player is here."));
    const asked = performance.now();
    await new Promise((later) => setTimeout(later, 60));
    await r.show(draw("Two players are here."));
    await pointer(r.button("Delete it"), { at: asked + LATER });
    assert.equal(done, 0);
    assert.equal(r.root.querySelectorAll('[aria-live="polite"]').at(-1)?.textContent, "Two players are here.");
  });
});

describe("Escape with the focus on the button that asked", () => {
  test("takes back the question alone: two quick presses on Delete leave the focus there, and the room asks for what stands open", async () => {
    let done = 0;
    const r = await drawn(createElement(AwayRow, { about: "goblin", lost: "Its notes go too.", question: "Delete Goblin?", onRemove: () => (done += 1), children: "Delete" }));
    const steps = r.scope.get(escapeStepsSlot);
    assert.equal(steps.size, 0);
    await press(r.button("Delete\u2026"), 0);
    assert.ok(r.root.textContent.includes("Delete Goblin?"));
    const [step] = steps;
    assert.ok(step && r.root.contains(step.el as never), "it is on the room's list");
    step.cancel();
    await settled();
    assert.deepEqual([r.root.textContent.includes("Delete Goblin?"), done, steps.size], [false, 0, 0]);
  });

  /** The scene list with two scenes that players would see whole, and a way to press "Move players here" in the three dots of one. */
  async function sceneList(t: TestContext) {
    // A menu closes where its button has no box.
    t.mock.method(PageElement.prototype, "getBoundingClientRect", () => ({ left: 10, top: 10, right: 110, bottom: 54, width: 100, height: 44 }));
    const scenes = { s1: scene("s1", { name: "Hall" }), vault: scene("vault", { name: "Vault", order: 1, fogEnabled: false }), crypt: scene("crypt", { name: "Crypt", order: 2, fogEnabled: false }) };
    const r = await drawn(createElement(SceneList, { scenes: Object.values(scenes), viewingId: "s1", playerSceneId: "s1" }), room({ members: { dm1: member("dm1", "dm") }, scenes }));
    /** The first line of that scene's dots. */
    const firstLine = async (name: string) => {
      await press(r.button(new RegExp(`^More for ${name}$`)));
      return r.root.querySelectorAll('[role="menuitem"]')[0]!;
    };
    const move = async (name: string) => {
      const line = await firstLine(name);
      assert.ok(line.textContent.startsWith("Move players here"), `the first line is ${line.textContent}`);
      await press(line);
    };
    return { ...r, firstLine, move };
  }

  test("does so for a scene's Move players here too, and for the next scene's once that asks instead", async (t) => {
    const r = await sceneList(t);
    const steps = r.scope.get(escapeStepsSlot);
    for (const name of ["Vault", "Crypt"]) {
      await r.move(name);
      assert.equal(steps.size, 1);
      const [step] = steps;
      assert.ok(r.root.contains(step!.el as never) && step!.el.textContent!.includes("Move anyway"), `${name}'s own question is the one on the list`);
    }
    [...steps][0]!.cancel();
    await settled();
    assert.deepEqual([r.root.textContent.includes("Move anyway"), steps.size, r.sent.length], [false, 0, 0]);
  });

  test("a scene the players would see whole takes them by Move anyway alone: the same line picked again still asks, and the dots of the scene they are on have no such line", async (t) => {
    const r = await sceneList(t);
    for (const name of ["Vault", "Crypt", "Crypt"]) await r.move(name);
    assert.deepEqual(r.sent, []);
    await press(r.button("Move anyway"));
    assert.partialDeepStrictEqual(r.sent, [{ t: "room.setPlayerScene", sceneId: "crypt" }]);
    assert.ok((await r.firstLine("Hall")).textContent.startsWith("Duplicate\u2026"));
  });

  test("does so where only the header asks, as for a form left by Back with something typed: the form stays with it, and the focus stays on Back", async () => {
    let left = 0;
    // As CharactersPanel's New character and CompanionsSection's form are wired. The type of a header asks every other one for its `onStay`.
    function Form() {
      const asks = useLeaveForm("new", { name: "Mara" }, true, () => (left += 1), 0, 0);
      usePanelHeader({ title: "New character", parent: "Characters", onBack: () => asks.press("back"), armed: asks.asking === "back" ? "Discard changes?" : null, onStay: asks.stay });
      return null;
    }
    function Sheet() {
      const [page, setPage] = useState<PanelHeader | null>(null);
      return createElement("div", null, page ? createElement(SheetHeader, { title: page.title, back: subpageBack(page) }) : null, createElement(PanelHeaderHost, { onHeader: setPage }, createElement(Form)));
    }
    const r = await drawn(createElement(Sheet));
    const steps = r.scope.get(escapeStepsSlot);
    const back = r.button(/^Back to Characters$/);
    for (let round = 0; round < 2; round++) {
      assert.equal(steps.size, 0);
      await press(back);
      assert.equal(back.getAttribute("aria-label"), "Discard changes?");
      const [step] = steps;
      assert.ok(step?.el === (back as never), "the button that asks is on the room's list, the same one the focus is on");
      step!.cancel();
      await settled();
      assert.deepEqual([back.getAttribute("aria-label"), steps.size, left], ["Back to Characters", 0, 0]);
    }
    await press(back);
    await press(back, 2 * LATER);
    assert.equal(left, 1, "asked again, a second press still leaves");
  });

  test("leaves one whose deed is under way", async () => {
    const r = await drawn(createElement(Kinds.RemoveStep, { about: "x", lost: "Gone.", busy: true, busyWords: "Deleting", onLeave() {}, onRemove() {}, children: "Delete it" }));
    assert.equal(r.scope.get(escapeStepsSlot).size, 0);
  });
});

describe("the room changes under a question", () => {
  test("players who come to the scene are not left without a map by a yes that did not name them", async () => {
    const scenes = { s1: scene("s1", { name: "Hall" }), crypt: scene("crypt", { name: "Crypt", order: 1 }) };
    const at = (playerSceneId: string) => {
      const r = room({ members: { dm1: member("dm1", "dm") }, scenes });
      return { ...r, meta: { ...r.meta, playerSceneId } };
    };
    const r = await drawn(createElement(DeletesScene, { scene: scenes.s1, scenes: Object.values(scenes) }), at("crypt"));
    await press(r.button(/^Delete scene/), 0);
    const asked = performance.now();
    assert.ok(!document.body.textContent!.includes(LEAVE_PLAYERS_ASK));
    await new Promise((later) => setTimeout(later, 60));
    await r.room(at("s1"));
    assert.ok(document.body.textContent!.includes(LEAVE_PLAYERS_ASK), "the question names them now");
    await pointer(r.button("Delete scene"), { at: asked + LATER });
    assert.deepEqual(r.sent, [], "the DM has not read that yet");
    await press(r.button("Delete scene"));
    assert.partialDeepStrictEqual(r.sent, [{ t: "scene.delete", sceneId: "s1", leavePlayers: true }]);
  });

  test("a scene's floors that only change places leave the question about them, and one swapped for another closes it", async () => {
    const floor = (id: string, level: number) => scene(id, { name: "Tower", floor: { of: "s1", level, name: id, ...(level === 0 ? {} : { height: 10 }) } });
    const at = (...upper: string[]) => {
      const r = room({ members: { dm1: member("dm1", "dm") }, scenes: { ...Object.fromEntries(["s1", ...upper].map((id, level) => [id, floor(id, level)])), hall: scene("hall", { name: "Hall", order: 1 }) } });
      return { ...r, meta: { ...r.meta, playerSceneId: "hall" } };
    };
    const { s1, hall } = at("attic", "roof").scenes;
    const r = await drawn(createElement(DeletesScene, { scene: s1!, scenes: [s1!, hall!] }), at("attic", "roof"));
    const asks = () => /Delete Tower and its 3 floors\?/.test(document.body.textContent!);
    await press(r.button(/^Delete scene/), 0);
    await r.room(at("roof", "attic"));
    assert.ok(asks(), "the same three floors");
    await r.room(at("roof", "loft"));
    assert.ok(!asks(), "the loft was not asked about");
    await press(r.button(/^Delete scene/), 2 * LATER);
    await r.room(at("loft", "roof"));
    await press(r.button("Delete scene"), 3 * LATER);
    assert.partialDeepStrictEqual(r.sent, [{ t: "scene.delete", sceneId: "s1" }]);
  });

  test("so does the map image's Remove as its phases change places", async () => {
    const map = { assetId: "day", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
    const phases: MapPhase[] = ["day", "night"].map((id) => ({ id, name: id, assetId: id, widthPx: 700, heightPx: 700 }));
    const settings = (list: MapPhase[]) => {
      const one = scene("s1", { name: "Hall", map, phases: list });
      return [createElement(SceneSettings, { scene: one, scenes: [one], close() {} } as never), room({ members: { dm1: member("dm1", "dm") }, scenes: { s1: one } })] as const;
    };
    const [first, view] = settings(phases);
    const r = await drawn(first, view);
    await press(r.button(/^Map image/), 0);
    const gone = () => press(r.button(/^Remove map image/));
    await gone();
    const [turned, next] = settings([...phases].reverse());
    await r.room(next);
    await r.show(turned);
    await new Promise((later) => setTimeout(later, LATER));
    await gone();
    assert.deepEqual(r.sent.map((op) => op.t), ["scene.setMap"]);
  });

  test("a map phase's Remove asks anew once its answer would switch the map, or switch it to another phase than it said", async () => {
    const map = { assetId: "day", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
    const phase = (id: string, name = id): MapPhase => ({ id, name, assetId: id, widthPx: 700, heightPx: 700 });
    const hall = (phaseId: string, ...phases: MapPhase[]) => scene("s1", { name: "Hall", map, phases, phaseId });
    const section = (one: ReturnType<typeof hall>) => createElement(PhasesSection, { scene: one });
    const [day, dusk, night] = [phase("day"), phase("dusk"), phase("night")];
    const r = await drawn(section(hall("day", day, dusk, night)));
    await press(r.button(/^Edit night/), 0);
    const remove = (ms: number) => press(r.button(/^Remove night/), ms);
    await remove(2 * LATER);
    for (const [now, says] of [
      [hall("night", day, dusk, night), "another DM shows it"],
      [hall("night", dusk, day, night), "and puts dusk first"],
      [hall("night", phase("dusk", "Fire"), day, night), "and calls that Fire"],
    ] as const) {
      await r.show(section(now));
      await remove(3 * LATER);
      assert.deepEqual(r.sent, [], says);
    }
    await remove(4 * LATER);
    assert.deepEqual(r.sent.map((op) => op.t), ["scene.update"]);
  });

  test("and so does the 3D models' Remove as the creatures that wear them draw in another order", async () => {
    const wears = (id: string) => ({ assetId: id, crop: { cx: 0.5, cy: 0.5, zoom: 1 }, model: { assetId: `${id}-model`, side: 1, anchorY: 0.5, boxes: [] } });
    const pair = ["goblin", "ogre"].map((id) => token(id, { image: wears(id) }));
    const sheet = (tokens: typeof pair) => createElement(GroupMoreSheet, { tokens, onClose() {}, opener: { current: null } });
    const r = await drawn(sheet(pair));
    await press(r.button(/^3D model/), 0);
    const remove = () => r.button(/^Remove model/);
    await press(remove());
    await r.show(sheet([...pair].reverse()));
    await press(remove(), 2 * LATER);
    assert.deepEqual(r.sent.map((op) => op.t), ["token.update", "token.update"]);
  });

  test("the notice's move, whose warning goes away and comes back, asks anew with a time of its own to read it", async () => {
    const at = (fogEnabled: boolean) => {
      const r = room({ members: { dm1: member("dm1", "dm") }, scenes: { s1: scene("s1", { name: "Hall", fogEnabled }), crypt: scene("crypt", { name: "Crypt", order: 1 }) } });
      return { ...r, meta: { ...r.meta, playerSceneId: "crypt" } };
    };
    const r = await drawn(createElement(ArrivalNotice), at(false));
    sceneMade(r.scope, "s1");
    await settled();
    // It takes no press for its first half second (rowsInPlace.ts rises), which is over here.
    for (const card of document.querySelectorAll(`[${ROSE_ATTR}]`)) card.setAttribute(ROSE_ATTR, "-Infinity");
    await press(r.button(/^Move players here/), 0);
    assert.ok(r.root.textContent.includes("Fog is off here"));
    const asked = performance.now();
    // Another DM turns the fog on, and off again.
    await r.room(at(true));
    assert.ok(!r.root.textContent.includes("Fog is off here"));
    await r.room(at(false));
    await pointer(r.button(/^Move players here/), { at: asked + LATER });
    assert.deepEqual(r.sent, [], "that press asks");
    await press(r.button(/^Move players anyway/), 100);
    assert.deepEqual(r.sent, [], "nobody has read it yet");
    await press(r.button(/^Move players anyway/), 2 * LATER);
    assert.partialDeepStrictEqual(r.sent, [{ t: "room.setPlayerScene", sceneId: "s1" }]);
  });

  /** The DM menu. It stands in a popover, as the Line above does, so its lines are drawn as plain buttons. */
  function DmMenu() {
    const host = Chips.useChipHost({ open: true, close() {} } as never);
    const env = Chips.useChipEnv(() => null);
    const items = itemsOf(Chips.useDrawnBy(host, dmMenuSections(Chips.useDmMenuView(false, false, null))));
    return items.map((i) => createElement("button", { key: i.id, role: "option", onClick: (e: { timeStamp: number }) => void host.pick(env, items, i.id, e.timeStamp) }, i.title, i.under?.text));
  }
  const MOVERS: Record<string, { drawn(): ReactNode; open(r: Awaited<ReturnType<typeof drawn>>): Promise<void> }> = {
    "the DM menu": { drawn: () => createElement(DmMenu), open: async () => {} },
    "the room's search": {
      drawn: () => createElement(SearchSheetHost, { wide: true, tools: [], top: 0, panelOptions: {} as never, preview: false }),
      open: async (r) => {
        setSearchSheet(r.scope, true);
        await settled();
        await type("move players here");
      },
    },
  };
  for (const [name, mover] of Object.entries(MOVERS)) {
    test(`${name} moves the players past the warning the DM read, and past no other`, async () => {
      const dark = scene("s1", { name: "Crypt", fogEnabled: true, vision: { on: true, light: "dark" } });
      const lit = scene("s1", { name: "Crypt", fogEnabled: false });
      const at = (s1: typeof dark) => {
        const r = room({ members: { dm1: member("dm1", "dm") }, scenes: { s1, hall: scene("hall", { name: "Hall", order: 1 }) } });
        return { ...r, meta: { ...r.meta, playerSceneId: "hall" } };
      };
      const r = await drawn(mover.drawn(), at(dark));
      await mover.open(r);
      const line = (words: RegExp) => ([...document.querySelectorAll('[role="option"]')] as unknown as PageElement[]).find((el) => words.test(el.textContent));
      const move = /^Move players here/;
      const anyway = /^Move players anyway/;
      await press(line(move)!);
      assert.match(line(anyway)!.textContent, /No party creature on this scene can see/);

      await r.room(at(lit));
      assert.ok(!line(anyway), "the warning the DM read holds no longer");
      await r.room(at(dark));
      assert.ok(!line(anyway), "and one that comes back was not asked anew");
      await r.room(at(lit));
      await press(line(move)!);
      assert.match(line(anyway)!.textContent, /Fog is off here/);
      assert.deepEqual(r.sent, []);
      await press(line(anyway)!, 100);
      assert.deepEqual(r.sent, [], "nobody has read the new warning yet");
      await press(line(anyway)!);
      assert.partialDeepStrictEqual(r.sent[0], { t: "room.setPlayerScene", sceneId: "s1" });
    });
  }

  test("a third token that joins the two is not deleted by a yes to two", async () => {
    let deleted: string[] = [];
    const group = (ids: string[]) => createElement(AwayRow, { about: Kinds.aboutOf(ids), lost: "Their notes go too.", question: `Delete ${ids.length} tokens?`, onRemove: () => (deleted = ids), children: "Delete" });
    const r = await drawn(group(["a", "b"]));
    await press(r.button("Delete\u2026"), 0);
    await r.show(group(["a", "b", "c"]));
    assert.deepEqual(r.buttons().map((b) => b.textContent), ["Delete\u2026"], "the question about two is gone");
    await press(r.button("Delete\u2026"));
    assert.deepEqual(deleted, []);
    await press(r.button("Delete"), 3 * LATER);
    assert.deepEqual(deleted, ["a", "b", "c"], "a yes to three");
  });

  test("a party's level that another one took the place of is not removed by a yes to the first", async () => {
    let party: PartyGroup[] = [{ count: 4, level: 3 }, { count: 1, level: 5 }];
    let changed = 0;
    const draw = () => createElement(PartyEditor, { party, roomParty: { groups: [], unleveled: [] }, onChange: () => (changed += 1) });
    const r = await drawn(draw());
    const first = () => r.buttons().find((b) => /^Remove this level/.test(b.getAttribute("aria-label") ?? ""))!;
    await press(first(), 0);
    assert.equal(first().getAttribute("aria-label"), "Remove this level?");
    party = [{ count: 1, level: 5 }];
    await r.show(draw());
    assert.equal(first().getAttribute("aria-label"), "Remove this level");
    await press(first(), 2 * LATER);
    assert.equal(changed, 0);
  });
});

/** What asks, by a tag. The two last say whose image their Remove would take. */
const TAGS = /<(Remove|OptRemove|RemoveStep|RemoveDialog|AskRow|DeletePart|ConfirmAction|AwayRow|RemoveModel|PhaseRow|ImageField|MonsterImageField)(?=[\s>/])/g;
/** What asks, by a hook, with what it is about as its first argument. */
const HOOKS = /(?<!function )\b(?:useArmed|useAsk|useAsked|useAnswersOnceRead)(?:<[^()]*>)?\(/g;

/** From a bracket to the one that closes it, without the two. */
function inside(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ("({[".includes(text[i]!)) depth++;
    else if (")}]".includes(text[i]!) && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Every place that asks, by its line, with what it says it is about, or null where it says nothing. */
function sites(text: string): { line: number; about: string | null }[] {
  const line = (at: number) => text.slice(0, at).split("\n").length;
  const tags = [...text.matchAll(TAGS)].flatMap((m) => {
    const tag = openingTag(text, m.index);
    // One that opens a question, or has the app's Undo for one, leaves the words to that.
    if (/\sasks="(?:step|undo)"/.test(tag)) return [];
    // The dice requests have an AskRow of their own, which is a row of who is asked.
    if (/import \{ AskRow \} from "[^"]*rolls\/AskRow\.tsx"|import \{ AskRow \} from "\.\/AskRow\.tsx"/.test(text) && m[1] === "AskRow") return [];
    // A helper that says how the place asks takes what it asks about last (areas/store.ts deleteAsks).
    const helper = /\{\.\.\.\w+Asks\([^)]*?([^,()]+)\)\}/.exec(tag);
    if (helper) return [{ line: line(m.index + helper.index), about: helper[1]!.trim() }];
    // What is drawn here hands on all it is given.
    if (/\{\.\.\.props\}/.test(tag) && !/\sabout=/.test(tag)) return [];
    const at = /\sabout=/.exec(tag);
    const value = at ? m.index + at.index + at[0].length : -1;
    const about = !at ? null : text[value] === "{" ? inside(text, value) : (/^"[^"]*"/.exec(text.slice(value))?.[0] ?? null);
    return [{ line: line(at ? value : m.index), about }];
  });
  const hooks = [...text.matchAll(HOOKS)].map((m) => ({ line: line(m.index), about: inside(text, m.index + m[0].length - 1) }));
  const items = [...text.matchAll(/\bkind: "remove"/g)].flatMap((m) => {
    const item = inside(text, text.lastIndexOf("{", m.index));
    return /\basks: "(?:step|undo)"/.test(item) || !/\btitle: /.test(item) ? [] : [{ line: line(m.index), about: /\babout: ([^,}]+)/.exec(item)?.[1] ?? null }];
  });
  return [...tags, ...hooks, ...items];
}

/** What names nothing: words that are always the same, or a place in a list, which another thing may take. */
function namesNothing(about: string): string | null {
  const bare = about.replace(/`[^`$]*`|"[^"]*"/g, "").replace(/\baboutOf\b/g, "");
  if (!/[a-z]/i.test(bare)) return "is always the same";
  return /\b(?:i|j|k|n|at|index|\w+Index|position)\b/.test(bare) ? "is a place in a list" : null;
}

/** A comment on the line itself or on the one over it. */
function hasReason(source: string, line: number): boolean {
  const lines = source.split("\n");
  return /\/\/|\*\//.test(lines[line - 1] ?? "") || /^\s*(?:\/\/|\{?\/\*|\*)|\*\/\}?\s*$/.test(lines[line - 2] ?? "");
}

/** States a place holds by hand for a question of its own, and what ends each as its subject changes. */
const BY_HAND: Readonly<Record<string, string>> = {
  "client/components/DeletePart.tsx": "opened, and its RemoveStep has the about",
  "client/components/kinds/useAsking.ts": "holds the about",
  "client/components/useArmed.ts": "holds the about",
  "client/features/admin/RoomsCard.tsx": "a room's id typed in full answers it, and nothing else",
  "client/features/clock/useDiscard.ts": "any edit takes it back",
  "client/features/dice/groupSave/GroupSave.tsx": "askFor compares all that Apply would send",
  "client/features/encounters/EncountersPanel.tsx": "any edit takes it back",
  "client/features/images/LibraryGrid.tsx": "opened, and its RemoveDialog and its RemoveStep have the about",
  "client/features/journal/JournalEditor.tsx": "opened, and its AskRow has the about",
  "client/features/monsters/MonsterEditor.tsx": "opened, and its AskRow has the about",
  "client/features/pcstats/PcStatsEditor.tsx": "any edit takes it back",
  "client/features/search/SearchSheet.tsx": "holds the about (chipMenus.ts asksFor)",
  "client/features/sound/engine/useSoundAsk.ts": "about this device's own sound",
  "client/features/sound/music/Maker.tsx": "any edit takes it back",
  "client/features/tokens/CharactersPanel.tsx": "opened, and its Finish waits as it changes (useAnswersOnceRead)",
  "client/features/tokens/characterPage.ts": "holds the draft it asked about",
  "client/features/tokens/EffectsSection.tsx": "opened, and its RemoveStep has the about",
  "client/features/tokens/MaxHpChoice.tsx": "asks only while the field holds that number",
  "client/features/vision/PlayersSee.tsx": "holds the about",
  "client/pages/ChipMenus.tsx": "holds the about (chipMenus.ts asksFor)",
  "client/panels/MenuPanel.tsx": "holds the words as they were asked, and one leaves the same room",
};
/** The same names for what asks nobody anything. */
const NO_QUESTION: Readonly<Record<string, string>> = {
  "client/components/LoadBoundary.tsx": "a load that was asked for",
  "client/features/attach/SteerControl.tsx": "a choice that was sent",
  "client/features/dice/DicePanel.tsx": "a count of presses",
  "client/features/display/DisplayRoom.tsx": "a sign-out under way",
  "client/features/encounter/InitiativeStrip.tsx": "cards that were asked for",
  "client/features/outliner/OutlinerPanel.tsx": "a count of presses",
  "client/features/traps/TrapPane.tsx": "a field that is shown",
  "client/lib/backClose.ts": "a count of presses",
  "client/panels/ScenesPanel.tsx": "a count of presses",
};
const HELD = /const \[\w*(?:[aA]rmed|[aA]sk(?:s|ed|ing)?|[cC]onfirm\w*|[lL]eaving)\w*, \w+\] = useState/;

describe("every place that asks", () => {
  const files = clientFiles().filter((f) => !/testutil|testing/.test(f.path));

  test("says what it is about, by more than a place in a list or the same words each time, or says why", () => {
    const wrong = files.flatMap((f) =>
      sites(f.text).flatMap((site) => {
        if (site.about === null) return [`${f.path}:${site.line} does not say what it is about`];
        const nothing = namesNothing(site.about);
        return nothing === null || hasReason(readFileSync(new URL(`../../${f.path}`, import.meta.url), "utf8"), site.line) ? [] : [`${f.path}:${site.line} ${nothing}: ${site.about}`];
      }),
    );
    assert.deepEqual(wrong, []);
    const found = files.reduce((n, f) => n + sites(f.text).length, 0);
    assert.ok(found > 75, `finds them at all: ${found}`);
  });

  test("and the walk tells a place and a constant from a thing", () => {
    const about = (tag: string) => sites(tag).map((s) => (s.about === null ? "nothing said" : (namesNothing(s.about) ?? "fine")));
    assert.deepEqual(about("<Remove alone onRemove={go}>"), ["nothing said"]);
    assert.deepEqual(about("<Remove about={i} onRemove={go}>"), ["is a place in a list"]);
    assert.deepEqual(about("<Remove about={aboutOf(party, props.index)} onRemove={go}>"), ["is a place in a list"]);
    assert.deepEqual(about('<AskRow about="the draft" onRemove={go}>'), ["is always the same"]);
    assert.deepEqual(about('useArmed("this")'), ["is always the same"]);
    assert.deepEqual(about("useAsked<string>((id) => (rows[id] ? aboutOf(id) : null))"), ["fine"]);
    assert.deepEqual(about('{ id: "delete", kind: "remove", title: "Delete" }'), ["nothing said"]);
    assert.deepEqual(about('{ id: "delete", kind: "remove", title: "Delete", about: scene.id }'), ["fine"]);
    assert.deepEqual(about('<Remove asks="step" onRemove={open}>'), []);
    assert.deepEqual(about("<Remove alone {...deleteAsks(you.role, t.id)} onRemove={go}>"), ["fine"]);
    assert.deepEqual(about("<Remove alone {...deleteAsks(you.role, i)} onRemove={go}>"), ["is a place in a list"]);
    assert.equal(hasReason("{/* A level has no id. */}\n<Remove about={i}>", 2), true);
    assert.equal(hasReason("<Line>\n<Remove about={i}>", 2), false);
  });

  test("and one that holds its question by hand has something else that ends it", () => {
    const held = files.filter((f) => HELD.test(f.text)).map((f) => f.path);
    assert.deepEqual(held.filter((path) => !(path in BY_HAND) && !(path in NO_QUESTION)), [], "useArmed and useAsked (useArmed.ts) end it as its subject changes");
    assert.deepEqual([...Object.keys(BY_HAND), ...Object.keys(NO_QUESTION)].filter((path) => !held.includes(path)), [], "holds none any more: take its line out");
  });
});
