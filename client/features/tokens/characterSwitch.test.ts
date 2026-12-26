import { page, PageInput, PageElement, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Character, ImageRef } from "#shared/model.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { DM, actor, character, room } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { trackNumberEntry } from "../../lib/numberEntry.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock } from "../../state/testing.ts";
import type { PanelHeader } from "../panels.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PanelHeaderHost } = await import("../panels.ts");
const { characterPageSlot, openCharacterPage } = await import("./characterPage.ts");
const { Device } = await import("../edits/testing.ts");
const { keptEditsSlot, unsavedOf } = await import("../edits/kept.ts");
const { panelFoldsSlot } = await import("./panelFolds.ts");
const { default: CharactersPanel } = await import("./CharactersPanel.tsx");

/** Entering a number selects it, as in the app. */
trackNumberEntry(page as never, globalThis.window as never);

const MODELED: ImageRef = { icon: "lorc/wolf-head", color: "#336699", model: { assetId: "model" } } as ImageRef;

/** Two characters alike in all but name, so whatever stayed of one's page would sit where the other's does. */
const alike = (id: string, name: string): Character =>
  character(id, {
    name,
    level: 3,
    classes: [{ id: "wizard", level: 3 }],
    defaultImage: MODELED,
    actor: actor({ hp: { cur: 10, max: 20, temp: 0 }, ac: 14, senses: "", notes: "", dmNotes: "", sheetUrl: "" }),
  });

/** Whose an op is. */
function aim(op: ClientOp): string {
  const o = op as { characterId?: string; target?: { characterId?: string } };
  return o.characterId ?? o.target?.characterId ?? `nobody's: ${op.t}`;
}

/** What a control says, without its unseen words: the reason one is off, and a second face it keeps room for. */
function words(el: PageElement): string {
  return el.childNodes.map((c) => (!(c instanceof PageElement) ? c.textContent : c.hasAttribute("hidden") || c.getAttribute("aria-hidden") === "true" ? "" : words(c))).join("");
}

/** Nothing on the page scrolls. */
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
globalThis.getComputedStyle = (() => ({ overflowY: "visible" })) as never;

let leave = async () => {};
afterEach(() => leave());

/** The Characters panel on Ana's page, every group open, over the real store and a stand-in for the server. */
async function anaPage() {
  const server = new LocalServer(room({ characters: { ana: alike("ana", "Ana"), bo: alike("bo", "Bo") }, tokens: {}, encounter: null }), DM, "s1");
  const store = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  const sent: ClientOp[] = [];
  let waiting: { n: number; op: ClientOp }[] = [];
  store.setOutbox({
    send: (m) => {
      if (m.t === "op") {
        sent.push(m.op as ClientOp);
        waiting.push({ n: m.n, op: m.op as ClientOp });
      }
      return true;
    },
  });
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  applyTestHistory(store, hello.resumeFrom - 1);

  const scope = new RoomScope();
  const slot = scope.get(characterPageSlot);
  const folds = scope.get(panelFoldsSlot);
  for (const group of ["statBlock", "page.uses", "page.notes", "page.image", "page.stats"] as const) folds.tap(group, true, false);
  const edits = scope.get(keptEditsSlot);
  edits.place = { prefix: "edits.", storage: new Device(), post() {} };
  let header: PanelHeader | null = null;
  const at = place();
  const root = createRoot(at.root as never);
  openCharacterPage(slot, "ana");
  root.render(
    createElement(RoomProvider, {
      store: store.store,
      actions: store as never,
      ui: { notify() {}, holdReload() {} } as never,
      children: createElement(RoomScopeProvider, {
        scope,
        children: createElement(PanelHeaderHost, { onHeader: (h: PanelHeader | null) => void (header = h) }, createElement(CharactersPanel, { selectedTokenId: null, close() {}, shown: true })),
      }),
    }),
  );
  await settled();
  leave = async () => {
    leave = async () => {};
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
  };
  // A dialog is drawn on the page itself, outside the panel's box.
  const named = (el: PageElement) => el.getAttribute("aria-label") ?? words(el);
  const button = (name: string) => page.querySelectorAll("button").find((el) => named(el) === name) ?? null;
  const press = async (el: PageElement | null, what: string) => {
    assert.ok(el, `${what} is on the page`);
    await pointer(el);
  };
  const fromList = (id: string) => press(at.root.querySelector(`[data-opener="character:${id}"]`), `${id}'s row`);
  return {
    sent,
    sentTo: (id: string) => sent.filter((op) => aim(op) === id),
    button,
    press: (name: string) => press(button(name), name),
    choose: (label: string) => press(at.root.querySelectorAll("label").find((el) => el.textContent === label)?.querySelector("input") ?? null, label),
    field: (label: string) => at.root.querySelectorAll(`[aria-label="${label}"]`).find((el) => el instanceof PageInput) as PageInput | undefined,
    /** The question under Delete, while it stands. */
    asks: () => at.root.querySelector("[data-away-row]")?.querySelector('[role="group"]')?.firstChild?.textContent ?? null,
    dialog: () => page.querySelector("dialog")?.getAttribute("aria-label") ?? null,
    shows: () => header?.title ?? null,
    /** What was written and is not in the room, by name. */
    unsaved: () => unsavedOf(edits.store.getState().edits).map((e) => [e.name, ...Object.values(e.parts).map((part) => part.mine)]),
    stored: (id: string) => store.store.getState().view!.characters[id],
    async deliver(): Promise<void> {
      const ops = waiting;
      waiting = [];
      for (const msg of server.batch(ops)) if (msg.t === "ev") store.applyEv(msg);
      await settled();
    },
    /** Bo's page over Ana's with nothing between them, as the room search, a chip's menu, a link and "Companion of" open one. */
    async outside(): Promise<void> {
      openCharacterPage(slot, "bo");
      await settled();
    },
    async list(): Promise<void> {
      header!.onBack();
      await settled();
      await fromList("bo");
    },
    /** Someone else deletes Ana, whose page gives way to the list. */
    async deleted(): Promise<void> {
      store.applyEv(server.external({ t: "character.delete", characterId: "ana" } as Op, DM)!);
      await settled();
      await fromList("bo");
    },
  };
}

type Page = Awaited<ReturnType<typeof anaPage>>;

const WAYS = { outside: "opened over it", list: "opened from the list", deleted: "opened once another device deleted Ana" } as const;
const ways = Object.entries(WAYS) as [keyof typeof WAYS, string][];

/** What a person can leave half done on Ana's page: how it gets there, the sign that it is, and the press that would have finished it. */
const HALF_DONE: { name: string; start(p: Page): Promise<void>; stands(p: Page): boolean; finish?: (p: Page) => Promise<void> }[] = [
  { name: "a Delete that asks", start: (p) => p.press("Delete…"), stands: (p) => p.asks() === "Delete Ana?", finish: (p) => p.press("Delete…") },
  { name: "a picture's Remove pressed once", start: (p) => p.press("Remove"), stands: (p) => p.button("Remove?") !== null, finish: (p) => p.press("Remove") },
  { name: "the shape picker", start: (p) => p.press("Take a shape…"), stands: (p) => p.dialog() === "Take a shape" },
  { name: "the image picker", start: (p) => p.press("Change image…"), stands: (p) => p.dialog() === "Choose an image" },
  { name: "the condition picker", start: (p) => p.press("Add a condition"), stands: (p) => p.button("Poisoned") !== null },
  { name: "a rest chosen", start: (p) => p.press("Long Rest…"), stands: (p) => p.button("Finish the Long Rest") !== null },
  {
    name: "an HP change typed",
    start: async (p) => {
      p.field("HP change")!.focus();
      await type("7");
    },
    stands: (p) => p.field("HP change")!.value === "7",
    finish: (p) => p.press("Apply"),
  },
];

for (const [way, how] of ways) {
  describe(`Bo's page ${how}`, () => {
    for (const half of HALF_DONE) {
      test(`takes over nothing of ${half.name}`, async () => {
        const p = await anaPage();
        await half.start(p);
        assert.ok(half.stands(p), "it stands on Ana's page");
        await p[way]();
        assert.equal(p.shows(), "Bo");
        assert.ok(!half.stands(p), "it is gone from Bo's");
        await half.finish?.(p);
        assert.deepEqual(p.sent, [], "and the press that would have finished it does nothing");
      });
    }

    for (const [label, typed, kept] of [
      ["Character name", "Anna", (c: Character) => c.name],
      ["Character level", "7", (c: Character) => String(c.level)],
      ["Armor Class", "18", (c: Character) => String(c.actor.ac)],
      ["Senses", "Darkvision", (c: Character) => c.actor.senses],
      ["Card notes", "Owes Bo", (c: Character) => c.actor.notes],
      ["Note for DMs only", "A spy", (c: Character) => c.actor.dmNotes],
      ["Sheet link", "https://example.com/ana", (c: Character) => c.actor.sheetUrl],
      ["Max HP", "30", (c: Character) => String(c.actor.hp!.max)],
    ] as const) {
      test(`leaves ${label}, half typed, to Ana`, async () => {
        const p = await anaPage();
        const before = kept(p.stored("bo")!);
        // Max HP's field stands under the pencil.
        if (label === "Max HP") await p.press("Edit Max HP and Temp HP");
        const field = p.field(label)!;
        field.focus();
        field.setSelectionRange(0, field.value.length);
        await type(typed);
        assert.deepEqual(p.sent, [], "nothing goes while it is typed");
        await p[way]();
        assert.equal(p.shows(), "Bo");
        // A name is sent for her and her tokens together, so with her gone there is nothing to send. Nor is a note of hers, which waits for its writer as unsaved writing.
        const note = label === "Card notes" || label === "Note for DMs only";
        const none = way === "deleted" && (note || label === "Character name");
        assert.equal(p.sentTo("ana").length, none ? 0 : 1, "Ana's is sent, once, and the server refuses it if she is gone");
        if (way !== "deleted") assert.equal(kept(p.stored("ana")!), typed);
        await leave();
        assert.equal(p.sentTo("ana").length, p.sent.length, "and nothing for anyone else, not even as Bo's page closes");
        assert.equal(kept(p.stored("bo")!), before);
        assert.deepEqual(p.unsaved(), note && none ? [[label === "Card notes" ? "Card notes of Ana" : "DM notes on Ana", typed]] : []);
      });
    }

    test("takes over no question about HP, and Ana's maximum goes alone", async () => {
      const p = await anaPage();
      await p.press("Edit Max HP and Temp HP");
      const max = p.field("Max HP")!;
      max.focus();
      await type("30");
      await press("Tab");
      assert.ok(p.button("Keep HP: 10 of 30"), "the question stands on Ana's page");
      await p[way]();
      assert.equal(p.button("Keep HP: 10 of 30"), null);
      assert.equal(p.field("Max HP"), undefined, "nor are Bo's fields open");
      // The question reads the character before it sends anything, so for one that is gone it sends nothing.
      assert.deepEqual(p.sent, way === "deleted" ? [] : [{ t: "actor.hp", target: { characterId: "ana" }, change: { kind: "set", max: 30 } }]);
    });
  });
}

test("a delete under way stays Ana's, and Bo's page stays once it is answered", async () => {
  const p = await anaPage();
  await p.press("Delete…");
  // The question's own button takes no tap for its first moment.
  await pointer(p.button("Delete")!, { at: performance.now() + PRESS_AGAIN_MS });
  assert.deepEqual(p.sent, [{ t: "character.delete", characterId: "ana" }]);
  await p.outside();
  assert.ok(p.button("Delete…"), "Bo's own Delete is ready, not under way");
  await p.deliver();
  assert.equal(p.stored("ana"), undefined);
  assert.equal(p.shows(), "Bo");
  assert.equal(p.sent.length, 1);
});

test("Companions of a character with none stays open while Add a companion is, and its Cancel comes back to it", async () => {
  const p = await anaPage();
  const line = () => page.querySelectorAll('button[data-kind="openLine"]').find((el) => el.textContent.startsWith("Companions"))!;
  assert.equal(line().getAttribute("aria-expanded"), "false", "one line at first");
  await pointer(line());
  await p.press("Add a companion");
  assert.equal(p.shows(), "Add a companion for Ana");
  await p.press("Cancel");
  assert.equal(p.shows(), "Ana");
  assert.equal(line().getAttribute("aria-expanded"), "true");
  assert.ok(p.button("Add a companion"), "the button is there to take the focus back");
});
