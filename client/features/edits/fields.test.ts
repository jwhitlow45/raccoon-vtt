import { page, PageEvent, PageInput, pointer, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ClassLevel } from "#shared/model.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { companionBlock, P1 } from "#shared/testutil.ts";
import { endKept, saveEdit, TOO_LONG_TOGETHER, type KeptEdit } from "./kept.ts";
import { madeParts, type MakeOp } from "./parts.ts";
import { pageSeen } from "./readers.ts";
import { Device, NOTES, PAGE, Server, START, Window } from "./testing.ts";

/** The fields and sheets that save through the edits this device keeps, on a page over a room other people change (testing.ts). */

const { createElement } = await import("react");
const { useStore } = await import("zustand");
const { useRoomView } = await import("../../state/view.ts");
const { button, clear, draw, words, write } = await import("./drawing.testing.ts");
const { ClassesSheet } = await import("../slots/ClassesSheet.tsx");
const { ResourceSheet } = await import("../resources/ResourceSheet.tsx");
const { ASKS, KEEPS, NoteField } = await import("./NoteField.tsx");
const { default: TrapPane } = await import("../traps/TrapPane.tsx");
const { LastWords, UnsavedHost } = await import("./Unsaved.tsx");
const { Versions } = await import("./Versions.tsx");

afterEach(clear);
const bree = (w: Window) => w.server.state.characters.bree!;

describe("a note as a field", () => {
  const Notes = () => createElement(NoteField, { of: { name: "Card notes of Bree", target: NOTES, part: "actor.notes" }, label: "Card notes", value: useRoomView((s) => s.view!.characters.bree!.actor.notes ?? ""), maxLength: 4000 });
  const field = () => page.querySelector("textarea") as PageInput;

  test("saves what was typed as the person leaves it, with what it was made from", async () => {
    const w = new Window(new Server());
    await draw(w, Notes);
    await write(field(), `${START}!`);
    assert.equal(w.sent.length, 0);
    field().blur();
    await settled();
    assert.equal((w.sent[0] as { expect?: object }).expect !== undefined, true);
    w.answerAll();
    assert.equal(w.server.notes(), `${START}!`);
  });

  test("keeps what is typed as someone else saves another paragraph, says so, and saves both", async () => {
    const w = new Window(new Server());
    await draw(w, Notes);
    await write(field(), `${START}!`);
    assert.deepEqual(words(), []);
    w.server.write("ONE\ntwo\nthree");
    w.hear();
    await settled();
    assert.equal(field().value, `${START}!`);
    assert.deepEqual(words(), [KEEPS]);
    field().blur();
    await settled();
    w.answerAll();
    await settled();
    assert.equal(w.server.notes(), "ONE\ntwo\nthree!");
    assert.equal(field().value, "ONE\ntwo\nthree!");
    assert.deepEqual(words(), []);
  });

  test("shows both versions under it where the two changed one paragraph, and saves the choice", async () => {
    const w = new Window(new Server());
    await draw(w, Notes);
    await write(field(), `${START}!`);
    w.server.write("one\ntwo\nTHREE");
    w.hear();
    await settled();
    assert.deepEqual(words(), [ASKS]);
    field().blur();
    await settled();
    assert.equal(w.sent.length, 0);
    assert.equal(field().value, "one\ntwo\nTHREE");
    assert.deepEqual(page.querySelectorAll("figure").map((f) => f.textContent), ["In the roomonetwoTHREE", "Yoursonetwothree!"]);
    assert.deepEqual(page.querySelectorAll("[data-changed]").map((f) => f.textContent), ["THREE", "three!"]);
    await pointer(button("Keep both")!);
    w.answerAll();
    await settled();
    assert.equal(w.server.notes(), "one\ntwo\nTHREE\nthree!");
    assert.equal(page.querySelectorAll("figure").length, 0);
  });

  test("taken off the page with words typed saves them, and the refusal later leaves them on the device", async () => {
    const w = new Window(new Server());
    const go = await draw(w, Notes);
    await write(field(), `${START}!`);
    await go();
    assert.equal(w.sent.length, 1);
    w.server.write("one\ntwo\nTHREE");
    w.answerAll();
    assert.equal(w.unsaved().length, 1);
    await draw(w, Notes);
    assert.equal(page.querySelectorAll("figure").length, 2);
    // Discard asks first.
    await pointer(button("Discard yours")!);
    assert.equal(w.unsaved().length, 1);
    await pointer(button("Discard yours")!, { at: performance.now() + 2_000 });
    assert.equal(w.unsaved().length, 0);
    assert.equal(w.server.notes(), "one\ntwo\nTHREE");
  });

  test("Escape lets the typed words go and saves nothing", async () => {
    const w = new Window(new Server());
    await draw(w, Notes);
    field().focus();
    await type("!");
    await press("Escape");
    assert.equal(field().value, START);
    assert.equal(w.sent.length, 0);
  });
});

describe("the versions under a note, and the word that it is not saved", () => {
  const Notes = () => createElement(NoteField, { of: { name: "Card notes of Bree", target: NOTES, part: "actor.notes" }, label: "Card notes", value: useRoomView((s) => s.view!.characters.bree!.actor.notes ?? ""), maxLength: 4000 });
  const field = () => page.querySelector("textarea") as PageInput;
  const NOT_SAVED = "Not saved: Card notes of Bree. Your version is still here.";
  /** How much of what is watched stands on the screen, as the browser says it. */
  let scrolled: (ratio: number) => void = () => {};
  beforeEach(() => {
    Object.assign(globalThis, { IntersectionObserver: class { constructor(say: (e: { intersectionRatio: number }[]) => void) { scrolled = (intersectionRatio) => say([{ intersectionRatio }]); } observe() {} disconnect() {} } });
  });
  afterEach(() => void Reflect.deleteProperty(globalThis, "IntersectionObserver"));
  async function refused(): Promise<{ w: Window; go: () => Promise<void> }> {
    const w = new Window(new Server());
    const go = await draw(w, Notes);
    await write(field(), `${START}!`);
    w.server.write("one\ntwo\nTHREE");
    w.hear();
    field().blur();
    await settled();
    assert.equal(page.querySelectorAll("figure").length, 2);
    assert.deepEqual([w.says(), words()], [[], [NOT_SAVED]]);
    return { w, go };
  }

  test("nothing stands over the versions while they are on the screen", async () => {
    const { w, go } = await refused();
    scrolled(1);
    assert.deepEqual(w.says(), []);
    scrolled(0);
    await go();
    assert.deepEqual(w.says(), []);
  });

  test("out of sight they are told of once, until they are scrolled to", async () => {
    const { w } = await refused();
    scrolled(0.2);
    assert.deepEqual(w.says(), [NOT_SAVED]);
    scrolled(0.6);
    assert.deepEqual(w.says(), []);
    scrolled(0);
    assert.deepEqual(w.says(), []);
  });

  test("a panel closed before the browser said where they stand is told of", async () => {
    const { w, go } = await refused();
    await go();
    assert.deepEqual(w.says(), [NOT_SAVED]);
  });
});

describe("a trap's DM note", () => {
  // The pane measures its height as it stands on the page, which a page without a layout has none of.
  Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } });
  const frame = { hidden: false, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 1280, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 }, onClose: () => {} };
  const Pane = () => createElement(TrapPane, { ...frame, trap: useRoomView((s) => s.view!.traps!.pit!) });
  const field = () => page.querySelector("textarea") as PageInput;
  const note = (w: Window) => w.server.state.traps!.pit!.rig!.note;
  const change = (w: Window, text: string) => w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { note: text } } });
  async function opened(): Promise<Window> {
    const w = new Window(new Server());
    await draw(w, Pane);
    await pointer(button("DM note")!);
    return w;
  }

  test("is saved with what the other DM wrote in another line meanwhile", async () => {
    const w = await opened();
    await write(field(), `${START}!`);
    change(w, "ONE\ntwo\nthree");
    field().blur();
    await settled();
    w.answerAll();
    await settled();
    w.answerAll();
    assert.equal(note(w), "ONE\ntwo\nthree!");
  });

  test("is asked about where both wrote in one line, under the field", async () => {
    const w = await opened();
    await write(field(), `${START}!`);
    change(w, "one\ntwo\nTHREE");
    w.hear();
    await settled();
    field().blur();
    await settled();
    assert.equal(w.sent.length, 0);
    assert.equal(page.querySelectorAll("figure").length, 2);
    assert.equal(w.unsaved()[0]!.name, "DM note of Hidden Pit");
  });

  test("is stored without what a trap cannot hold, such as a pasted tab, and emptied is none", async () => {
    const w = await opened();
    await write(field(), "Roll\t2d6 ");
    field().blur();
    await settled();
    w.answerAll();
    await settled();
    assert.equal(note(w), "Roll2d6");
    await write(field(), " ");
    field().blur();
    await settled();
    w.answerAll();
    assert.equal(note(w), undefined);
  });
});

describe("a trap's message", () => {
  const TYPED = "The floor gives way!";
  const frame = { hidden: false, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 1280, height: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 }, onClose: () => {} };
  /** As the map shows it: the pane goes with its trap (TrapPaneHost.tsx). */
  const Pane = () => {
    const trap = useRoomView((s) => s.view!.traps.pit);
    return createElement("div", {}, trap ? createElement(TrapPane, { ...frame, trap }) : null, createElement(UnsavedHost));
  };
  const field = () => page.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === "What players read") as PageInput;
  const message = (w: Window) => w.server.state.traps.pit?.rig!.message;
  async function opened(): Promise<Window> {
    const w = new Window(new Server());
    await draw(w, Pane);
    await pointer(button("Message")!);
    return w;
  }
  const typed = (w: Window) => w.unsaved().map((e) => [e.name, e.parts]);

  test("typed as the other DM deletes the trap is kept as unsaved writing, and saved once an Undo brings the trap back", async () => {
    const w = await opened();
    await write(field(), TYPED);
    const pit = structuredClone(w.server.state.traps.pit!);
    w.server.change({ t: "trap.delete", trapId: "pit" });
    w.hear();
    await settled();
    assert.equal(field(), undefined);
    assert.deepEqual(typed(w), [["Message of Hidden Pit", { "rig.message": { base: "", mine: TYPED } }]]);
    assert.deepEqual(w.says(), ["Not saved: Message of Hidden Pit. Your version is still here."]);
    assert.equal(w.sent.length, 0);
    w.server.state = { ...w.server.state, traps: { ...w.server.state.traps, pit } };
    w.hear();
    w.kept.store.setState({ open: true });
    await settled();
    await pointer(button("Save yours")!, { at: performance.now() + 2_000 });
    w.answerAll();
    assert.equal(message(w), TYPED);
    assert.deepEqual(typed(w), []);
  });

  test("is saved as its field is left, and over what the other DM wrote there meanwhile, which never takes the field", async () => {
    const w = await opened();
    await write(field(), TYPED);
    w.server.change({ t: "trap.update", trapId: "pit", patch: { rig: { message: "Click." } } });
    w.hear();
    await settled();
    assert.equal(field().value, TYPED);
    field().blur();
    await settled();
    w.answerAll();
    assert.equal(message(w), TYPED);
    await write(field(), " ");
    field().blur();
    await settled();
    w.answerAll();
    assert.equal(message(w), undefined);
  });

  test("still being typed goes to the trap as its fold shuts or the pane closes, and ahead of its own DM's Delete", async () => {
    const shut = await opened();
    await write(field(), TYPED);
    button("Message")!.dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: performance.now() + 2_000 }));
    await settled();
    shut.answerAll();
    assert.equal(message(shut), TYPED);
    await clear();
    const gone = await opened();
    await write(field(), TYPED);
    const touch = async (name: string, at: number) => {
      button(name)!.dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: performance.now() + at }));
      await settled();
    };
    await touch("Delete", 2_000);
    field().focus();
    await type("!");
    const ask = page.querySelectorAll("button").find((b) => b.textContent.includes("Delete"))!;
    ask.dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: performance.now() + 6_000 }));
    await settled();
    ask.dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", timeStamp: performance.now() + 9_000 }));
    await settled();
    assert.equal(gone.sent.at(-1)!.t, "trap.delete");
    assert.deepEqual(typed(gone), []);
  });
});

describe("Unsaved writing", () => {
  const Rows = () => createElement(Versions, { edit: useRoomView((s) => (s as unknown as { shown: KeptEdit }).shown) });
  /** A player's window whose save of the card's notes was refused as the card went to someone else. */
  async function lost(): Promise<Window> {
    const w = new Window(new Server(), new Device(), P1);
    w.save(`${START}!`);
    w.server.change({ t: "character.update", characterId: "bree", patch: { ownerIds: ["p2"] } });
    w.answerAll();
    w.room.setState({ shown: w.unsaved()[0] } as never);
    return w;
  }

  test("of a thing its writer may no longer change is there to copy or discard, and no way saves it", async () => {
    const copied: string[] = [];
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text: string) => void copied.push(text) } } });
    const w = await lost();
    await draw(w, Rows);
    assert.ok(button("Discard yours"));
    assert.equal(page.querySelectorAll("button").length, 2);
    assert.match(page.querySelector("p")!.textContent, /no longer change this/);
    await pointer(button("Copy yours")!);
    await settled();
    assert.deepEqual(copied, [`${START}!`]);
    assert.equal(w.sent.length, 1);
  });

  test("stands on the page that says the device is out of the room, once the device keeps it no longer", async () => {
    const w = await lost();
    w.open();
    endKept(w.kept, w);
    await draw(w, LastWords);
    assert.equal(w.device.items.size, 0);
    assert.deepEqual(page.querySelectorAll("figure").map((f) => f.textContent), ["Yoursonetwothree!"]);
    assert.ok(button("Copy yours"));
  });
});

describe("Unsaved writing, for each new thing the room refused,", () => {
  const { rev: _rev, ...block } = companionBlock("fox", "bree", { name: "New" });
  const NEW = {
    monsters: { t: "monster.create", monster: { ...emptyStatBlock(), id: "fox", name: "New" } },
    companionBlocks: { t: "companionBlock.create", block },
    journal: { t: "journal.create", page: { id: "fox", title: "New", access: "dm", blocks: [{ id: "block3block3", text: "A fox." }] } },
    savedEncounters: { t: "savedEncounter.create", encounter: { id: "fox", name: "New", monsters: [{ srdId: "wolf", count: 2 }] } },
    playlists: { t: "playlist.create", id: "fox", name: "New", sounds: ["harbor"], repeat: "all", fade: 5 },
  } as Record<string, MakeOp>;

  for (const [kind, make] of Object.entries(NEW)) {
    test(`such as one of the ${kind}, has the button that makes it once there is room`, async () => {
      const w = new Window(new Server());
      const made = () => (w.server.state as unknown as Record<string, Record<string, { name?: string; title?: string }>>)[kind]!.fox;
      w.server.refuses = "this room is full";
      saveEdit(w.kept, w, { name: "New", ...madeParts(make), make });
      w.answerAll();
      w.server.refuses = null;
      const [edit] = w.unsaved();
      await draw(w, () => createElement(Versions, { edit: edit! }));
      assert.equal(page.querySelector("p")!.textContent, "Not saved. This room is full.");
      await pointer(button("Save yours")!, { at: performance.now() + 2_000 });
      w.answerAll();
      assert.deepEqual([made()?.name ?? made()?.title, w.unsaved(), w.device.items.size], ["New", [], 0]);
    });
  }
});

test("what this page alone holds is there to copy while it is on its way, and closing the page asks first", async () => {
  const w = new Window(new Server());
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: w.device });
  await draw(w, UnsavedHost);
  const state = async () => {
    w.kept.store.setState({ open: true });
    await settled();
    const closing = new PageEvent("beforeunload");
    page.dispatchEvent(closing);
    return { asks: closing.defaultPrevented, texts: page.querySelectorAll("figure").map((f) => f.textContent) };
  };
  w.save(`${START}!`);
  assert.deepEqual(await state(), { asks: false, texts: [] });
  w.device.full = true;
  w.save(`${START}!?`);
  assert.deepEqual(await state(), { asks: true, texts: ["Yoursonetwothree!?"] });
  assert.ok(page.querySelectorAll("p").some((p) => p.textContent === "The room has not answered yet. This device could not store it. It is only on this page."));
  assert.deepEqual([button("Copy yours") !== undefined, button("Discard yours"), w.says()], [true, undefined, []]);
  w.answerAll();
  assert.deepEqual(await state(), { asks: false, texts: [] });
  assert.equal(w.server.notes(), `${START}!?`);
});

const rage = { id: "rage", name: "Rage", max: 3, reset: "long" as const };
const ki = { id: "ki", name: "Focus Points", max: 5, reset: "short" as const };

/** Bree with these classes and resources, and the sheet named open on them. */
async function sheet(which: "classes" | "edit", classes: ClassLevel[] = [{ id: "wizard", level: 3 }]) {
  const server = new Server();
  server.change({ t: "character.update", characterId: "bree", patch: { classes, level: classes.reduce((n, c) => n + c.level, 0), resources: [rage, ki] } });
  const w = new Window(server, new Device());
  let closed = 0;
  const Sheet = () => {
    const character = useRoomView((s) => s.view!.characters.bree!) as never;
    const common = { character, opener: { current: null }, onClose: () => void (closed += 1) };
    return which === "classes" ? createElement(ClassesSheet, common) : createElement(ResourceSheet, { ...common, mode: { kind: "edit", id: "rage" } });
  };
  const go = await draw(w, Sheet);
  return {
    w,
    server,
    go,
    closed: () => closed,
    field: (label: string) => page.querySelector(`input[aria-label="${label}"]`) as PageInput,
    async change(patch: object) {
      server.change({ t: "character.update", characterId: "bree", patch });
      w.hear();
      await settled();
    },
    async save() {
      page.querySelector("form")!.dispatchEvent(new PageEvent("submit"));
      await settled();
    },
  };
}
/** Longer than the half second a person needs to read the news. */
const readIt = () => new Promise((done) => setTimeout(done, 600));

describe("the Classes sheet over a character someone else changes", () => {
  test("saves again by itself where only a spell slot was spent meanwhile", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.save();
    s.server.change({ t: "actor.use", target: { characterId: "bree" }, use: { kind: "slot", level: 1 } } as never);
    s.w.answerAll();
    assert.deepEqual(bree(s.w).classes, [{ id: "wizard", level: 4 }]);
    assert.equal(bree(s.w).level, 4);
    assert.equal(s.closed(), 1);
    assert.deepEqual(s.w.says(), []);
  });

  test("keeps a class someone added and adds its own change", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.change({ classes: [{ id: "wizard", level: 3 }, { id: "cleric", level: 1 }], level: 4 });
    assert.ok(words().includes("These classes have changed. Saving keeps those changes and adds yours."));
    await s.save();
    s.w.answerAll();
    assert.deepEqual(bree(s.w).classes, [{ id: "wizard", level: 4 }, { id: "cleric", level: 1 }]);
    assert.equal(bree(s.w).level, 5);
    assert.deepEqual(s.w.says(), ["Classes of Bree had changed meanwhile. Both changes are saved."]);
  });

  test("replaces a change to the same class only once the news of it could be read", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.change({ classes: [{ id: "wizard", level: 2 }], level: 2 });
    const news = "These classes have changed: Wizard 2. Saving replaces that with yours.";
    assert.ok(words().includes(news));
    await s.save();
    assert.equal(s.w.sent.length, 0);
    assert.equal(s.closed(), 0);
    assert.ok(words().includes(news));
    await readIt();
    await s.save();
    s.w.answerAll();
    assert.deepEqual(bree(s.w).classes, [{ id: "wizard", level: 4 }]);
    assert.equal(s.closed(), 1);
  });

  test("replaces a higher level someone set by the question's own button", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.change({ classes: [{ id: "wizard", level: 7 }], level: 7 });
    await s.save();
    const lower = page.querySelectorAll("button").find((b) => b.textContent === "Lower to level 4 and save")!;
    assert.equal(s.w.sent.length, 0);
    await readIt();
    await pointer(lower, { at: performance.now() });
    s.w.answerAll();
    assert.deepEqual([bree(s.w).classes, bree(s.w).level], [[{ id: "wizard", level: 4 }], 4]);
    assert.deepEqual([s.closed(), s.w.says()], [1, []]);
  });

  test("refused for a change on its way stays open with what was set", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.save();
    s.server.change({ t: "character.update", characterId: "bree", patch: { classes: [{ id: "wizard", level: 7 }], level: 7 } });
    s.w.answerAll();
    await settled();
    assert.deepEqual(bree(s.w).classes, [{ id: "wizard", level: 7 }]);
    assert.equal(s.closed(), 0);
    assert.equal(s.field("Wizard level").value, "4");
    assert.ok(words().includes("These classes have changed: Wizard 7. Saving replaces that with yours."));
    assert.deepEqual([s.w.unsaved().length, s.w.says()], [1, []], "the device keeps it while the sheet asks");
  });

  test("closed before the refusal keeps what was set on the device", async () => {
    const s = await sheet("classes");
    s.field("Wizard level").focus();
    await type("4");
    await s.save();
    await s.go();
    s.server.change({ t: "character.update", characterId: "bree", patch: { classes: [{ id: "wizard", level: 7 }], level: 7 } });
    s.w.answerAll();
    assert.deepEqual(s.w.says(), ["Not saved: Classes of Bree. Your version is still here."]);
    assert.equal(s.w.unsaved().length, 1);
  });

  test("follows the room while nobody changed a row", async () => {
    const s = await sheet("classes");
    await s.change({ classes: [{ id: "wizard", level: 7 }], level: 7 });
    assert.equal(s.field("Wizard level").value, "7");
    assert.equal(words().some((t) => t.includes("have changed")), false);
  });

  test("saves a level that differs from classes nobody changed", async () => {
    const s = await sheet("classes");
    await s.change({ level: 2 });
    await s.save();
    s.w.answerAll();
    assert.equal(bree(s.w).level, 3);
    assert.equal(s.closed(), 1);
  });
});

describe("the two versions", () => {
  const at = { id: "block1block1", text: START };
  const secret = { id: "block2block2", text: "Behind the altar.", secret: true as const };
  const shares = (w: Window, patch: object) => (w.server.change({ t: "journal.update", pageId: "crypt", patch } as never), w.hear());
  const TEXTS: KeptEdit["parts"] = { title: { base: "The crypt", mine: "Dana is the traitor" }, blocks: { base: [at, secret], mine: [{ ...at, text: `${"m".repeat(60)}\ntwo\nthree` }, secret] } };
  /** What a DM wrote on a page that is for DMs alone, and the two versions as they are drawn once `theirs` is in the room. */
  async function versions(theirs: object, parts = TEXTS) {
    const w = new Window(new Server());
    const seen = pageSeen(w.server.state.journal.crypt!);
    shares(w, theirs);
    saveEdit(w.kept, w, { name: "Journal page The crypt", target: PAGE, seen, parts });
    await draw(w, () => {
      const edit = useStore(w.kept.store, (s) => s.edits[0]);
      return edit ? createElement(Versions, { edit }) : null;
    });
    return w;
  }
  const said = () => page.querySelector("p")!.textContent;

  test("say what the one button left would show to players, also where the writer's own is too long", async () => {
    const w = await versions({ access: "all", blocks: [{ ...at, text: `theirs\ntwo\nthree\n${"x".repeat(3970)}` }, secret] });
    assert.deepEqual([button("Use yours"), button("Keep both")], [undefined, undefined]);
    assert.equal(said(), `${TOO_LONG_TOGETHER} Everyone can read this page now. Saving with Use the room's shows them what you wrote.`);
    await pointer(button("Use the room's")!, { at: performance.now() + 600 });
    w.answerAll();
    assert.equal(w.server.state.journal.crypt!.title, "Dana is the traitor");
  });

  test("take no press for half a second after the page they would share has changed, though the words are the same", async () => {
    const w = await versions({ title: "Dana" }, { access: { base: "dm", mine: "all" } });
    const words = "This page has changed. Saving shows it to everyone as it is now.";
    assert.equal(said(), words);
    await readIt();
    shares(w, { title: "Dana is the traitor" });
    await settled();
    assert.equal(said(), words);
    await pointer(button("Save yours")!, { at: performance.now() });
    assert.deepEqual([w.sent.length, w.unsaved().length], [0, 1]);
    await pointer(button("Save yours")!, { at: performance.now() + 600 });
    w.answerAll();
    assert.equal(w.server.state.journal.crypt!.access, "all");
  });

  test("ask anew before they are discarded, once other words of the same person stand there", async () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    a.drop();
    a.save("one\ntwo\nfirst");
    a.frozen = true;
    b.shows();
    b.waited();
    await draw(b, () => {
      const edit = useStore(b.kept.store, (s) => s.edits[0]);
      return edit ? createElement(Versions, { edit }) : null;
    });
    await pointer(button("Discard yours")!);
    a.save("one\ntwo\nfirst and more");
    b.look();
    await settled();
    await pointer(button("Discard yours")!, { at: performance.now() + 2_000 });
    assert.equal(b.unsaved().length, 1, "the question was about the first words");
    await pointer(button("Discard yours")!, { at: performance.now() + 4_000 });
    assert.deepEqual([b.unsaved().length, device.edits().length], [0, 0]);
  });
});

describe("a sheet whose save the room refused", () => {
  for (const which of ["classes", "edit"] as const) {
    test(`${which}: Cancel and then Discard let go of what the device kept`, async () => {
      const s = await sheet(which);
      if (which === "edit") await write(s.field("Name"), "Fury");
      else {
        s.field("Wizard level").focus();
        await type("4");
      }
      await s.save();
      s.server.refuses = "this room is full";
      s.w.answerAll();
      await settled();
      assert.deepEqual([s.w.unsaved().length, s.closed()], [1, 0]);
      await pointer(button("Cancel")!, { at: performance.now() });
      await pointer(button("Discard")!, { at: performance.now() + 600 });
      assert.equal(s.closed(), 1);
      await s.go();
      assert.deepEqual([s.w.unsaved(), s.w.says(), s.w.device.edits()], [[], [], []]);
    });
  }
});

describe("a class resource edited over a list someone else changes", () => {
  test("keeps what they did to another resource", async () => {
    const s = await sheet("edit");
    await write(s.field("Name"), "Fury");
    await s.change({ resources: [rage, { ...ki, max: 6 }] });
    await s.save();
    s.w.answerAll();
    assert.deepEqual(bree(s.w).resources!.map((r) => [r.name, r.max]), [["Fury", 3], ["Focus Points", 6]]);
  });

  test("says what they made of the same one before it replaces it", async () => {
    const s = await sheet("edit");
    await write(s.field("Name"), "Fury");
    await s.change({ resources: [{ ...rage, max: 4 }, ki] });
    assert.ok(words().includes("This resource has changed: Rage, 4, back on a Long Rest. Saving replaces that with yours."));
    await s.save();
    assert.equal(s.w.sent.length, 0);
    await readIt();
    await s.save();
    s.w.answerAll();
    assert.deepEqual(bree(s.w).resources!.map((r) => [r.name, r.max]), [["Fury", 3], ["Focus Points", 5]]);
  });

  test("follows the room while nobody changed a field", async () => {
    const s = await sheet("edit");
    await s.change({ resources: [{ ...rage, name: "Wrath" }, ki] });
    assert.equal(s.field("Name").value, "Wrath");
  });
});
