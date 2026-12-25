import { assertFocus, page, PageEvent, place, pointer, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, Member } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { member, room } from "#shared/testutil.ts";
import type { DispatchOptions } from "../../state/store.ts";
import type { ReloadHeld, Toast, ToastAction } from "../../state/types.ts";

/*
 * Reply on a whisper's toast, on a page: the toast, the field it brings up,
 * and the presses that would send the wrong words to the wrong people.
 */

// The page has no layout, so nothing on it scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { holdsPlace } = await import("../../state/types.ts");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");
const { ChatHold } = await import("./chatHold.ts");
const { chatComposerSlot } = await import("./composer.ts");
const { useLogUnread } = await import("./useLogUnread.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");

const person = (id: string, name: string, kind: Member["kind"]): Member => ({ ...member(id, kind), name });
const MEMBERS = { morgan: person("morgan", "Morgan", "dm"), jake: person("jake", "Jake", "dm"), pat: person("pat", "Pat", "player"), alex: person("alex", "Alex", "player"), alex2: person("alex2", "Alex", "player") };

let leave = async () => {};
afterEach(() => leave());

/** Pat's room with Chat closed: what comes in, the toasts it brought, and Chat once something opens it. */
async function pats(options: { preview?: boolean } = {}) {
  const scope = new RoomScope();
  const sent: ClientOp[] = [];
  const answers: NonNullable<DispatchOptions["onAnswer"]>[] = [];
  const toasts: { text: string; action: ToastAction | undefined; line?: string }[] = [];
  let held: ReloadHeld | null = null;
  const base = room();
  const view = { ...base, members: MEMBERS as Record<string, Member>, log: [] as LogEntry[] };
  const store = createStore(() => ({ view, confirmed: view, you: { memberId: "pat", role: "player" }, sceneId: "s1", roomId: "r1", connection: "open", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  let setOpen: (on: boolean) => void = () => {};
  let setShown: (on: boolean) => void = () => {};
  let unread = 0;
  const ui = {
    notify: (text: string, _tone: unknown, _die: unknown, action?: ToastAction, logged?: boolean | string) => void toasts.push({ text, action, ...(typeof logged === "string" ? { line: logged } : {}) }),
    rewordToast: (line: string, text: string) => toasts.filter((t) => t.line === line).forEach((t) => (t.text = text)),
    openPanel: (id: string) => (assert.equal(id, "log"), setOpen(true)),
    holdReload: (_key: symbol, what: ReloadHeld | null) => (held = what),
  };
  const at = place();
  const Room = () => {
    const [open, set] = useState(false);
    const [shown, show] = useState(true);
    setOpen = set;
    setShown = show;
    unread = useLogUnread(open);
    return createElement("section", { "data-focus-home": "", tabIndex: -1 }, createElement(ChatHold), open ? createElement(LogPanel, { selectedTokenId: null, close() {}, shown }) : null);
  };
  const reactRoot = createRoot(at.root as never);
  const drawn = createElement(RoomProvider, {
    store: store as never,
    actions: { dispatch: (op: ClientOp, opts: DispatchOptions) => (answers.push(opts.onAnswer!), sent.push(op)), newId: () => "id" } as never,
    ui: ui as never,
    assets: { url: () => "" } as never,
    children: createElement(RoomScopeProvider, { scope, children: createElement(Room) }),
  });
  reactRoot.render(options.preview ? createElement(PreviewContext.Provider, { value: { memberId: "pat" } as never, children: drawn }) : drawn);
  await settled();
  leave = async () => {
    reactRoot.unmount();
    await settled();
    scope.dispose();
    at.remove();
    leave = async () => {};
  };
  let seq = 0;
  const update = async (patch: object) => {
    store.setState(patch as never);
    await settled();
  };
  /** A line the room wrote, under the next id, ahead of what is still on its way from here. */
  const arrives = async (line: Omit<LogEntry, "id" | "at">) => {
    const now = store.getState().confirmed;
    const id = `${++seq}:0`;
    const waiting = store.getState().view.log.filter((e) => !now.log.includes(e)).map((e, i) => ({ ...e, id: `${seq + 1 + i}:0` }));
    const confirmed = { ...now, log: [...now.log, { ...line, id, at: "" }] };
    await update({ confirmed, view: { ...confirmed, log: [...confirmed.log, ...waiting] } });
  };
  return {
    sent,
    toasts,
    held: () => held,
    async whisper(from: string, text: string) {
      await arrives({ kind: "whisper", from, to: ["pat"], text });
      return toasts.at(-1)!;
    },
    line: arrives,
    /** Pat's own message on its way, which borrows the next id until the server gives it one. */
    async writes(text: string) {
      const { view } = store.getState();
      await update({ view: { ...view, log: [...view.log, { id: `${seq + 1}:0`, at: "", kind: "chat", from: "pat", text }] } });
    },
    unread: () => unread,
    now: () => store.getState(),
    update,
    members: (members: Record<string, Member>) => update({ confirmed: { ...store.getState().confirmed, members }, view: { ...store.getState().view, members } }),
    as: (memberId: string) => update({ you: { memberId, role: "player" } }),
    open: async (on: boolean) => (setOpen(on), settled()),
    /** Hidden, the panel stays drawn, as in a phone's closed sheet. */
    show: async (on: boolean) => (setShown(on), settled()),
    run: async (action: ToastAction | undefined) => (action!.run(), settled()),
    layers: () => scope.get(chatComposerSlot).getState().composer.over.map((l) => (l.kind === "reply" ? l.memberId : l.text)),
    /** What Enter in the field and a press of Send both do. */
    send: async () => (at.root.querySelector("form")!.dispatchEvent(new PageEvent("submit")), settled()),
    /** The answer to the oldest send without one: whoever it was for has left. */
    gone: async () => (answers.shift()!("refused", { code: "gone", message: "", text: "Not saved." }), settled()),
    text: () => at.root.textContent,
    alert: () => at.root.querySelector('[role="alert"]')?.textContent ?? null,
    field: () => at.root.querySelector("input[maxlength]")! as PageElement & { value: string },
    button: (name: string) => (at.root.querySelectorAll("button") as PageElement[]).find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) ?? null,
    /** Both presses of a Discard: it asks, and answers once the question can have been read. */
    discard: async (name: string) => {
      const press = async (time?: number) => pointer((at.root.querySelectorAll("button") as PageElement[]).find((b) => b.getAttribute("aria-label")?.startsWith(name))!, { at: time });
      await press();
      await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS));
      await press(performance.now());
    },
    names: () => (at.root.querySelectorAll("button") as PageElement[]).map((b) => b.getAttribute("aria-label") ?? b.textContent),
    home: () => at.root.querySelector("[data-focus-home]"),
    picker: () => at.root.querySelector('select[aria-label="Send to"]'),
  };
}

const nameOf = (field: PageElement) => field.getAttribute("aria-label");

describe("a whisper's toast", () => {
  const says = (text: string, over: object = {}) => ({ kind: "whisper" as const, from: "morgan", to: ["pat"], text, ...over });

  test("follows an edit of its whisper, with Chat open too, and no other line that names it", async () => {
    const p = await pats();
    const words = () => p.toasts.map((t) => t.text);
    await p.line(says("Meet me at nine"));
    await p.line(says("Meet me at nine"));
    await p.line(says("Meet me at ten", { revises: "1:0" }));
    assert.deepEqual(words(), ["Morgan whispers: Meet me at ten", "Morgan whispers: Meet me at nine"]);
    await p.open(true);
    await p.line(says("Meet me at eleven", { revises: "2:0" }));
    await p.line(says("Ha", { revises: "1:0", from: "lee" }));
    await p.line(says("Meet all", { revises: "1:0", kind: "chat", to: undefined }));
    assert.deepEqual(words(), ["Morgan whispers: Meet me at ten", "Morgan whispers: Meet me at eleven"]);
  });

  test("that comes in with its edit, as after a while offline, has the newest words at once", async () => {
    const p = await pats();
    const { confirmed } = p.now();
    const log = [says("Nine"), says("Ten", { revises: "1:0" })].map((line, i) => ({ ...line, id: `${i + 1}:0`, at: "" }));
    await p.update({ confirmed: { ...confirmed, log }, view: { ...confirmed, log } });
    assert.deepEqual(p.toasts.map((t) => t.text), ["Morgan whispers: Ten"]);
  });
});

describe("Reply on a whisper's toast", () => {
  test("opens Chat with focus in an empty field for that member alone, by a name of their own", async () => {
    const p = await pats();
    const first = await p.whisper("alex2", "Psst");
    assert.deepEqual([first.text, first.action?.label, first.action?.name, first.action?.mark], ["Alex 2 whispers: Psst", "Reply", "Reply to Alex 2", "reply:alex2"]);
    await p.run(first.action);
    assert.equal(nameOf(p.field()), "Reply to Alex 2");
    assertFocus(p.field());
    assert.equal(p.field().value, "");
    assert.match(p.text(), /Replying to Alex 2\. Only Alex 2 gets it\./);
    assert.equal(p.picker(), null, "nobody else to pick");
    assert.ok(p.button("End reply to Alex 2"));
  });

  test("its toast gives way in a full stack, as a whisper's always did", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "Psst");
    assert.equal(holdsPlace({ action } as Pick<Toast, "action">), false);
    assert.equal(holdsPlace({ action: { label: "Ask for the save", run() {} } }), true);
  });

  test("none in View as a player, which sends nothing, and none while Chat shows", async () => {
    const seen = await pats({ preview: true });
    assert.equal((await seen.whisper("morgan", "Psst")).action, undefined);
    await leave();
    const p = await pats();
    await p.open(true);
    await p.whisper("morgan", "Psst");
    assert.equal(p.toasts.length, 0);
  });

  test("a whisper that takes the id a message of one's own had borrowed on its way still comes with Reply, and counts as unread", async () => {
    const p = await pats();
    await p.open(true);
    await p.whisper("jake", "One");
    await p.writes("On its way");
    await p.open(false);
    assert.equal(p.unread(), 0);
    const { text, action } = await p.whisper("morgan", "Two");
    assert.deepEqual([text, action?.name], ["Morgan whispers: Two", "Reply to Morgan"]);
    assert.equal(p.unread(), 1);
  });

  test("does nothing once this page is another member's", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "Psst");
    await p.as("alex");
    await p.run(action);
    assert.deepEqual(p.layers(), []);
    assert.equal(p.field(), null);
  });
});

describe("the field of a reply", () => {
  test("End reply brings back what it covered, with focus in it, and a double click ends no second reply", async () => {
    const p = await pats();
    const morgan = await p.whisper("morgan", "One");
    const jake = await p.whisper("jake", "Two");
    await p.open(true);
    p.field().focus();
    await type("To all");
    const toAll = p.field();
    await p.run(morgan.action);
    assert.ok(p.field() !== toAll, "one field for both would let the browser's undo bring one's words into the other");
    await type("To Morgan");
    await p.run(jake.action);
    assert.match(p.text(), /Your reply to Morgan is set aside\./);
    const end = p.button("End reply to Jake")!;
    await pointer(end, { lands: () => p.button("End reply to Jake") });
    // By the clock a browser gives an event, which the page's own pointer leaves out.
    p.button("End reply to Morgan")!.dispatchEvent(new PageEvent("click", { isTrusted: true, detail: 2, button: 0, timeStamp: performance.now() }));
    await settled();
    assert.deepEqual(p.layers(), ["morgan"], "the second click of a double click is no press");
    assert.equal(p.field().value, "To Morgan");
    assertFocus(p.field());
    assert.match(p.text(), /Your message to Everyone is set aside\./);
  });

  test("Escape ends it and leaves for the panel's home, so what is typed next goes into no message", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.open(true);
    p.field().focus();
    await type("To all");
    await p.run(action);
    let past = 0;
    const heard = () => void past++;
    page.addEventListener("keydown", heard as never);
    await press("Escape", { isComposing: true });
    assert.deepEqual(p.layers(), ["morgan"], "an Escape of the word being composed is the input method's");
    past = 0;
    await press("Escape");
    page.removeEventListener("keydown", heard as never);
    assert.equal(past, 0, "the same Escape went on to close Chat");
    assert.deepEqual(p.layers(), []);
    assert.equal(p.field().value, "To all");
    assertFocus(p.home());
  });

  test("an Enter held from Reply sends nothing, and a fresh one is free to", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.open(true);
    await p.run(action);
    await type("Yes");
    const taken: boolean[] = [];
    const heard = (e: PageEvent) => void taken.push(e.defaultPrevented);
    page.addEventListener("keydown", heard as never);
    await press("Enter", { repeat: true });
    await press("Enter");
    page.removeEventListener("keydown", heard as never);
    assert.deepEqual(taken, [true, false], "a browser submits the form on a key nobody took");
  });

  test("one who leaves can't get it: Send is off, the words and the last name stay, and End reply is the way on", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.run(action);
    await type("Yes");
    await p.members({ ...MEMBERS, morgan: { ...MEMBERS.morgan, name: "Mo" } });
    assert.match(p.text(), /Replying to Mo\. Only Mo gets it\./);
    const { morgan: _gone, ...left } = MEMBERS;
    await p.members(left);
    assert.match(p.text(), /Replying to Mo \(not available\)\. They left the room, so nobody can get this reply\./);
    assert.equal(p.field().value, "Yes");
    assert.equal(p.button("Send")!.disabled, true);
    await pointer(p.button("End reply to Mo")!);
    assert.ok(p.picker());
  });

  test("closing Chat keeps it, and it holds this page's own reload until it ends", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    assert.equal(p.held(), null);
    await p.run(action);
    assert.deepEqual(p.held(), { until: "end your reply in Chat", chat: true });
    await type("Yes");
    await p.open(false);
    assert.deepEqual(p.held(), { until: "send or clear your message in Chat", chat: true });
    await p.open(true);
    assert.equal(p.field().value, "Yes");
    assert.ok(page.activeElement !== p.field(), "opened again without Reply, it takes no focus");
    await pointer(p.button("End reply to Morgan")!);
    assert.equal(p.held(), null);
  });

  test("in a Chat that is drawn but hidden, focus waits until it shows", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.open(true);
    await p.show(false);
    await p.run(action);
    assert.ok(page.activeElement !== p.field(), "focus went into a field nobody sees");
    await p.show(true);
    assertFocus(p.field());
  });

  test("another member's words are gone the moment the page is theirs", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.run(action);
    await type("Yes");
    await p.as("alex");
    assert.equal(p.field().value, "");
    assert.deepEqual(p.layers(), []);
    assert.equal(p.held(), null);
  });
});

describe("Reply on a line in Chat", () => {
  const replies = (p: Awaited<ReturnType<typeof pats>>) => p.names().filter((n) => n.startsWith("Reply to"));

  test("stands on each whisper to you, for the one who sent it, and opens the same answer as the toast's", async () => {
    const p = await pats();
    await p.open(true);
    p.field().focus();
    await type("Good evening");
    await p.whisper("morgan", "One");
    await p.whisper("alex2", "Two");
    assert.deepEqual(replies(p), ["Reply to Morgan", "Reply to Alex 2"]);
    await pointer(p.button("Reply to Alex 2")!);
    assert.equal(nameOf(p.field()), "Reply to Alex 2");
    assertFocus(p.field());
    assert.match(p.text(), /Your message to Everyone is set aside\./);
    await type("Yes");
    await pointer(p.button("Reply to Morgan")!);
    await pointer(p.button("End reply to Morgan")!);
    assert.equal(p.field().value, "Yes", "the words begun for Alex 2");
  });

  test("not on your own whispers, on lines for everyone, on one from somebody who left, or in View as a player", async () => {
    const p = await pats();
    await p.open(true);
    await p.whisper("morgan", "One");
    await p.line({ kind: "whisper", from: "pat", to: ["morgan"], text: "Mine" });
    await p.line({ kind: "chat", from: "jake", text: "To all" });
    await p.line({ kind: "whisper", from: "lost", to: ["pat"], text: "Bye" });
    assert.deepEqual(replies(p), ["Reply to Morgan"]);
    const { morgan: _gone, ...left } = MEMBERS;
    await p.members(left);
    assert.deepEqual(replies(p), []);
    await leave();
    const seen = await pats({ preview: true });
    await seen.open(true);
    await seen.whisper("morgan", "One");
    assert.deepEqual(replies(seen), []);
  });
});

describe("words the room did not take", () => {
  const LOST = "Your reply to Morgan was not sent. They left the room.";
  const { morgan: _left, ...without } = MEMBERS;

  test("come back into the empty field with focus where it was, and Send stays off until someone else is picked", async () => {
    const p = await pats();
    await p.run((await p.whisper("morgan", "One")).action);
    await type("He lies");
    await p.send();
    assert.equal(p.field().value, "");
    await p.members(without);
    await p.gone();
    assert.equal(p.field().value, "He lies");
    assertFocus(p.field());
    assert.ok(p.text().includes(`${LOST} Pick someone else to send it to.`));
    assert.equal(p.button("Send")!.disabled, true);
    assert.ok(p.picker());
    assert.equal(p.sent.length, 1, "it went out again by itself");
    assert.deepEqual(p.toasts.map((t) => t.text), ["Morgan whispers: One"], "Chat says it, so no toast does");
    assert.deepEqual(p.held(), { until: "send or clear your message in Chat", chat: true });
    await p.discard("Discard your reply to Morgan");
    assert.deepEqual([p.field().value, p.held()], ["", null]);
  });

  test("one after another give their line the same button, and it says whose it is, so Discard asks again for the next", async () => {
    const p = await pats();
    await p.run((await p.whisper("morgan", "One")).action);
    for (const text of ["He lies", "Twice"]) {
      await type(text);
      await p.send();
      await p.run((await p.whisper("morgan", "Two")).action);
    }
    await pointer(p.button("End reply to Morgan")!);
    await p.members(without);
    await p.gone();
    await p.gone();
    const shows = (name: string) => p.button(name)!.closest("[data-shows]")!.getAttribute("data-shows");
    const back = shows("Put back your reply to Morgan");
    await pointer(p.button("Put back your reply to Morgan")!);
    assert.notEqual(shows("Put back your reply to Morgan"), back);
    await pointer(p.button("Put back your reply to Morgan")!);
    const discard = p.button("Discard your reply to Morgan")!;
    const [text, over] = [p.field().value, shows("Discard your reply to Morgan")];
    await p.discard("Discard your reply to Morgan");
    assert.equal(p.button("Discard your reply to Morgan"), discard);
    assert.notEqual(shows("Discard your reply to Morgan"), over);
    assert.deepEqual([text, p.field().value].sort(), ["He lies", "Twice"]);
  });

  test("wait over newer words with a button that puts them back, and focus never lands in words from before", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.open(true);
    p.field().focus();
    await type("Good evening");
    await p.run(action);
    await type("He lies");
    await p.send();
    await pointer(p.button("End reply to Morgan")!);
    assert.equal(p.field().value, "Good evening");
    await p.gone();
    assert.equal(p.field().value, "Good evening", "newer words were covered");
    assert.ok(p.text().includes(LOST));
    await pointer(p.button("Put back your reply to Morgan")!);
    assert.equal(p.field().value, "He lies");
    assertFocus(p.field());
    assert.match(p.text(), /Your message to Everyone is set aside\./);
    await p.send();
    assert.deepEqual(p.sent.at(-1), { t: "log.whisper", to: ["morgan"], text: "He lies" });
    assert.equal(p.field().value, "", "the next line goes to Morgan as well");
    assertFocus(p.field());
    await pointer(p.button("End reply to Morgan")!);
    assert.equal(p.field().value, "Good evening");
  });

  test("picked for someone else over newer words, they go and leave focus on no field, so nothing typed next joins those", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.run(action);
    await type("He lies");
    await p.send();
    await pointer(p.button("End reply to Morgan")!);
    await type("Good evening");
    await p.members(without);
    await p.gone();
    await pointer(p.button("Put back your reply to Morgan")!);
    await pick(p, "m:alex");
    p.field().focus();
    await p.send();
    assert.deepEqual(p.sent.at(-1), { t: "log.whisper", to: ["alex"], text: "He lies" });
    assert.equal(p.field().value, "Good evening");
    assertFocus(p.home());
  });

  /** Picks who gets what is in the field, as a browser's own list does. */
  const pick = async (p: Awaited<ReturnType<typeof pats>>, key: string) => {
    const picker = p.picker() as PageElement & { value: string };
    picker.value = key;
    picker.dispatchEvent(new PageEvent("change"));
    await settled();
  };

  test("sent again to someone else, they never leave focus in older words for everyone that came back too", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.open(true);
    p.field().focus();
    await type("Good evening");
    await p.send();
    await p.gone();
    assertFocus(p.field());
    await p.run(action);
    await type("He lies");
    await p.send();
    await p.gone();
    await pick(p, "m:alex");
    p.field().focus();
    await p.send();
    assert.deepEqual(p.sent.at(-1), { t: "log.whisper", to: ["alex"], text: "He lies" });
    assert.equal(p.field().value, "Good evening");
    assertFocus(p.home());
  });

  test("for the DM, once somebody else is one: To stands empty, with why, until it is picked again", async () => {
    const p = await pats();
    await p.open(true);
    await pick(p, "dm");
    p.field().focus();
    await type("Alex cheats");
    await p.send();
    assert.deepEqual(p.sent.at(-1), { t: "log.whisper", to: ["morgan", "jake"], text: "Alex cheats" });
    await p.gone();
    const { jake: _left, ...rest } = MEMBERS;
    const options = () => p.picker()!.querySelectorAll("option") as (PageElement & { selected: boolean })[];
    // This page's list keeps an option that lost its place as the chosen one, which a browser's never does.
    for (const option of options()) option.selected = false;
    await p.members({ ...rest, alex: { ...MEMBERS.alex, kind: "dm" } });
    const offered = () => options().map((o) => o.textContent);
    assert.deepEqual(options().filter((o) => o.selected).map((o) => o.textContent), ["To: Pick who gets it"]);
    assert.deepEqual(offered(), ["To: Pick who gets it", "To: Everyone", "To: The DM (whisper)", "To: Alex 2 (whisper)", "To: Morgan (whisper)"]);
    assert.ok(p.text().includes("Your whisper to the DM was not sent. One of them left the room. It would reach a new DM now. Pick who to send it to."));
    assert.equal(p.button("Send")!.disabled, true);
    await p.send();
    assert.equal(p.sent.length, 1);
    await pick(p, "dm");
    assert.deepEqual([offered()[0], p.button("Send")!.disabled], ["To: Everyone", false]);
    await p.send();
    assert.deepEqual(p.sent.at(-1), { t: "log.whisper", to: ["morgan", "alex"], text: "Alex cheats" });
  });

  test("a whisper to the DM still being typed waits the same way once somebody else is one, and one for everyone never does", async () => {
    const p = await pats();
    await p.open(true);
    await pick(p, "dm");
    await p.members({ ...MEMBERS, alex: { ...MEMBERS.alex, kind: "dm" } });
    assert.equal(p.alert(), "The next whisper would reach a new DM. Pick who to send it to.", "with nothing typed yet");
    await p.members(MEMBERS);
    assert.equal(p.alert(), null);
    p.field().focus();
    await type("Alex cheats");
    const options = () => p.picker()!.querySelectorAll("option") as (PageElement & { selected: boolean })[];
    for (const option of options()) option.selected = false;
    await p.members({ ...MEMBERS, alex: { ...MEMBERS.alex, kind: "dm" } });
    assert.deepEqual(options().filter((o) => o.selected).map((o) => o.textContent), ["To: Pick who gets it"]);
    assert.equal(p.alert(), "It would reach a new DM now. Pick who to send it to.");
    assert.equal(p.button("Send")!.disabled, true);
    await p.send();
    assert.equal(p.sent.length, 0);
    assert.equal(p.field().value, "Alex cheats");
    await pick(p, "all");
    await p.members({ ...MEMBERS, alex: { ...MEMBERS.alex, kind: "dm" }, alex2: { ...MEMBERS.alex2, kind: "dm" } });
    assert.equal(p.button("Send")!.disabled, false);
  });

  test("are said in a toast while Chat is closed, and a second refusal is counted", async () => {
    const p = await pats();
    const { action } = await p.whisper("morgan", "One");
    await p.run(action);
    for (const words of ["He lies", "Twice"]) {
      await type(words);
      await p.send();
    }
    await p.open(false);
    await p.gone();
    await p.gone();
    assert.deepEqual(p.toasts.slice(-2).map((t) => t.text), [`${LOST} The words are back in Chat.`, `${LOST} The words are back in Chat.`]);
    await p.run(p.toasts.at(-1)!.action);
    assert.equal(p.field().value, "He lies");
    assert.ok(p.button("Put back your reply to Morgan"), "the second waits behind the first");
  });
});
