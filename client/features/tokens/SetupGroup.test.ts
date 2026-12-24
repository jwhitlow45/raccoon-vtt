import { assertFocus, letGo, page, place, press, settled, type PageElement, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore, useStore } from "zustand";
import type { Character, PcRoll } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, P1, character, room, token } from "#shared/testutil.ts";
import { newRoll, openDraft } from "../pcstats/draft.ts";
import type { SetupStepId } from "./setupSteps.ts";

const { createElement, useMemo } = await import("react");
const { VISUALLY_HIDDEN } = await import("../../lib/a11y.ts");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider, useScoped } = await import("../../state/scope.ts");
const { ROOM_PREVIEW, useHandBack } = await import("../../lib/handBack.ts");
const { openPcStatsSlot, closePcStats } = await import("../pcstats/open.ts");
const { closeSetupSheet, setupSheetSlot } = await import("./characterPage.ts");
const { CharacterPage } = await import("./CharacterCard.tsx");
const { panelFoldsSlot } = await import("./panelFolds.ts");

const RAGE = { id: "rage", name: "Rage", max: 3, used: 0, reset: "long" as const };
const FIGHTER: Character["classes"] = [{ id: "fighter", level: 3 }];
const block = (...names: string[]) => ({ ...openDraft({}).draft.stats, rolls: names.map((name, i): PcRoll => ({ ...newRoll("weapon", `r${i}`), name })) });

/** The hosts beside the page, without the sheets they draw: all a hand-back needs is what is open. */
function Hosts() {
  const sheet = useStore(useScoped(setupSheetSlot), (s) => s.open);
  useHandBack(useMemo(() => (sheet ? [sheet] : []), [sheet]));
  useHandBack(useStore(useScoped(openPcStatsSlot), (s) => s.list));
  return null;
}

let leave = async () => {};
afterEach(() => leave());

/** Bree's page on the test page, with the hosts beside it, in a Room of its own: "view as a player"'s with `preview`. A test may draw the DM's and a preview's. */
async function bree(made: Partial<Character> = {}, you = P1, preview = false) {
  const others = leave;
  const scope = new RoomScope();
  const sent: ClientOp[] = [];
  const view = room({ characters: { bree: character("bree", { name: "Bree", ...made }) }, tokens: { tbree: token("tbree", { kind: "pc", name: "Bree", actor: { ref: "bree" } }), masked: token("masked", { kind: "pc", name: "Stranger", actor: { ref: "bree" } }) } });
  const store = createStore(() => ({ view, roomId: "r1", connection: "open", you, sceneId: "s1", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  const at = place();
  if (preview) at.root.setAttribute(ROOM_PREVIEW, "");
  let root = createRoot(at.root as never);
  const Drawn = (props: { page: string }) => {
    const c = useRoomView((s) => s.view!.characters.bree!);
    const noop = () => {};
    return createElement("div", null, createElement(CharacterPage, { key: props.page, character: c, close: noop, onAddCompanion: noop, onBlocks: noop, onDelete: () => null }), createElement(Hosts));
  };
  const draw = async (key: string) => {
    root.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "id" } as never,
        ui: { notify() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(Drawn, { page: key }) }),
      }),
    );
    await settled();
  };
  await draw("first");
  leave = async () => {
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
    leave = others;
    await others();
  };
  const step = (id: SetupStepId): PageElement | null => at.root.querySelector(`[data-setup-step="${id}"]`);
  return {
    sent,
    scope,
    step,
    page: () => at.root,
    group: () => at.root.querySelector("[data-setup-group]"),
    fold: () => at.root.querySelector("[data-setup-group]")!.querySelector('[data-kind="openLine"]'),
    heading: () => at.root.querySelector("[data-creature-heading]"),
    button: (id: SetupStepId) => step(id)?.querySelector("button") ?? null,
    sheet: () => scope.get(setupSheetSlot).getState().open,
    editors: () => scope.get(openPcStatsSlot).getState().list,
    /** What a Save changes, drawn before its sheet closes. */
    async saved(patch: Partial<Character>) {
      store.setState((s) => ({ view: { ...s.view, characters: { bree: { ...s.view.characters.bree!, ...patch } } } }));
      await settled();
    },
    /** What is open closes, as its Save or Cancel does. */
    async close() {
      const open = this.sheet();
      if (open) closeSetupSheet(scope.get(setupSheetSlot), open.id);
      for (const e of this.editors()) closePcStats(scope.get(openPcStatsSlot), e.key);
      await settled();
    },
    /** The page drawn anew in another place, as a tablet turned across 900 px does. */
    async drawnAnew() {
      await draw("second");
    },
  };
}
type Bree = Awaited<ReturnType<typeof bree>>;

/** Presses a step's button by keyboard. */
async function openFrom(b: Bree, id: SetupStepId) {
  b.button(id)!.focus();
  await press("Enter");
}

const primary = (b: Bree) => (["classes", "statBlock", "attacks", "resources"] as const).filter((id) => b.button(id)?.getAttribute("data-kind") === "main");

describe("First steps on a character's page", () => {
  test("a new character's page opens on them, for its player and the DM, with the first open step's button standing out", async () => {
    for (const you of [P1, DM]) {
      const b = await bree({}, you);
      assert.ok(b.fold()!.textContent.startsWith("First steps"));
      assert.equal(b.fold()!.getAttribute("aria-expanded"), "true");
      assert.equal(b.group()!.querySelectorAll("li").length, 4);
      assert.equal(b.group()!.querySelector("ol")!.getAttribute("role"), "list");
      assert.deepEqual(primary(b), ["classes"]);
      await leave();
    }
  });

  test("a done step says so to a screen reader, shows a check and what it holds, and the next one stands out", async () => {
    const b = await bree({ classes: FIGHTER });
    const [mark, words] = b.step("classes")!.childNodes as PageElement[];
    assert.equal(words!.textContent, "Classes, doneFighter 3");
    assert.equal(mark!.getAttribute("aria-hidden"), "true");
    assert.ok(mark!.querySelector("svg"));
    assert.ok(b.button("classes") === null);
    assert.equal(b.step("statBlock")!.textContent.startsWith("2Stat block"), true, "an open one keeps its number, and no more");
    assert.deepEqual(primary(b), ["statBlock"]);
  });

  test("folded, the row counts what is done, and this device remembers it", async () => {
    const b = await bree({ classes: FIGHTER });
    b.fold()!.focus();
    await press("Enter");
    assert.equal(b.fold()!.textContent, "First steps1 of 4 done");
    assert.ok(b.step("classes") === null);
    assert.equal(b.scope.get(panelFoldsSlot).get({ width: 390, height: 844 })["page.setup"], false);
  });

  test("a page opened with a stat block keeps the rest of them to one line, over the block, and the step that adds the block leaves them open", async () => {
    const stats = block();
    const came = await bree({ stats });
    assert.equal(came.fold()!.getAttribute("aria-expanded"), "false");
    assert.match(came.fold()!.textContent, /^First steps\d of 4 done$/);
    await leave();
    const added = await bree();
    await openFrom(added, "statBlock");
    await added.saved({ stats });
    await added.close();
    assert.equal(added.fold()!.getAttribute("aria-expanded"), "true");
  });

  test("a step's button and the same one further down the page are marked as one action, of this character", async () => {
    const b = await bree();
    const named = (words: string) => ([...b.page().querySelectorAll("button")] as PageElement[]).filter((el) => el.textContent === words).map((el) => el.getAttribute("data-rvtt-action"));
    for (const fold of ["Stat block", "Uses and rest"]) {
      const at = ([...b.page().querySelectorAll('[data-kind="openLine"]')] as PageElement[]).find((el) => el.textContent.startsWith(fold))!;
      if (at.getAttribute("aria-expanded") === "true") continue;
      at.focus();
      await press("Enter");
    }
    assert.deepEqual(named("Add your classes"), ["setup-classes:bree", "setup-classes:bree"]);
    assert.deepEqual(named("Add a stat block"), ["setup-statBlock:bree", "setup-statBlock:bree"]);
    assert.deepEqual(named("Add a class resource"), ["setup-resources:bree", "setup-resources:bree"]);
  });

  test("a finished character's page has none", async () => {
    const b = await bree({ classes: FIGHTER, stats: block("Longsword") });
    assert.ok(b.group() === null);
    assert.ok(b.heading());
  });
});

describe("what each step opens", () => {
  test("Classes and Class resources open the sheets Uses opens, once each", async () => {
    const b = await bree();
    await openFrom(b, "classes");
    assert.deepEqual([b.sheet()!.characterId, b.sheet()!.sheet], ["bree", { kind: "classes" }]);
    assertFocus(b.button("classes"));
    await b.close();
    await openFrom(b, "resources");
    assert.deepEqual(b.sheet()!.sheet, { kind: "resource", mode: { kind: "add" } });
  });

  test("Stat block opens its editor, and Attacks the same editor on a new weapon", async () => {
    const b = await bree();
    await openFrom(b, "statBlock");
    assert.deepEqual(b.editors().map((e) => [e.characterId, e.start]), [["bree", undefined]]);
    await b.saved({ stats: block() });
    await b.close();
    await openFrom(b, "attacks");
    assert.deepEqual(b.editors().map((e) => [e.characterId, e.start]), [["bree", "weapon"]]);
  });

  test("an Enter held down opens one step and presses nothing after it, and one held since a Save opens nothing", async () => {
    const b = await bree();
    b.button("classes")!.focus();
    await press("Enter", { held: true });
    assert.ok(b.sheet());
    // Any button stands in for one in the sheet, which has focus by now.
    b.fold()!.focus();
    await press("Enter", { repeat: true, held: true });
    assert.equal(b.fold()!.getAttribute("aria-expanded"), "true", "still open");
    b.button("classes")!.focus();
    await b.saved({ classes: FIGHTER });
    await b.close();
    assertFocus(b.button("statBlock"), "the Save's own step is done");
    await press("Enter", { repeat: true, held: true });
    assert.deepEqual([b.sheet(), b.editors().length], [null, 0], "the key is still down");
    await letGo("Enter");
    await press("Enter", { repeat: true, held: true });
    assert.equal(b.editors().length, 0, "held since a control elsewhere had focus");
    await letGo("Enter");
    await press("Enter");
    assert.equal(b.editors().length, 1);
  });
});

describe("where focus goes as a step's editor closes", () => {
  test("Cancel gives it back to the step's own button", async () => {
    const b = await bree();
    await openFrom(b, "statBlock");
    await b.close();
    assertFocus(b.button("statBlock"));
  });

  test("a Save goes on to the next open step, then to the character's name once the group has left", async () => {
    const b = await bree();
    await openFrom(b, "classes");
    await b.saved({ classes: FIGHTER });
    await b.close();
    assertFocus(b.button("statBlock"));
    await press("Enter");
    await b.saved({ stats: block() });
    await b.close();
    assertFocus(b.button("attacks"));
    await press("Enter");
    await b.saved({ stats: block("Longsword") });
    await b.close();
    assert.ok(b.group() === null, "class resources alone never keep it");
    assertFocus(b.heading());
  });

  test("with nothing open after it, the first open step before it", async () => {
    const b = await bree();
    await openFrom(b, "resources");
    await b.saved({ resources: [RAGE] });
    await b.close();
    assertFocus(b.button("classes"));
  });

  test("a page drawn anew while the sheet was open holds the step's button in another element", async () => {
    const b = await bree();
    const was = b.button("statBlock")!;
    await openFrom(b, "statBlock");
    await b.drawnAnew();
    assert.equal(was.isConnected, false);
    await b.close();
    assertFocus(b.button("statBlock"));
  });

  test("with View as a player open over the DM's page, each finds the button in its own Room", async () => {
    const dm = await bree({}, DM);
    const seen = await bree({}, P1, true);
    for (const [b, room] of [[seen, "the preview"], [dm, "the DM's page"]] as const) {
      await openFrom(b, "statBlock");
      await b.drawnAnew();
      await b.close();
      assertFocus(b.button("statBlock"), room);
    }
  });

  test("folded meanwhile, the group's own row", async () => {
    const b = await bree();
    await openFrom(b, "classes");
    b.scope.get(panelFoldsSlot).tap("page.setup", false, false);
    await b.drawnAnew();
    await b.close();
    assertFocus(b.fold());
  });

  test("focus the browser left elsewhere on the page drawn anew, as it does where the panel became a sheet under the open one", async () => {
    const b = await bree();
    await openFrom(b, "classes");
    await b.drawnAnew();
    await b.saved({ classes: FIGHTER });
    b.fold()!.focus();
    await b.close();
    assertFocus(b.button("statBlock"));
  });
});

describe("the page's header", () => {
  test("the panel's title says the name, so the header holds it for a screen reader and for focus alone", async () => {
    const b = await bree();
    assert.equal(b.heading()!.textContent, "Bree");
    assert.equal(b.heading()!.style.clip, VISUALLY_HIDDEN.clip);
    assert.ok(b.heading()!.querySelector("button") === null);
  });

  test("a new name typed in Stats goes to the character and its token that goes by its name, and a disguise keeps its own", async () => {
    const b = await bree();
    b.scope.get(panelFoldsSlot).tap("page.stats", true, false);
    await settled();
    const field = b.page().querySelector('[aria-label="Character name"]') as PageInput;
    field.focus();
    field.setSelectionRange(0, field.value.length);
    await press("I");
    await press("Enter");
    assert.deepEqual(
      b.sent.map((op) => (op.t === "character.update" ? ["bree", op.patch] : op.t === "token.update" ? [op.tokenId, op.patch] : op.t)),
      [
        ["bree", { name: "I" }],
        ["tbree", { name: "I" }],
      ],
    );
  });
});
