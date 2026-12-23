import { fakeWindow, page, PageElement, PageEvent, place, pointer, settled, type PageNode } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api, ApiError } = await import("../../lib/api.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { createRoomStore } = await import("../../state/store.ts");
const { DmDevices } = await import("./Access.tsx");
const { NewDmLinkHold } = await import("./newDmLink.ts");

/*
 * The DM devices ask before each sign out, and more than one question may
 * stand open. Each says it is at work only while its own device is on the
 * way out.
 */

// The test page has no layout, so nothing scrolls, and the link's address never changes.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), addEventListener() {}, removeEventListener() {} });

/** The words that show on a control, without the unseen ones that hold its width (components/kinds/Press.tsx). */
const shownWords = (at: PageNode): string => (at instanceof PageElement ? (at.style["visibility"] === "hidden" ? "" : at.childNodes.map(shownWords).join(" ").replace(/\s+/g, " ")) : at.textContent);

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  Object.assign(api, real);
});

type Answer = { sessionId: string; ok(): void; no(why?: Error): void };

/** The list with a laptop and a tablet in it, and the sign outs that wait for the server's answer, in the order they came. */
async function drawn() {
  let left = ["laptop", "tablet"];
  const waiting: Answer[] = [];
  api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
  api.listDmDevices = async () => ({ devices: left.map((sessionId) => ({ sessionId, memberId: "dm1", device: sessionId, lastSeenAt: new Date().toISOString(), online: true, current: false })), invites: [] });
  api.revokeDmDevice = (_roomId, sessionId) =>
    new Promise<void>((done, fail) => {
      waiting.push({
        sessionId,
        ok() {
          left = left.filter((id) => id !== sessionId);
          done();
        },
        no: (why = new Error("refused")) => fail(why),
      });
    });
  const store = createStore(() => ({ view: room(), you: DM, roomId: "r1", online: [], accessVersion: 0 }));
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(DmDevices) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
  };
  const rows = () => at.root.querySelectorAll("li");
  const row = (device: string) => rows().find((li) => li.textContent.includes(device))!;
  /** The question's red button, the last one of its row. */
  const deed = (device: string) => row(device).querySelectorAll("button").at(-1)!;
  const ask = (device: string) => pointer(row(device).querySelector("button")!);
  const answer = (on: PageElement) => pointer(on, { at: performance.now() + PRESS_AGAIN_MS + 100 });
  return { waiting, rows, deed, ask, answer, busy: (device: string) => deed(device).getAttribute("aria-busy") === "true", words: () => at.root.textContent };
}

describe("two questions open among the DM devices", () => {
  test("only the one answered is at work, and the other's answer waits its turn", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.ask("tablet");
    await r.answer(r.deed("laptop"));
    assert.deepEqual([r.busy("laptop"), r.busy("tablet")], [true, false]);
    assert.deepEqual(r.waiting.map((w) => w.sessionId), ["laptop"]);
    await r.answer(r.deed("tablet"));
    assert.deepEqual([r.busy("laptop"), r.busy("tablet")], [true, true]);
    assert.equal(r.waiting.length, 1, "one at a time");
    r.waiting[0]!.ok();
    await settled();
    assert.deepEqual(r.waiting.map((w) => w.sessionId), ["laptop", "tablet"]);
    assert.equal(r.rows().length, 1);
    assert.equal(r.busy("tablet"), true);
    r.waiting[1]!.ok();
    await settled();
    assert.equal(r.rows().length, 0);
    assert.ok(page.body.textContent.includes("No DM devices."));
  });

  test("a sign out the server refused says so after the next one went through", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.ask("tablet");
    await r.answer(r.deed("laptop"));
    await r.answer(r.deed("tablet"));
    r.waiting[0]!.no();
    await settled();
    r.waiting[1]!.ok();
    await settled();
    assert.equal(r.rows().length, 1);
    assert.match(r.words(), /Something went wrong/);
  });

  test("a device that is out already is no failure", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.answer(r.deed("laptop"));
    r.waiting[0]!.no(new ApiError(404, "Not found.", "not_found", null));
    await settled();
    assert.doesNotMatch(r.words(), /went wrong|Not found/);
  });
});

describe("a new DM link", () => {
  const PATH = "/r/K7QH-2MXA#dm=new-key";

  /** The room page's hold with the DM link part in it or not, as the Members page opens and closes. */
  async function linked() {
    let asked = 0;
    api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
    api.listDmDevices = async () => ({ devices: [], invites: [] });
    api.replaceDmLink = (async () => (asked++, { dmLink: PATH })) as unknown as typeof api.replaceDmLink;
    const source = createRoomStore({ roomId: "r1", you: DM });
    source.applySnapshot({ t: "snapshot", seq: 1, state: room(), you: { ...DM, sceneId: "s1" }, watermark: 0 } as never);
    const at = place();
    const root = createRoot(at.root as never);
    const scope = new RoomScope();
    const draw = async (open: boolean) => {
      root.render(
        createElement(RoomProvider, { store: source.store, actions: {} as never, ui: source.ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope, children: [createElement(NewDmLinkHold, { key: "hold" }), open ? createElement(DmDevices, { key: "page" }) : null] }) }),
      );
      await settled();
    };
    await draw(true);
    leave = () => {
      root.unmount();
      at.remove();
    };
    const button = (words: string) => at.root.querySelectorAll("button").find((b) => shownWords(b).trim() === words) ?? assert.fail(`no "${words}" in ${at.root.querySelectorAll("button").map(shownWords).join(" | ")}`);
    await pointer(button("DM link"));
    await pointer(button("Replace the DM link…"));
    await pointer(button("Replace the DM link"), { at: performance.now() + PRESS_AGAIN_MS + 100 });
    await settled();
    /** Whether the browser would ask before the tab goes. */
    const asksToClose = () => !fakeWindow.document.dispatchEvent(new PageEvent("beforeunload"));
    const demote = async () => {
      source.applySnapshot({ t: "snapshot", seq: 2, state: room(), you: { memberId: DM.memberId, role: "player", sceneId: "s1" }, watermark: 0 } as never);
      await settled();
    };
    return { draw, button, demote, asked: () => asked, asksToClose, holds: () => source.ui.reloadHolds(), words: () => at.root.textContent };
  }

  test("stays through a close of its page, holds the page's reload and the tab's close, and says who was signed out, until the DM has saved it", async () => {
    const r = await linked();
    assert.match(r.words(), /Every other DM device was signed out, co-DMs included/);
    assert.ok(r.words().includes("dm=new-key"));
    await r.draw(false);
    assert.ok(!r.words().includes("dm=new-key"));
    assert.deepEqual([r.holds(), r.asksToClose()], [[{ until: "save the new DM link", loses: "the link" }], true], "with its page shut");
    await r.draw(true);
    if (!r.words().includes("dm=new-key")) await pointer(r.button("DM link New link not saved yet"));
    assert.ok(r.words().includes("dm=new-key"), "the same link again");
    assert.equal(r.asked(), 1, "and no other made for it");
    await pointer(r.button("I saved it"));
    assert.ok(!r.words().includes("dm=new-key"));
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });

  test("goes with the DM's seat, so it holds nothing for a player who can't save it", async () => {
    const r = await linked();
    await r.draw(false);
    await r.demote();
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });
});
