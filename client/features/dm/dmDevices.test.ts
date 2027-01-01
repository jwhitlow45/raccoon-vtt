import { fakeWindow, page, PageElement, PageEvent, place, pointer, settled, type PageNode } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";
import type { DmDevice } from "../../lib/api.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

// The Menu's About page brings licenses in as text, which only the build does.
registerHooks({ load: (url, context, next) => (/\.md(\?|$)/.test(url) ? { format: "module", shortCircuit: true, source: 'export default "";' } : next(url, context)) });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api, ApiError } = await import("../../lib/api.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { createRoomStore } = await import("../../state/store.ts");
const { DmDevices } = await import("./Access.tsx");
const { forgetDmLink, isDmLinkInDoubt, lookAtDmLinks, NewDmLinkHold, newDmLinkOf, readDmDevices, replaceDmLink } = await import("./newDmLink.ts");
const { PreviewContext } = await import("./previewContext.ts");
const { default: MenuPanel } = await import("../../panels/MenuPanel.tsx");
const { menuPageSlot } = await import("../../panels/menuPage.ts");
const { RoomRoute } = await import("../../pages/RoomRoute.tsx");

/*
 * The DM devices ask before each sign out, and more than one question may
 * stand open. Each says it is at work only while its own device is on the
 * way out.
 */

// The test page has no layout, so nothing scrolls, and the link's address never changes.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), addEventListener() {}, removeEventListener() {}, history: fakeWindow.history, location: { pathname: "/r/R1", search: "", hash: "", origin: "https://vtt.example" } });

/** The words that show on a control, without the unseen ones that hold its width (components/kinds/Press.tsx). */
const shownWords = (at: PageNode): string => (at instanceof PageElement ? (at.style["visibility"] === "hidden" ? "" : at.childNodes.map(shownWords).join(" ").replace(/\s+/g, " ")) : at.textContent);

const real = { ...api };
let leave = () => {};
/** Closes the other tabs a test opened, whose links and locks would outlive it where it fails. */
const closing: (() => void)[] = [];
/** The server's count of each room's DM links, and the rooms this browser is no DM of any more. */
const revisions = new Map<string, number>();
const notDm = new Set<string>();
const revisionOf = (roomId: string) => revisions.get(roomId) ?? 1;
/** The server makes a room another link. */
const madeFor = (roomId: string, path: string) => {
  revisions.set(roomId, revisionOf(roomId) + 1);
  return { path, revision: revisionOf(roomId) };
};
/** The list as the server answers it, with these devices in it. */
const listed = async (roomId: string, devices: DmDevice[] = []) => {
  if (notDm.has(roomId)) throw new ApiError(403, "No.", "no_access", null);
  return { devices, invites: [], revision: revisionOf(roomId) };
};
beforeEach(() => void (api.listDmDevices = (roomId) => listed(roomId)));
afterEach(() => {
  leave();
  leave = () => {};
  for (const close of closing.splice(0)) close();
  Object.assign(api, real);
  revisions.clear();
  notDm.clear();
});
/** The person turns to this tab. */
async function toTheFront(): Promise<void> {
  for (const l of [...(fakeWindow.listeners.get("focus") ?? [])]) l.fn(new PageEvent("focus"));
  await settled();
}
/** What a tab with a link tells the others, from one that is closed with the test. */
function tabSays(word: { room: string; revision: number }): void {
  const tab = new BroadcastChannel("raccoon.dmLink") as BroadcastChannel & { unref(): void };
  tab.unref();
  tab.postMessage(word);
  closing.push(() => tab.close());
}
/** Waits for what comes by way of the browser: another tab's message, or a lock. */
async function until(seen: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200 && !seen(); i++) await settled();
  assert.ok(seen(), what);
}

type Answer = { sessionId: string; ok(): void; no(why?: Error): void };

/** The list with a laptop and a tablet in it, and the sign outs that wait for the server's answer, in the order they came. */
async function drawn() {
  let left = ["laptop", "tablet"];
  const waiting: Answer[] = [];
  api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
  api.listDmDevices = (roomId) => listed(roomId, left.map((sessionId) => ({ sessionId, memberId: "dm1", device: sessionId, lastSeenAt: new Date().toISOString(), online: true, current: false })));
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
  async function linked(options: { /** The server's answer waits for `answer` or `refuse`. */ waits?: true } = {}) {
    let asked = 0;
    let lists = 0;
    let devices = ["laptop", "tablet"];
    let answer = () => {};
    let refuse = (_why?: Error) => {};
    api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
    api.listDmDevices = (roomId) => (lists++, listed(roomId, devices.map((sessionId, i) => ({ sessionId, memberId: "dm1", device: sessionId, lastSeenAt: new Date().toISOString(), online: true, current: i === 0 }))));
    api.revokeDmDevice = async () => void (devices = devices.slice(1));
    api.replaceDmLink = (() =>
      new Promise((done, fail) => {
        asked++;
        answer = () => {
          devices = devices.slice(0, 1);
          const { path, revision } = madeFor("r1", PATH);
          done({ dmLink: path, revision });
        };
        refuse = (why = new Error("refused")) => fail(why);
        if (!options.waits) answer();
      })) as unknown as typeof api.replaceDmLink;
    const at = place();
    const root = createRoot(at.root as never);
    const roomPage = () => {
      const source = createRoomStore({ roomId: "r1", you: DM });
      source.applySnapshot({ t: "snapshot", seq: 1, state: room(), you: { ...DM, sceneId: "s1" }, watermark: 0 } as never);
      return { source, scope: new RoomScope() };
    };
    let now = roomPage();
    const inRoom = (source: ReturnType<typeof createRoomStore>, scope: InstanceType<typeof RoomScope>, children: ReactNode) =>
      createElement(RoomProvider, { store: source.store, actions: {} as never, ui: source.ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope, children }) });
    /** The room's page with its Members part open or not, and over it a view as a player, which draws the page a second time. */
    const draw = async (open: boolean, over: ReactNode = null) => {
      root.render(inRoom(now.source, now.scope, [createElement(NewDmLinkHold, { key: "hold" }), open ? createElement(DmDevices, { key: "page" }) : null, over]));
      await settled();
    };
    const viewAs = () => {
      const pat = createRoomStore({ roomId: "r1", you: { memberId: "p1", role: "player" } });
      return draw(false, createElement(PreviewContext.Provider, { key: "view", value: { kind: "member", memberId: "p1", name: "Pat" }, children: inRoom(pat, new RoomScope(), createElement(NewDmLinkHold)) }));
    };
    /** Out of the room, as the browser's Back goes, and into it again, whose page then starts anew. */
    const goHome = async () => {
      root.render(null);
      await settled();
    };
    const comeBack = () => {
      now = roomPage();
      return draw(true);
    };
    await draw(true);
    leave = () => {
      root.unmount();
      at.remove();
      forgetDmLink("r1");
    };
    const button = (words: string) => at.root.querySelectorAll("button").find((b) => shownWords(b).trim() === words) ?? assert.fail(`no "${words}" in ${at.root.querySelectorAll("button").map(shownWords).join(" | ")}`);
    /** Opens a part that is shut, whatever its line says it holds. The device remembers which were open. */
    const openPart = async (title: string) => {
      const line = at.root.querySelectorAll("button").find((b) => b.hasAttribute("aria-expanded") && shownWords(b).trim().startsWith(title))!;
      if (line.getAttribute("aria-expanded") === "false") await pointer(line);
    };
    await openPart("DM link");
    await pointer(button("Replace the DM link…"));
    await pointer(button("Replace the DM link"), { at: performance.now() + PRESS_AGAIN_MS + 100 });
    await settled();
    /** Whether the browser would ask before the tab goes. */
    const asksToClose = () => !fakeWindow.document.dispatchEvent(new PageEvent("beforeunload"));
    /** The server tells this room's page that its access changed. */
    const told = () => then(() => now.source.accessChanged());
    /** The room ends for this page, as where the DM was signed out or the room deleted. */
    const end = (kind: "revoked" | "deleted") => {
      notDm.add("r1");
      return then(() => now.source.setEnded({ kind, code: 4001 }));
    };
    const demote = async () => {
      notDm.add("r1");
      now.source.applySnapshot({ t: "snapshot", seq: 2, state: room(), you: { memberId: DM.memberId, role: "player", sceneId: "s1" }, watermark: 0 } as never);
      await settled();
    };
    const then = async (run: () => void) => {
      run();
      await settled();
    };
    return { draw, openPart, viewAs, answer: () => then(answer), refuse: (why?: Error) => then(() => refuse(why)), told, end, lists: () => lists, goHome, comeBack, button, demote, asked: () => asked, asksToClose, ui: () => now.source.ui, pages: () => now.scope.get(menuPageSlot), holds: () => now.source.ui.reloadHolds(), words: () => at.root.textContent };
  }

  test("stays through a close of its page, holds the page's reload and the tab's close, and says who was signed out, until the DM has saved it", async () => {
    const r = await linked();
    assert.match(r.words(), /Every other DM device was signed out, co-DMs included/);
    assert.ok(r.words().includes("dm=new-key"));
    await r.draw(false);
    assert.ok(!r.words().includes("dm=new-key"));
    assert.deepEqual([r.holds(), r.asksToClose()], [[{ until: "save the new DM link", loses: "the link" }], true], "with its page shut");
    await r.draw(true);
    await r.openPart("DM link");
    assert.ok(r.words().includes("dm=new-key"), "the same link again");
    assert.equal(r.asked(), 1, "and no other made for it");
    await pointer(r.button("I saved it"));
    assert.ok(!r.words().includes("dm=new-key"));
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });

  test("is there again after the browser's Back left the room, and the tab asks before it closes meanwhile", async () => {
    const r = await linked();
    await r.goHome();
    assert.equal(r.asksToClose(), true, "out of the room");
    await r.comeBack();
    await r.openPart("DM link");
    assert.ok(r.words().includes("dm=new-key"));
    assert.deepEqual([r.asked(), r.holds().length], [1, 1]);
  });

  test("is held from the confirm on, and one press makes one link, though its page is shut and opened again before the server answers", async () => {
    const r = await linked({ waits: true });
    assert.deepEqual([r.holds().length, r.asksToClose()], [1, true], "the server may have made it by now");
    await r.draw(false);
    await r.draw(true);
    await r.openPart("DM link");
    assert.equal(r.button("Replace the DM link…").disabled, true, "no second one while the first is on its way");
    assert.equal(r.button("Add a DM device").disabled, true, "nor an invite it would end");
    await r.answer();
    assert.ok(r.words().includes("dm=new-key"));
    assert.equal(r.asked(), 1);
  });

  test("asked for twice at once is made once, and each asking hears the one answer", async () => {
    let asks = 0;
    const ask = async () => (asks++, madeFor("r2", PATH));
    const both = [replaceDmLink("r2", ask, String), replaceDmLink("r2", ask, String)];
    assert.deepEqual([await Promise.all(both), asks], [[true, true], 1]);
    forgetDmLink("r2");
  });

  test("let go while the server works and asked for again is the one on its way, shown once it comes", async () => {
    const r = await linked({ waits: true });
    forgetDmLink("r1");
    await settled();
    assert.equal(r.asksToClose(), false);
    await pointer(r.button("Replace the DM link…"), { at: performance.now() + 3 * PRESS_AGAIN_MS });
    await pointer(r.button("Replace the DM link"), { at: performance.now() + 6 * PRESS_AGAIN_MS });
    await settled();
    assert.equal(r.asksToClose(), true, "held again");
    await r.answer();
    assert.ok(r.words().includes("dm=new-key"));
    assert.equal(r.asked(), 1);
  });

  test("is kept where the answer comes after the browser's Back left the room, and dropped where it comes after the DM was made a player", async () => {
    const away = await linked({ waits: true });
    await away.goHome();
    await away.answer();
    await away.comeBack();
    await away.openPart("DM link");
    assert.ok(away.words().includes("dm=new-key"));
    leave();
    const r = await linked({ waits: true });
    await r.demote();
    await r.answer();
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });

  test("the server refused says why, holds nothing, and can be asked for again", async () => {
    const r = await linked({ waits: true });
    await r.refuse();
    assert.match(r.words(), /Something went wrong/);
    assert.deepEqual([r.holds(), r.asksToClose(), r.button("Replace the DM link…").disabled], [[], false, false]);
  });

  test("keeps this device from being signed out from the confirm until it is saved, a question open already included, and says why", async () => {
    const r = await linked({ waits: true });
    await r.openPart("DM devices");
    const row = (i: number) => page.querySelectorAll("li")[i]!;
    const deed = (i: number) => row(i).querySelectorAll("button").at(-1)!;
    const WHY = "Off until the new DM link is saved. Signing this device out would lose it.";
    const off = (on: PageElement) => on.getAttribute("aria-disabled") === "true";
    /** How often a row draws the reason, beside what its buttons tell a screen reader. */
    const says = (i: number) => row(i).querySelectorAll("p").filter((line) => line.textContent === WHY).length;
    assert.equal(says(0), 1);
    assert.ok(off(row(0).querySelector("button")!));
    assert.equal(says(1), 0, "the others can go");
    await r.refuse();
    assert.equal(says(0), 0, "no link, nothing to lose");

    // A question that stands open as the next replacement is confirmed.
    const sign = async () => pointer(deed(0), { at: performance.now() + 9 * PRESS_AGAIN_MS });
    await pointer(row(0).querySelector("button")!, { at: performance.now() + 3 * PRESS_AGAIN_MS });
    await pointer(r.button("Replace the DM link…"), { at: performance.now() + 4 * PRESS_AGAIN_MS });
    await pointer(r.button("Replace the DM link"), { at: performance.now() + 6 * PRESS_AGAIN_MS });
    await settled();
    assert.equal(says(0), 1, "over its two buttons");
    await sign();
    await r.answer();
    await sign();
    assert.ok(r.words().includes("dm=new-key"), "the link still stands");
    assert.equal(page.querySelectorAll("li").length, 1, "and this device with it");
    // On at once, and not off a moment longer in another tab's name until the browser says who has the lock.
    navigator.locks.query = () => new Promise(() => {});
    await pointer(r.button("I saved it"));
    assert.equal(off(row(0).querySelectorAll("button").at(-1)!), false);
    Reflect.deleteProperty(navigator.locks, "query");
    await sign();
    assert.ok(page.body.textContent.includes("No DM devices."), "then it goes as asked");
  });

  test("stays while the DM views the room as a player, whose page is drawn over the DM's", async () => {
    const r = await linked();
    await r.viewAs();
    await r.draw(true);
    assert.ok(r.words().includes("dm=new-key"));
    assert.equal(r.asksToClose(), true);
  });

  test("goes with Leave anyway in the Menu, which says that the link is lost", async () => {
    const r = await linked();
    await r.draw(false, createElement(MenuPanel, { key: "menu", close() {} } as never));
    await pointer(page.querySelector('[data-opener="menu-leave"]')!);
    assert.match(r.words(), /You still have to save the new DM link\. Leave anyway\? You lose the link\./);
    assert.equal(r.asksToClose(), true, "only asked so far");
    await pointer(r.button("Leave anyway"), { at: performance.now() + PRESS_AGAIN_MS + 100 });
    assert.equal(r.asksToClose(), false);
  });

  test("is named by the question of Leave room that was open before it was made, whether a page of the Menu opened meanwhile or not", async () => {
    const r = await linked();
    const anyway = () => at().filter((b) => shownWords(b).trim() === "Leave anyway");
    const at = () => page.querySelectorAll("button");
    const leaveRoom = () => page.querySelector('[data-opener="menu-leave"]')!;
    const later = (() => {
      let presses = 1;
      return () => ({ at: performance.now() + presses++ * (PRESS_AGAIN_MS + 100) });
    })();
    const NAMED = /You still have to save the new DM link, and something you typed or picked isn't sent yet\. Leave anyway\? You lose the link and what you typed or picked\./;
    forgetDmLink("r1");
    await r.draw(false, createElement(MenuPanel, { key: "menu", close() {} } as never));
    r.ui().holdReload(Symbol(), "typed");

    await pointer(leaveRoom(), later());
    assert.match(r.words(), /Something you typed or picked isn't sent yet\. Leave anyway\?/);
    await pointer(page.querySelector('[data-opener="menu-about"]')!, later());
    await replaceDmLink("r1", async () => madeFor("r1", PATH), String);
    r.pages().setPage(null);
    await settled();
    assert.equal(anyway().length, 0, "the question went as the page opened");
    await pointer(leaveRoom(), later());
    assert.match(r.words(), NAMED);
    await pointer(r.button("Stay"), later());

    forgetDmLink("r1");
    await pointer(leaveRoom(), later());
    await replaceDmLink("r1", async () => madeFor("r1", PATH), String);
    await settled();
    await pointer(anyway()[0]!, later());
    assert.match(r.words(), NAMED, "asked anew, and still here");
    assert.equal(r.asksToClose(), true);
    await pointer(anyway()[0]!, later());
    assert.equal(r.asksToClose(), false, "gone with the answer that knew of it");
  });

  test("of another room this tab left holds the page's reload in the room it is in now, and Leave room there asks nothing", async () => {
    const r = await linked();
    await pointer(r.button("I saved it"));
    await replaceDmLink("r2", async () => madeFor("r2", PATH), String);
    await r.draw(false, createElement(MenuPanel, { key: "menu", close() {} } as never));
    assert.deepEqual(r.holds(), [{ until: "go back to your other room and save its new DM link", place: true }]);
    await pointer(page.querySelector('[data-opener="menu-leave"]')!);
    assert.doesNotMatch(r.words(), /Leave anyway/);
    assert.equal(r.asksToClose(), true, "and the link is still there to go back to");
    forgetDmLink("r2");
    await settled();
    assert.deepEqual(r.holds(), []);
  });

  /** The module as another tab of the browser loads it, with links of its own, and all that the tabs say to each other. */
  async function otherTab(n: number) {
    const tab = (await import(`./newDmLink.ts?tab=${n}`)) as typeof import("./newDmLink.ts");
    const heard: string[] = [];
    const ear = new BroadcastChannel("raccoon.dmLink") as BroadcastChannel & { unref(): void };
    ear.unref();
    ear.onmessage = (e) => void heard.push(JSON.stringify((e as MessageEvent).data));
    const close = () => (ear.close(), ["r1", "r2"].forEach(tab.forgetDmLink));
    closing.push(close);
    return { ...tab, heard, close };
  }
  const LOST = "The DM link was replaced, but the new one did not reach this page. The old one no longer works. Replace it again for a new link.";
  const REPLACED = "The DM link was replaced again in another tab. The one made here no longer works.";

  test("goes once another tab of this browser replaces it again, which is told the room and a number, never the link, and a reason stands in its place", async () => {
    const r = await linked();
    await r.openPart("DM link");
    const other = await otherTab(1);
    await other.replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=secret"), String);
    await until(() => other.heard.includes('{"room":"r2","revision":2}'), "told of");
    assert.ok(r.words().includes("dm=new-key"), "another room's is no business of this one");
    await other.replaceDmLink("r1", async () => madeFor("r1", "/r/R1#dm=newest"), String);
    await until(() => r.words().includes(REPLACED), r.words());
    assert.ok(!r.words().includes("dm=new-key"));
    assert.doesNotMatch(other.heard.join(), /dm=/);
    other.close();
    assert.deepEqual([r.holds(), r.asksToClose(), r.button("Replace the DM link…").disabled], [[], false, false]);
  });

  test("goes once the server names a newer one, though no tab had word of it: in the room at once, and out of it as the tab comes to the front", async () => {
    const r = await linked();
    await r.openPart("DM link");
    await r.told();
    assert.ok(r.words().includes("dm=new-key"), "the newest stays");
    madeFor("r1", "lost on its way");
    await r.told();
    assert.ok(!r.words().includes("dm=new-key"));
    assert.ok(r.words().includes(REPLACED));
    forgetDmLink("r1");

    await replaceDmLink("r1", async () => madeFor("r1", PATH), String);
    await r.goHome();
    madeFor("r1", "lost on its way");
    assert.equal(r.asksToClose(), true);
    await toTheFront();
    assert.equal(r.asksToClose(), false);
    await r.comeBack();
    await r.openPart("DM link");
    assert.ok(r.words().includes(REPLACED), "why, once back in the room");
  });

  test("whose answer was lost says so once the server names a newer one, and keeps the error while it does not", async () => {
    const offline = new ApiError(0, "Could not reach the server. Check your connection.", "network", null);
    const r = await linked({ waits: true });
    await r.refuse(offline);
    await r.told();
    assert.ok(r.words().includes(offline.message) && !r.words().includes(LOST));
    madeFor("r1", "made after all");
    await r.told();
    assert.ok(r.words().includes(LOST) && !r.words().includes(offline.message), r.words());
    assert.deepEqual([r.holds(), r.asksToClose(), r.button("Replace the DM link…").disabled], [[], false, false]);
    leave();

    const early = await linked({ waits: true });
    madeFor("r1", "lost on its way");
    await early.told();
    assert.equal(early.asksToClose(), true, "its own answer may still come");
    await early.refuse(offline);
    assert.ok(early.words().includes(LOST), early.words());
  });

  test("asked for in vain names the other tab once that was handed one, and gives no advice that would end it, whatever comes first: the refusal, the server's word or the tab's", async () => {
    const ELSEWHERE_MADE = "The DM link was replaced in another tab. That one is the room's now.";
    const busy = new ApiError(503, "Server restarting.", undefined, null);
    const shown = (r: { words(): string }, words: string) => assert.deepEqual([r.words().includes(words), r.words().includes("Replace it again")], [true, words.includes("Replace it again")], r.words());
    for (const first of ["refusal", "server", "tab"] as const) {
      const r = await linked({ waits: true });
      const other = await otherTab(5);
      if (first !== "tab") await r.refuse(busy);
      // The other tab's answer is on its way as the server names its link.
      let answer = () => {};
      const made = other.replaceDmLink("r1", () => new Promise((done) => (answer = () => done({ path: "/r/R1#dm=theirs", revision: revisionOf("r1") }))), String);
      await settled();
      madeFor("r1", "/r/R1#dm=theirs");
      if (first === "server") {
        await r.told();
        shown(r, LOST);
      }
      answer();
      await made;
      other.forgetDmLink("r1");
      if (first === "tab") {
        await until(() => other.heard.some((word) => word.includes("revision")), "told of");
        await r.refuse(busy);
      }
      await until(() => r.words().includes(ELSEWHERE_MADE), `${first}: ${r.words()}`);
      await r.told();
      shown(r, ELSEWHERE_MADE);
      // A newer one that nobody was handed is this page's to replace after all, whatever a tab still says of an older one.
      madeFor("r1", "lost on its way");
      await r.told();
      shown(r, LOST);
      const said = other.heard.length;
      tabSays({ room: "r1", revision: 2 });
      await until(() => other.heard.length > said, "said");
      shown(r, LOST);
      other.close();
      leave();
      revisions.clear();
    }
  });

  test("asked for in vain is forgotten once this device was signed out, or the server went back to before it", async () => {
    for (const how of ["signed out", "restored"] as const) {
      revisions.set("r1", 5);
      const r = await linked({ waits: true });
      await r.refuse(new ApiError(503, "Server restarting.", undefined, null));
      assert.ok(r.words().includes("Server restarting."));
      if (how === "signed out") notDm.add("r1");
      else revisions.set("r1", 4);
      await r.told();
      assert.ok(!r.words().includes("Server restarting."), how);
      // Let in again after a co-DM replaced the link, whose new one is theirs.
      notDm.delete("r1");
      madeFor("r1", "/r/R1#dm=co-dm");
      madeFor("r1", "/r/R1#dm=co-dm");
      await r.told();
      assert.ok(!r.words().includes(LOST), how);
      leave();
    }
  });

  test("that the server no longer knows, since its database was restored, goes and blames no other tab", async () => {
    const r = await linked();
    await r.openPart("DM link");
    revisions.set("r1", 1);
    await r.told();
    assert.ok(r.words().includes("The server went back to an earlier copy of this room. The DM link made here no longer works."), r.words());
    assert.ok(!r.words().includes("dm=new-key"));
    // The next one counts from there, and stays.
    await replaceDmLink("r1", async () => madeFor("r1", "/r/R1#dm=next"), String);
    await r.told();
    assert.ok(r.words().includes("dm=next"));
  });

  test("goes as the room ends for this device, and one of a room the tab has left as it comes to the front, but not while the server can't be asked", async () => {
    for (const kind of ["revoked", "deleted"] as const) {
      const r = await linked();
      await r.draw(false);
      await replaceDmLink("r2", async () => madeFor("r2", PATH), String);
      await r.end(kind);
      assert.deepEqual(r.holds(), [{ until: "go back to your other room and save its new DM link", place: true }], kind);
      const answering = api.listDmDevices;
      notDm.add("r2");
      api.listDmDevices = () => Promise.reject(new ApiError(0, "Could not reach the server.", "network", null));
      await toTheFront();
      assert.equal(r.holds().length, 1, "not known is not gone");
      api.listDmDevices = answering;
      await toTheFront();
      assert.deepEqual([r.holds(), r.asksToClose()], [[], false], kind);
      leave();
      notDm.clear();
    }
  });

  const UNCONFIRMED = "The server can't confirm this link right now. It may have been replaced.";

  test("stays readable under a notice while another tab's claim renews this browser's sign-in, and can be saved though the server never answers", async (t) => {
    const r = await linked();
    await r.openPart("DM link");
    const answering = api.listDmDevices;
    const noSession = new ApiError(401, "This device is not signed in.", "no_session", null);
    api.listDmDevices = () => Promise.reject(noSession);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const later = async (ms: number) => {
      t.mock.timers.tick(ms);
      await settled();
    };
    await r.told();
    // The renewal's answer is late: two reads in a row are refused, and more.
    await later(250);
    await later(500);
    assert.ok(r.words().includes("dm=new-key") && r.words().includes(UNCONFIRMED), r.words());
    assert.deepEqual([r.holds().length, r.asksToClose()], [1, true]);
    api.listDmDevices = answering;
    await later(1_000);
    assert.ok(r.words().includes("dm=new-key") && !r.words().includes(UNCONFIRMED), r.words());

    // Not signed in for longer than any renewal takes: that is no end either. It is asked about again as the tab comes to the front, and by a press.
    for (const how of ["front", "press"]) {
      api.listDmDevices = () => Promise.reject(noSession);
      await r.told();
      for (const ms of [250, 500, 1_000, 2_000, 4_000]) await later(ms);
      assert.ok(r.words().includes("dm=new-key") && r.words().includes(UNCONFIRMED) && r.words().includes(noSession.message), r.words());
      api.listDmDevices = answering;
      if (how === "front") await toTheFront();
      else await pointer(r.button("Check again"), { at: performance.now() + 20 * PRESS_AGAIN_MS });
      await settled();
      assert.ok(r.words().includes("dm=new-key") && !r.words().includes(UNCONFIRMED) && !r.words().includes(noSession.message), `${how}: ${r.words()}`);
    }

    // The claim took the sign-in with it and its answer never came. Saved, the link holds nothing any more.
    api.listDmDevices = () => Promise.reject(noSession);
    await r.told();
    for (const ms of [250, 500, 1_000, 2_000, 4_000]) await later(ms);
    assert.ok(r.words().includes("dm=new-key") && r.words().includes(UNCONFIRMED), r.words());
    await pointer(r.button("I saved it"), { at: performance.now() + 40 * PRESS_AGAIN_MS });
    await settled();
    assert.ok(!r.words().includes(UNCONFIRMED), r.words());
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });

  test("stays beside a server older than this page, whose list names no number", async () => {
    await replaceDmLink("r2", async () => madeFor("r2", PATH), String);
    api.listDmDevices = (async () => ({ devices: [], invites: [] })) as unknown as typeof api.listDmDevices;
    lookAtDmLinks();
    await settled();
    assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2")], ["made", false]);
    forgetDmLink("r2");
  });

  test("ends only once two answers in a row say so, the second one asked for after the first", async () => {
    await replaceDmLink("r2", async () => madeFor("r2", PATH), String);
    const answers: ((revision: number | null) => void)[] = [];
    api.listDmDevices = () => new Promise((done, fail) => answers.push((revision) => (revision === null ? fail(new ApiError(403, "No.", "no_access", null)) : done({ devices: [], invites: [], revision }))));
    for (const against of [1, 3, null]) {
      lookAtDmLinks();
      answers.shift()!(against);
      await settled();
      assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2"), answers.length], ["made", true, 1], `${against}`);
      answers.shift()!(2);
      await settled();
      assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2")], ["made", false], `${against}`);
    }
    lookAtDmLinks();
    answers.shift()!(3);
    await settled();
    answers.shift()!(3);
    await settled();
    assert.deepEqual(newDmLinkOf("r2"), { at: "refused", why: REPLACED });
    forgetDmLink("r2");
  });

  test("stays readable through another tab's word of a higher number from before a restore, which the server then does not bear out", async () => {
    await replaceDmLink("r2", async () => madeFor("r2", PATH), String);
    let answer = () => {};
    const answering = api.listDmDevices;
    api.listDmDevices = (roomId) => new Promise((done) => (answer = () => done(answering(roomId))));
    tabSays({ room: "r2", revision: 9 });
    await until(() => isDmLinkInDoubt("r2"), "told of");
    assert.deepEqual(newDmLinkOf("r2"), { at: "made", path: PATH, revision: 2 });
    answer();
    await settled();
    assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2")], ["made", false]);
    forgetDmLink("r2");
  });

  test("made after a restore stays where a list from before it comes late, which names a higher number", async () => {
    revisions.set("r2", 8);
    const answering = api.listDmDevices;
    let late = () => {};
    api.listDmDevices = () => new Promise((done) => (late = () => done({ devices: [], invites: [], revision: 8 })));
    void readDmDevices("r2");
    api.listDmDevices = answering;
    revisions.set("r2", 5);
    await replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=after"), String);
    late();
    await settled();
    assert.deepEqual([newDmLinkOf("r2"), isDmLinkInDoubt("r2")], [{ at: "made", path: "/r/R2#dm=after", revision: 6 }, false]);
    forgetDmLink("r2");
  });

  test("that comes after word of another tab's newer one is marked, though the server can't be asked", async () => {
    const other = await otherTab(6);
    let answer = (_made: { path: string; revision: number }) => {};
    const mine = replaceDmLink("r2", () => new Promise((done) => (answer = done)), String);
    await settled();
    const first = madeFor("r2", "/r/R2#dm=first");
    await other.replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=second"), String);
    await until(() => other.heard.includes('{"room":"r2","revision":3}'), "told of");
    await settled();
    const answering = api.listDmDevices;
    api.listDmDevices = () => Promise.reject(new ApiError(0, "Could not reach the server.", "network", null));
    answer(first);
    await mine;
    await settled();
    assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2")], ["made", true]);
    // The next one is a link of its own, and no doubt of this one falls on it.
    forgetDmLink("r2");
    api.listDmDevices = answering;
    const next = replaceDmLink("r2", async () => {
      api.listDmDevices = () => Promise.reject(new ApiError(0, "Could not reach the server.", "network", null));
      return madeFor("r2", "/r/R2#dm=third");
    }, String);
    await next;
    await settled();
    assert.deepEqual([newDmLinkOf("r2")?.at, isDmLinkInDoubt("r2")], ["made", false]);
    api.listDmDevices = answering;
    forgetDmLink("r2");
    other.close();
  });

  test("the server's word of a lost one is asked for again where another tab's word of an older one came meanwhile", async () => {
    const other = await otherTab(7);
    await replaceDmLink("r2", () => Promise.reject(new Error("refused")), () => "refused");
    const answering = api.listDmDevices;
    let answer = () => {};
    madeFor("r2", "/r/R2#dm=theirs");
    api.listDmDevices = () => new Promise((done) => (answer = () => done({ devices: [], invites: [], revision: 3 })));
    lookAtDmLinks();
    api.listDmDevices = answering;
    tabSays({ room: "r2", revision: 2 });
    await until(() => JSON.stringify(newDmLinkOf("r2")).includes("in another tab"), "told of");
    madeFor("r2", "lost on its way");
    answer();
    await settled();
    assert.deepEqual(newDmLinkOf("r2"), { at: "refused", why: LOST, before: 3 });
    forgetDmLink("r2");
    other.close();
  });

  test("still asked for waits for its own answer where the list is refused meanwhile, and the answer says why", async () => {
    const r = await linked({ waits: true });
    notDm.add("r1");
    await r.told();
    assert.equal(r.asksToClose(), true);
    await r.refuse(new ApiError(403, "No.", "no_access", null));
    assert.ok(r.words().includes("Only a DM device can do that. This device may have been signed out."), r.words());
    assert.equal(r.asksToClose(), false);
  });

  test("stays where a list asked for before it, about the link it follows, comes late", async () => {
    await replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=first"), String);
    const answering = api.listDmDevices;
    let late = () => {};
    api.listDmDevices = () => new Promise((done) => (late = () => done({ devices: [], invites: [], revision: 1 })));
    lookAtDmLinks();
    api.listDmDevices = answering;
    forgetDmLink("r2");
    await replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=second"), String);
    late();
    await settled();
    assert.deepEqual(newDmLinkOf("r2"), { at: "made", path: "/r/R2#dm=second", revision: 3 });
    forgetDmLink("r2");
  });

  test("is no business of a view as a player over the room, which asks the server for no list", async () => {
    const r = await linked();
    await r.draw(false);
    const before = r.lists();
    await r.viewAs();
    assert.equal(r.lists(), before);
  });

  const ELSEWHERE = "Off until the new DM link in another tab of this browser is saved. Signing this device out would lose it.";

  test("keeps this device from being signed out in the browser's other tabs too, a question open there included, until it is saved", async () => {
    const r = await linked({ waits: true });
    await r.refuse();
    await r.openPart("DM devices");
    const row = (i = 0) => page.querySelectorAll("li")[i]!;
    const says = (i = 0) => row(i).querySelectorAll("p").filter((line) => line.textContent === ELSEWHERE).length;
    const other = await otherTab(2);
    let later = 3;
    const press = (on: PageElement) => pointer(on, { at: performance.now() + (later += 3) * PRESS_AGAIN_MS });
    const red = (i = 0) => row(i).querySelectorAll("button").at(-1)!;
    await other.replaceDmLink("r2", async () => madeFor("r2", "/r/R2#dm=theirs"), String);
    await until(() => other.heard.length >= 2, "told of");
    assert.equal(says(), 0, "another room's link is not lost by it");
    await press(row().querySelector("button")!);

    // From the confirm on, before the server answers.
    let answer = () => {};
    const made = other.replaceDmLink("r1", () => new Promise((done) => (answer = () => done(madeFor("r1", "/r/R1#dm=theirs")))), String);
    // The press of the same moment, before this page has word of it.
    await press(red());
    assert.equal(page.querySelectorAll("li").length, 2, "still signed in");
    await until(() => says() === 1, "the reason, over the two buttons or under the row");
    answer();
    await made;
    await settled();
    assert.equal(says(), 1);
    assert.equal(row().querySelector("button")!.getAttribute("aria-disabled"), "true");
    assert.equal(says(1), 0);
    await press(row(1).querySelector("button")!);
    await press(red(1));
    assert.equal(page.querySelectorAll("li").length, 1, "another device goes all the same");
    other.forgetDmLink("r1");
    await until(() => says() === 0, "on again");
    await press(row().querySelector("button")!);
    await press(red());
    await until(() => page.body.textContent.includes("No DM devices."), "and then it goes as asked");
    other.close();
  });

  test("kept by another tab from before this one opened Members shows there", async () => {
    const r = await linked();
    await pointer(r.button("I saved it"));
    await r.draw(false);
    let letGo = () => {};
    void navigator.locks.request("raccoon.dmLink.r1", { mode: "shared" }, () => new Promise<void>((done) => (letGo = done)));
    await r.draw(true);
    await r.openPart("DM devices");
    await until(() => r.words().includes(ELSEWHERE), r.words());
    // That tab had left the room, so nothing tells of its end but the locks.
    letGo();
    await settled();
    assert.ok(r.words().includes(ELSEWHERE));
    await toTheFront();
    await until(() => !r.words().includes(ELSEWHERE), "on again as the page comes to the front");
  });

  test("waits for a sign-out of this device that is under way in another tab, and is then refused with nothing made", async () => {
    const other = await otherTab(3);
    let out = () => {};
    const signedOut = other.signOutUnlessDmLink("r1", () => new Promise<void>((done) => (out = () => (notDm.add("r1"), done()))));
    await settled();
    let sent = 0;
    const asks = replaceDmLink("r1", async () => (sent++, madeFor("r1", PATH)), () => "refused");
    await settled();
    assert.equal(sent, 0);
    out();
    await signedOut;
    assert.deepEqual([await asks, sent, newDmLinkOf("r1")?.at], [false, 0, "refused"]);
    forgetDmLink("r1");
    other.close();
  });

  test("over plain HTTP, where a browser has no locks, is made and kept the same, and another tab can sign this device out", async () => {
    const browser = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    try {
      const r = await linked();
      assert.ok(r.words().includes("dm=new-key"));
      const other = await otherTab(4);
      let went = 0;
      await other.signOutUnlessDmLink("r1", async () => void went++);
      assert.equal(went, 1);
      other.close();
    } finally {
      Object.defineProperty(globalThis, "navigator", browser);
    }
  });

  test("goes as the tab comes back to a room that is gone", async () => {
    const r = await linked();
    await r.goHome();
    notDm.add("r1");
    assert.equal(r.asksToClose(), true);
    api.getMe = () => Promise.reject(new ApiError(403, "No.", "no_access", null));
    api.getRoom = () => Promise.reject(new ApiError(404, "Not found.", "room_not_found", null));
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(RoomRoute, { roomId: "r1", link: null }));
    await settled();
    assert.equal(r.asksToClose(), false);
    root.unmount();
    at.remove();
  });

  test("goes with the DM's seat, so it holds nothing for a player who can't save it", async () => {
    const r = await linked();
    await r.draw(false);
    await r.demote();
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });
});
