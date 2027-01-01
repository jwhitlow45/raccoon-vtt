import { fakeWindow, page, PageElement, PageEvent, place, pointer, settled, type PageNode } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";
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
const { forgetDmLink, NewDmLinkHold, replaceDmLink } = await import("./newDmLink.ts");
const { PreviewContext } = await import("./previewContext.ts");
const { default: MenuPanel } = await import("../../panels/MenuPanel.tsx");
const { menuPageSlot } = await import("../../panels/menuPage.ts");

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
  async function linked(options: { /** The server's answer waits for `answer` or `refuse`. */ waits?: true } = {}) {
    let asked = 0;
    let devices = ["laptop", "tablet"];
    let answer = () => {};
    let refuse = () => {};
    api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
    api.listDmDevices = async () => ({ devices: devices.map((sessionId, i) => ({ sessionId, memberId: "dm1", device: sessionId, lastSeenAt: new Date().toISOString(), online: true, current: i === 0 })), invites: [] });
    api.revokeDmDevice = async () => void (devices = devices.slice(1));
    api.replaceDmLink = (() =>
      new Promise((done, fail) => {
        asked++;
        answer = () => {
          devices = devices.slice(0, 1);
          done({ dmLink: PATH, revision: 1 });
        };
        refuse = () => fail(new Error("refused"));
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
    const demote = async () => {
      now.source.applySnapshot({ t: "snapshot", seq: 2, state: room(), you: { memberId: DM.memberId, role: "player", sceneId: "s1" }, watermark: 0 } as never);
      await settled();
    };
    const then = async (run: () => void) => {
      run();
      await settled();
    };
    return { draw, openPart, viewAs, answer: () => then(answer), refuse: () => then(refuse), goHome, comeBack, button, demote, asked: () => asked, asksToClose, ui: () => now.source.ui, pages: () => now.scope.get(menuPageSlot), holds: () => now.source.ui.reloadHolds(), words: () => at.root.textContent };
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
    const ask = async () => (asks++, { path: PATH, revision: 1 });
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
    await pointer(r.button("I saved it"));
    assert.equal(says(0), 0);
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
    await replaceDmLink("r1", async () => ({ path: PATH, revision: 1 }), String);
    r.pages().setPage(null);
    await settled();
    assert.equal(anyway().length, 0, "the question went as the page opened");
    await pointer(leaveRoom(), later());
    assert.match(r.words(), NAMED);
    await pointer(r.button("Stay"), later());

    forgetDmLink("r1");
    await pointer(leaveRoom(), later());
    await replaceDmLink("r1", async () => ({ path: PATH, revision: 1 }), String);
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
    await replaceDmLink("r2", async () => ({ path: PATH, revision: 1 }), String);
    await r.draw(false, createElement(MenuPanel, { key: "menu", close() {} } as never));
    assert.deepEqual(r.holds(), [{ until: "go back to your other room and save its new DM link", place: true }]);
    await pointer(page.querySelector('[data-opener="menu-leave"]')!);
    assert.doesNotMatch(r.words(), /Leave anyway/);
    assert.equal(r.asksToClose(), true, "and the link is still there to go back to");
    forgetDmLink("r2");
    await settled();
    assert.deepEqual(r.holds(), []);
  });

  test("goes once another tab of this browser replaces it again, which is told the room and a number, never the link, and a reason stands in its place", async () => {
    const r = await linked();
    await r.openPart("DM link");
    // As another tab loads it, with links of its own.
    const other = (await import(`./newDmLink.ts?tab=${"2"}`)) as typeof import("./newDmLink.ts");
    const heard: unknown[] = [];
    const ear = new BroadcastChannel("raccoon.dmLink");
    const told = () => new Promise<void>((done) => (ear.onmessage = (e) => (heard.push((e as MessageEvent).data), done())));
    let next = told();
    await other.replaceDmLink("r2", async () => ({ path: "/r/R2#dm=secret", revision: 9 }), String);
    await next;
    await settled();
    assert.ok(r.words().includes("dm=new-key"), "another room's is no business of this one");
    next = told();
    await other.replaceDmLink("r1", async () => ({ path: "/r/R1#dm=newest", revision: 2 }), String);
    await next;
    await settled();
    // One this tab has asked for and not had yet is the newer.
    let answer = (_made: { path: string; revision: number }) => {};
    const mine = replaceDmLink("r3", () => new Promise((done) => (answer = done)), String);
    next = told();
    await other.replaceDmLink("r3", async () => ({ path: "/r/R3#dm=older", revision: 4 }), String);
    await next;
    await settled();
    for (const room of ["r1", "r2", "r3"]) other.forgetDmLink(room);
    next = told();
    answer({ path: "/r/R3#dm=newer", revision: 5 });
    await Promise.all([mine, next]);
    assert.equal(r.asksToClose(), true, "held until it is saved");
    forgetDmLink("r3");
    await settled();
    ear.close();
    assert.deepEqual(heard, [{ room: "r2", revision: 9 }, { room: "r1", revision: 2 }, { room: "r3", revision: 4 }, { room: "r3", revision: 5 }]);
    assert.ok(!r.words().includes("dm=new-key"));
    assert.ok(r.words().includes("The DM link was replaced again in another tab. The one made here no longer works."), r.words());
    assert.deepEqual([r.holds(), r.asksToClose(), r.button("Replace the DM link…").disabled], [[], false, false]);
  });

  test("goes with the DM's seat, so it holds nothing for a player who can't save it", async () => {
    const r = await linked();
    await r.draw(false);
    await r.demote();
    assert.deepEqual([r.holds(), r.asksToClose()], [[], false]);
  });
});
