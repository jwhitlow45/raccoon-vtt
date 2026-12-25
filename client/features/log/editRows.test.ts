import { assertFocus, page, PageEvent, place, pointer, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { EDIT_WINDOW_MS } from "#shared/chatEdits.ts";
import type { LogEntry } from "#shared/model.ts";
import { TIMER_MAX_MS } from "../../lib/atTime.ts";
import type { ToastAction } from "../../state/types.ts";

/*
 * Edit on a message's row, the field it brings up and what its answer does,
 * on a page over the real store and the room's own rules.
 */

// The page has no layout, so nothing on it scrolls. A line's id has nothing to escape.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), CSS: { escape: (text: string) => text } });

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");
const { ChatHold } = await import("./chatHold.ts");
const { pats } = await import("./testing.ts");
const { replying } = await import("./composer.ts");

let leave = async () => {};
afterEach(() => leave());

/** Pat's Chat on a page, over a room whose log begins with `log`. */
async function chat(log: LogEntry[] = [], options: { preview?: boolean } = {}) {
  const p = pats(log);
  const toasts: { text: string; action: ToastAction | undefined }[] = [];
  let setShown: (on: boolean) => void = () => {};
  const Room = () => {
    const [shown, set] = useState(true);
    setShown = set;
    return createElement("section", { "data-focus-home": "", tabIndex: -1 }, createElement(ChatHold), createElement(LogPanel, { selectedTokenId: null, close() {}, shown }));
  };
  const at = place();
  const reactRoot = createRoot(at.root as never);
  const drawn = createElement(RoomProvider, {
    store: p.store.store,
    actions: p.store as never,
    ui: { notify: (text: string, _tone: unknown, _die: unknown, action?: ToastAction) => void toasts.push({ text, action }), openPanel() {}, holdReload() {} } as never,
    assets: { url: () => "" } as never,
    children: createElement(RoomScopeProvider, { scope: p.scope, children: createElement(Room) }),
  });
  reactRoot.render(options.preview ? createElement(PreviewContext.Provider, { value: { memberId: "pat" } as never, children: drawn }) : drawn);
  await settled();
  leave = async () => {
    reactRoot.unmount();
    await settled();
    at.remove();
    leave = async () => {};
  };
  const buttons = () => at.root.querySelectorAll("button") as PageElement[];
  const nameOf = (b: PageElement) => b.getAttribute("aria-label") ?? b.textContent;
  const then = (f: () => void) => async () => (f(), settled());
  return {
    ...p,
    toasts,
    show: async (on: boolean) => (setShown(on), settled()),
    says: async (text: string, who = "pat") => (p.other({ t: "log.chat", text }, who), settled(), p.log().at(-1)!.id),
    whispers: async (text: string, to: string[], who = "pat") => (p.other({ t: "log.whisper", to, text }, who), settled(), p.log().at(-1)!.id),
    revised: async (id: string, text: string, who = "pat") => {
      const { kind, to } = p.server.state.log.find((l) => l.id === id)!;
      p.other({ t: "log.revise", id, kind, ...(to ? { to } : {}), text } as never, who);
      await settled();
    },
    arrive: then(p.arrive),
    offline: then(p.offline),
    connect: then(p.connect),
    refuses: async (message: string) => (p.refuses(message), settled()),
    over: async (memberId: string, name: string) => (p.change((s) => replying(s, memberId, name)), settled()),
    names: (start: string) => buttons().map(nameOf).filter((n) => n.startsWith(start)),
    button: (start: string) => buttons().find((b) => nameOf(b).startsWith(start)) ?? null,
    row: (id: string) => at.root.querySelector(`li[data-log-id="${id}"]`)!,
    rows: () => (at.root.querySelectorAll("li[data-log-id]") as PageElement[]).map((r) => r.getAttribute("data-log-id")),
    outlined: () => (at.root.querySelectorAll("li[data-log-id]") as (PageElement & { style: { outline?: string } })[]).filter((r) => r.style.outline).map((r) => r.getAttribute("data-log-id")),
    field: () => at.root.querySelector("input[maxlength]")! as PageElement & { value: string; readOnly: boolean },
    submit: async () => (at.root.querySelector("form")!.dispatchEvent(new PageEvent("submit")), settled()),
    status: () => (at.root.querySelector("form")!.querySelectorAll('[role="status"]') as PageElement[]).map((s) => s.textContent).filter(Boolean).join(),
    picker: () => at.root.querySelector('select[aria-label="Send to"]'),
    text: () => at.root.textContent,
    home: () => at.root.querySelector("[data-focus-home]"),
  };
}
type Chat = Awaited<ReturnType<typeof chat>>;

/** Puts `words` in the focused field in place of what is there. */
async function rewrite(p: Chat, words: string): Promise<void> {
  p.field().value = "";
  await type(words);
}

describe("Edit on a message of one's own", () => {
  test("brings its words into the field, says who gets them, and Save puts them on the row, with focus back on it", async () => {
    const p = await chat();
    const id = await p.says("I rolled a 51");
    await p.says("Nice", "lee");
    assert.equal(p.names("Edit your message").length, 1, "none on Lee's");
    p.field().focus();
    await type("Half a line");
    await pointer(p.button("Edit your message")!);
    assert.equal(p.field().value, "I rolled a 51");
    assertFocus(p.field());
    assert.equal(p.field().getAttribute("aria-label"), "Edit your message");
    assert.match(p.text(), /Editing your message from .+\. It goes to the same people\.Your message to Everyone is set aside\./);
    assert.deepEqual([p.picker(), p.button("Send")], [null, null]);
    assert.deepEqual(p.outlined(), [id]);
    assert.equal(p.button("Save edit")!.disabled, true, "nothing has changed");
    await rewrite(p, "I rolled a 15");
    assert.equal(p.button("Save edit")!.disabled, false);
    // What Enter in the field and a press of Save both do.
    await p.submit();
    assert.deepEqual([p.field().readOnly, p.button("Save edit")!.getAttribute("aria-busy"), p.status()], [true, "true", ""], "a quick save says only how it ended");
    assert.match(p.row(id).textContent, /I rolled a 51/);
    await p.arrive();
    assert.match(p.row(id).textContent, /EditedEditI rolled a 15$/);
    assert.deepEqual(p.rows().length, 2, "no line of its own");
    assert.equal(p.status(), "Message edited.");
    assertFocus(p.button("Edit your message"));
    assert.equal(p.field().value, "Half a line");
    assert.ok(p.picker());
  });

  test("a whisper's edit says the same of it, and reaches no one else", async () => {
    const p = await chat();
    await p.whispers("Take the ring", ["lee"]);
    await pointer(p.button("Edit your whisper")!);
    assert.match(p.text(), /Editing your whisper from .+\. It goes to the same people\./);
    await rewrite(p, "Leave the ring");
    await p.submit();
    await p.arrive();
    assert.deepEqual(p.server.state.log.map((l) => [l.kind, l.to, l.text]), [["whisper", ["lee"], "Take the ring"], ["whisper", ["lee"], "Leave the ring"]]);
  });

  test("Escape and Cancel end it with the words as they were and focus on the row, and an Escape of a word being composed does not", async () => {
    const p = await chat();
    await p.says("I rolled a 51");
    for (const end of [async () => press("Escape"), async () => pointer(p.button("Cancel editing")!)]) {
      await pointer(p.button("Edit your message")!);
      await rewrite(p, "I rolled");
      await press("Escape", { isComposing: true });
      assert.ok(p.button("Cancel editing"), "the input method's own Escape");
      let past = 0;
      const heard = () => void past++;
      page.addEventListener("keydown", heard as never);
      await end();
      page.removeEventListener("keydown", heard as never);
      assert.equal(past, 0, "the same Escape went on to close Chat");
      assert.equal(p.button("Cancel editing"), null);
      assertFocus(p.button("Edit your message"));
      assert.deepEqual([p.status(), p.log().length], ["", 1]);
    }
  });

  test("one at a time: no other row offers it, and its own brings the field back from under a reply, past its 15 minutes too", async () => {
    const p = await chat();
    await p.says("One");
    await p.says("Two");
    await pointer(p.button("Edit your message")!);
    await rewrite(p, "One and a half");
    assert.equal(p.names("Edit your message").length, 1);
    await p.over("lee", "Lee");
    assert.match(p.text(), /Your edit is set aside\./);
    await pointer(p.button("Edit your message")!);
    assert.equal(p.field().value, "One and a half");
    assertFocus(p.field());
    await pointer(p.button("Cancel editing")!);
    assert.ok(p.button("End reply to Lee"), "the reply is still open under it");
    assert.equal(p.names("Edit your message").length, 2);
  });

  test("leaves as the 15 minutes are over, with nothing else to draw the list anew", async () => {
    const at = new Date(Date.now() - EDIT_WINDOW_MS + 400).toISOString();
    const p = await chat([{ id: "1:0", at, kind: "chat", from: "pat", text: "One" }]);
    assert.equal(p.names("Edit your message").length, 1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await settled();
    assert.equal(p.names("Edit your message").length, 0);
  });

  test("comes to a message whose time is ahead of this device's as its 15 minutes start, and one far ahead draws nothing meanwhile", async () => {
    const ahead = (ms: number) => new Date(Date.now() + EDIT_WINDOW_MS + ms).toISOString();
    const p = await chat([
      { id: "1:0", at: ahead(400), kind: "chat", from: "pat", text: "One" },
      { id: "2:0", at: ahead(2 ** 32), kind: "chat", from: "pat", text: "Two" },
    ]);
    assert.equal(p.names("Edit your message").length, 0);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await settled();
    assert.equal(p.names("Edit your message").length, 1);
  });

  test("comes to a message whose time is further ahead than a timer waits, as that is due", async (t) => {
    const at = new Date(Date.now() + EDIT_WINDOW_MS + 2 * TIMER_MAX_MS + 400).toISOString();
    // The longest wait passes at once here, and the clock with it.
    const [real, clock] = [globalThis.setTimeout, Date.now.bind(Date)];
    let passed = 0;
    t.mock.method(Date, "now", () => clock() + passed);
    t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => real(ms === TIMER_MAX_MS ? () => ((passed += ms), run()) : run, ms === TIMER_MAX_MS ? 0 : ms)) as never);
    const p = await chat([{ id: "1:0", at, kind: "chat", from: "pat", text: "One" }]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await settled();
    assert.deepEqual([passed, p.names("Edit your message").length], [2 * TIMER_MAX_MS, 0]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await settled();
    assert.equal(p.names("Edit your message").length, 1);
  });

  test("none in View as a player, where an edited message still shows its newest words", async () => {
    const p = await chat([], { preview: true });
    const id = await p.says("One");
    await p.revised(id, "Two");
    assert.deepEqual([p.names("Edit your"), p.names("Edited").length, p.rows()], [[], 1, [id]]);
    assert.match(p.row(id).textContent, /Two$/);
  });
});

describe("a Save that does not go through", () => {
  const started = async (words = "I rolled a 15") => {
    const p = await chat();
    const id = await p.says("I rolled a 51");
    await pointer(p.button("Edit your message")!);
    await rewrite(p, words);
    return { ...p, id };
  };

  test("is off while offline, and says why", async () => {
    const p = await started();
    await p.offline();
    assert.equal(p.button("Save edit")!.disabled, true);
    assert.match(p.text(), /Editing needs a connection\./);
    await p.connect();
    assert.equal(p.button("Save edit")!.disabled, false);
    assert.doesNotMatch(p.text(), /Editing needs a connection\./);
  });

  test("waits for the connection and says so, and Cancel takes it back, by its button and by Escape", async () => {
    for (const back of ["button", "Escape", null]) {
      const p = await started();
      await p.submit();
      await p.offline();
      assert.match(p.text(), /Your edit is saved once the connection is back\./);
      assert.doesNotMatch(p.text(), /Editing needs a connection\./);
      if (back === "button") await pointer(p.button("Cancel editing")!);
      else if (back) await press(back);
      p.wire();
      await p.connect();
      await p.arrive();
      assert.equal(/I rolled a 15/.test(p.row(p.id).textContent), back === null, `after ${back}`);
      assert.deepEqual([p.store.store.getState().pending, p.names("Cancel editing"), p.toasts], [[], [], []]);
      await leave();
    }
  });

  test("that the room had before the connection went stands, whatever Cancel takes back", async () => {
    const p = await started();
    await p.submit();
    p.arriveUnanswered();
    await p.offline();
    await pointer(p.button("Cancel editing")!);
    await p.connect();
    assert.match(p.row(p.id).textContent, /I rolled a 15$/);
    assert.deepEqual([p.store.store.getState().pending, p.toasts], [[], []]);
  });

  test("and is cancelled before this device knows that the connection is gone does not go in after it", async () => {
    const p = await started();
    await p.submit();
    await pointer(p.button("Cancel editing")!);
    p.wire();
    await p.offline();
    await p.connect();
    await p.arrive();
    assert.match(p.row(p.id).textContent, /I rolled a 51$/);
    assert.deepEqual([p.store.store.getState().pending, p.toasts], [[], []]);
  });

  test("and is cancelled while the room can be reached still goes in, as it is on its way", async () => {
    const p = await started();
    await p.submit();
    await pointer(p.button("Cancel editing")!);
    await p.arrive();
    assert.match(p.row(p.id).textContent, /I rolled a 15$/);
  });

  test("keeps the words with the room's reason under the field, and in no toast", async () => {
    const p = await started();
    await p.submit();
    await p.refuses("the room is full");
    assert.equal(p.field().value, "I rolled a 15");
    assert.match(p.text(), /Not saved\. The room is full\./);
    assert.deepEqual([p.toasts, p.status(), p.field().readOnly], [[], "", false]);
    const described = p.field().getAttribute("aria-describedby")!.split(" ");
    assert.equal(described.length, 2, "the field is described by whom it goes to and by what went wrong");
  });

  test("with Chat hidden says so in a toast, and what stays in the field for later", async () => {
    const p = await started();
    await p.submit();
    await p.show(false);
    await p.refuses("the room is full");
    assert.deepEqual(p.toasts.map((t) => [t.text, t.action?.name]), [["Not saved. The room is full.", "Show your edit"]]);
    assert.equal(p.field().value, "I rolled a 15");
  });

  test("for a message that is gone is off, with the words still there to copy", async () => {
    const p = await started();
    p.server.state = { ...p.server.state, log: [] };
    await p.connect();
    assert.equal(p.button("Save edit")!.disabled, true);
    assert.match(p.text(), /This message can no longer be edited\. Send a new message instead\./);
    assert.equal(p.field().value, "I rolled a 15");
    await pointer(p.button("Cancel editing")!);
    assertFocus(p.home());
  });

  test("whose answer comes under a reply takes no focus from it", async () => {
    const p = await started();
    await p.submit();
    await p.over("lee", "Lee");
    p.field().focus();
    await p.arrive();
    assertFocus(p.field());
    assert.equal(p.field().getAttribute("aria-label"), "Reply to Lee");
    assert.equal(p.status(), "");
  });

  test("nor from a control the reader went on to", async () => {
    const p = await started();
    await p.submit();
    p.button("Export")!.focus();
    await p.arrive();
    assertFocus(p.button("Export"));
  });
});

describe("an edited message", () => {
  test("opens its earlier words with their times, and says so", async () => {
    const p = await chat();
    const id = await p.says("I rolled a 51", "lee");
    await p.revised(id, "I rolled a 25", "lee");
    await p.revised(id, "I rolled a 15", "lee");
    const toggle = p.button("Edited at")!;
    assert.match(toggle.getAttribute("aria-label")!, /^Edited at .+, Lee: I rolled a 15$/);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.doesNotMatch(p.row(id).textContent, /rolled a (51|25)/);
    await pointer(toggle);
    assert.equal(p.button("Edited at")!.getAttribute("aria-expanded"), "true");
    const list = p.row(id).querySelector('ul[aria-label="Earlier words"]')!;
    assert.deepEqual((list.querySelectorAll("li") as PageElement[]).map((l) => l.textContent.replace(/ \d.*?M: /, " … ")), ["Sent … I rolled a 51", "Edited … I rolled a 25"]);
    await pointer(p.button("Edited at")!);
    assert.equal(p.row(id).querySelector("ul"), null);
  });

  test("that is a whisper to you still offers Reply", async () => {
    const p = await chat();
    const id = await p.whispers("One", ["pat"], "morgan");
    await p.revised(id, "Two", "morgan");
    assert.deepEqual([p.names("Reply to"), p.rows()], [["Reply to Morgan"], [id]]);
  });

  test("whose first words are not here says that it is an edit, for a whisper beside whom it is for", async () => {
    const at = new Date().toISOString();
    const p = await chat([
      { id: "5:0", at, kind: "chat", from: "lee", text: "I rolled a 15", revises: "1:0" },
      { id: "6:0", at, kind: "whisper", from: "pat", to: ["lee"], text: "Leave the ring", revises: "2:0" },
    ]);
    assert.match(p.row("5:0").textContent, /^Edit of an earlier messageLee/);
    assert.match(p.row("6:0").textContent, /^Whisper to Lee, edit of an earlier whisperPat/);
    assert.deepEqual([p.names("Edited"), p.names("Edit your")], [[], []]);
  });
});
