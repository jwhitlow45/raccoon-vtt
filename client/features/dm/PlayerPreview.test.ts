import "../../components/testing/register.ts";
import { fakeWindow, page, PageEvent, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { PREVIEW_IDS } from "#shared/protocol.ts";
import { member, room, scene, token } from "#shared/testutil.ts";
import { tower, TOWER, UPPER } from "../floors/testing.ts";
import type { ViewAsTarget } from "./viewAs.tsx";

/*
 * The three previews over their own sockets
 * (docs/design/design-v1-audience-previews.md 3, 4 and 7): what each asks
 * the server for, whose copy its page draws, and what the DM reads while
 * it loads, when it cannot, and when it ends after it loaded.
 */

const wrote: string[] = [];
const went: string[] = [];
const storage = { getItem: () => null, setItem: (k: string) => void wrote.push(k), removeItem: (k: string) => void wrote.push(k) };
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage, fetch: async (url: unknown) => (went.push(String(url)), new Response("{}")) });
Object.assign(globalThis, { location: { protocol: "https:", host: "vtt.example" }, ResizeObserver: class { observe() {} disconnect() {} } });
const { history } = fakeWindow;
// What floats keeps a history entry of its own, for the page's own address (lib/backClose.ts).
for (const name of ["pushState", "replaceState"] as const) {
  const own = history[name].bind(history);
  Object.assign(history, { [name]: (state: unknown, _title?: string, url?: string) => (url !== undefined && went.push(url), own(state)) });
}

class Socket {
  static all: Socket[] = [];
  readyState = 0;
  sent: { t: string; [key: string]: unknown }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    Socket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as { t: string });
  }
  close(code = 1000): void {
    this.end(code);
  }
  end(code: number, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}
(globalThis as Record<string, unknown>)["WebSocket"] = Socket;

/** What the page inside a preview was given, and the board's size as it drew. */
type Drawn = { page: "room" | "tv"; props: Record<string, unknown>; kind: string | undefined; under: ReadonlySet<unknown> | undefined; tokens: string[]; sceneId: string | null; xcard: unknown; actions: { dispatch(op: unknown): void }; board: number };
const drawn: Drawn[] = [];
(globalThis as Record<string, unknown>)["previewDrawn"] = drawn;
const stand = (name: string, which: string, from: string) =>
  `import { createElement } from "react"; import { useRoomActions, useRoomView } from "${from}state/view.ts"; import { usePreview } from "${from}features/dm/previewContext.ts"; import { boardScale } from "${from}lib/boardScale.ts";
export function ${name}(props) { const tokens = Object.keys(useRoomView((s) => s.view)?.tokens ?? {}); const sceneId = useRoomView((s) => s.sceneId); const xcard = useRoomView((s) => s.xcard); globalThis.previewDrawn.push({ page: "${which}", props, kind: usePreview()?.kind, under: usePreview()?.under, tokens, sceneId, xcard, actions: useRoomActions(), board: boardScale() }); return createElement("main", null, "${which}"); }`;
registerHooks({
  load(url, context, next) {
    if (url.endsWith("/pages/Room.tsx")) return { format: "module", shortCircuit: true, source: stand("Room", "room", "../") };
    if (url.endsWith("/display/DisplayRoom.tsx")) return { format: "module", shortCircuit: true, source: stand("DisplayScreen", "tv", "../../") };
    return next(url, context);
  },
});

const { accentFor, boardAccentVars } = await import("../../lib/accent.ts");
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { boardScale, setBoardInterfaceScale } = await import("../../lib/boardScale.ts");
const { useBackClose } = await import("../../lib/backClose.ts");
const { ESCAPE_FIRST } = await import("../../lib/escapeFirst.ts");
const { preloadLazies } = await import("../../lib/retryableLazy.ts");
const { viewAsSlot } = await import("./viewAs.tsx");
const { ViewAsHost } = await import("./PlayerPreview.tsx");
// As a DM's room does once its connection is up, so the TV's page is here before it is asked for.
preloadLazies("dm", { online: () => true, onceOnline: () => {} });
await new Promise((resolve) => setTimeout(resolve, 0));

/** The room as the server holds it: a token players see and one only the DM does. */
function table(): RoomState {
  const state = room({ tokens: { seen: token("seen"), secret: token("secret", { visibility: "dm" }) } });
  state.members = { dm1: member("dm1", "dm"), p1: { ...member("p1"), name: "Ana" } };
  state.scenes.s1 = scene("s1", { name: "Crypt of Bones" });
  return state;
}

/** What a test left open. */
const ends = new Set<() => Promise<void>>();
afterEach(async () => {
  for (const end of ends) await end();
  ends.clear();
  setBoardInterfaceScale(1);
});

async function open(target: ViewAsTarget, state: RoomState = table()) {
  Socket.all = [];
  drawn.length = 0;
  wrote.length = 0;
  went.length = 0;
  const start = state.meta.playerSceneId!;
  const dm = createRoomStore({ roomId: "ROOM", you: { memberId: "dm1", role: "dm" } });
  dm.applySnapshot({ t: "snapshot", seq: 1, state, you: { memberId: "dm1", role: "dm", sceneId: start }, watermark: 0 } as never);
  const scope = new RoomScope();
  const viewAs = scope.get(viewAsSlot);
  viewAs.open(target);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: dm.store, actions: {} as never, ui: dm.ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope, children: createElement(ViewAsHost) }) }));
  await settled();
  const end = async () => {
    if (!ends.delete(end)) return;
    root.unmount();
    await settled();
    at.remove();
  };
  ends.add(end);
  const socket = () => Socket.all.at(-1)!;
  /** What the server or the previewed page does, and all it leads to. */
  const act = async (run: () => void) => {
    run();
    await settled();
  };
  /** The server's answer: this audience's own projection of the room. */
  const answer = () => {
    const id = target.kind === "member" ? target.memberId : PREVIEW_IDS[target.kind];
    return act(() => {
      socket().readyState = 1;
      socket().onopen?.();
      const you = { memberId: id, role: "player" as const, sceneId: start };
      const sent = projectState(state, { memberId: id, role: "player" }, { sceneId: start });
      socket().onmessage?.({ data: JSON.stringify({ t: "snapshot", seq: 1, state: sent, you, watermark: 0 }) });
    });
  };
  const button = (words: string) => page.querySelectorAll("button").find((b) => b.textContent === words);
  const press = (words: string) => pointer(button(words) ?? assert.fail(`no "${words}" in: ${page.body.textContent}`));
  return { dm, scope, viewAs, socket, act, answer, button, press, end, text: () => page.body.textContent, dialog: () => page.querySelector("dialog") };
}

const opener = {} as HTMLElement;
const PARTY: ViewAsTarget = { kind: "party", returnFocus: opener };
const TV: ViewAsTarget = { kind: "tv", returnFocus: opener };
const ANA: ViewAsTarget = { kind: "member", memberId: "p1", name: "Ana", returnFocus: opener };

describe("each preview over its own socket", () => {
  test("asks for its own audience, and draws what the server sent for it, never the DM's copy", async () => {
    for (const [target, query, which] of [
      [PARTY, "?room=ROOM&preview=party", "room"],
      [TV, "?room=ROOM&preview=tv", "tv"],
      [ANA, "?room=ROOM&as=p1", "room"],
    ] as const) {
      const p = await open(target);
      assert.equal(new URL(p.socket().url).search, query);
      assert.equal(drawn.length, 0, "nothing draws before the server answers");
      await p.answer();
      const last = drawn.at(-1)!;
      assert.deepEqual([last.page, last.kind, last.tokens], [which, target.kind, ["seen"]]);
      await p.end();
    }
  });

  test("the banner names the scene players are on, by its name now, and a refused action says it is read-only", async () => {
    const p = await open(PARTY);
    await p.answer();
    assert.equal(p.dialog()?.getAttribute("aria-label"), "Viewing as the party");
    assert.ok(p.text().includes("Viewing as the party on Crypt of Bones. What every player sees without a character of their own. Nothing here is saved."), p.text());
    await p.act(() => drawn.at(-1)!.actions.dispatch({ t: "token.move", tokenId: "seen", x: 1, y: 1 }));
    assert.ok(p.text().includes("Read-only: nothing you do here is saved."), p.text());
    assert.deepEqual(p.socket().sent.filter((m) => m.t !== "hello"), [], "and sends nothing");
  });

  test("the banner names no scene the audience was not sent: none while it loads, and a blackout in place of the next scene", async () => {
    for (const [target, name] of [[PARTY, "the party"], [TV, "the TV"]] as const) {
      const state = table();
      state.meta.view.blackout = true;
      const p = await open(target, state);
      assert.ok(p.text().includes(`Viewing as ${name}. Nothing here is saved.`), p.text());
      await p.answer();
      assert.ok(p.text().includes(`Viewing as ${name}. The players' screens are black. Nothing here is saved.`), p.text());
      assert.equal(p.text().includes("Crypt"), false, p.text());
      await p.end();
    }
  });

  test("the party's banner says so where each player sees through their own creatures", async () => {
    const state = table();
    state.scenes.s1 = scene("s1", { name: "Crypt of Bones", vision: { on: true, light: "dark", perPlayer: true } });
    const p = await open(PARTY, state);
    await p.answer();
    assert.ok(p.text().includes("Viewing as the party on Crypt of Bones. What every player sees. Here each also sees through their own creatures. Nothing here is saved."), p.text());
  });

  test("the TV's page gets the preview's rules and the TV's own floor following", async () => {
    const p = await open(TV);
    await p.answer();
    const { kind, under, props } = drawn.at(-1)!;
    assert.deepEqual([kind, under, props["roomId"], typeof props["followDm"]], ["tv", new Set(), "ROOM", "function"]);
    assert.ok(p.text().includes("Viewing as the TV on Crypt of Bones. Framed for this screen, not the TV's. Nothing here is saved."), p.text());
    const scope = page.querySelector("[data-preview-tv]")!.children[0]!.style;
    for (const [name, value] of Object.entries(boardAccentVars(accentFor(null, "dark")))) assert.equal(scope[name], value, `${name} is the crest's, never the DM's`);
  });
});

test("a player's X-card is the DM's own to show, over the preview, so neither page takes one", async () => {
  for (const target of [TV, PARTY]) {
    const p = await open(target);
    await p.answer();
    await p.act(() => p.socket().onmessage?.({ data: JSON.stringify({ t: "xcard", at: "2026-11-03T20:00:00.000Z" }) }));
    assert.equal(drawn.at(-1)!.xcard, undefined, target.kind);
    await p.end();
  }
});

describe("the floor each shows", () => {
  test("the TV's is the one the party stands on, and the party's is the start floor, though both are answered as a player", async () => {
    const state = tower();
    for (const hero of Object.values(state.tokens)) hero.sceneId = UPPER;
    for (const [target, floor] of [
      [TV, UPPER],
      [PARTY, TOWER],
    ] as const) {
      const p = await open(target, state);
      await p.answer();
      assert.equal(drawn.at(-1)!.sceneId, floor, target.kind);
      await p.end();
    }
  });
});

describe("the board's text size under View as the TV", () => {
  test("is a new TV's for this window from the first thing drawn and the DM's again on Exit, also after a change made meanwhile", async (t) => {
    t.after(() => Object.assign(fakeWindow, { innerHeight: 800 }));
    setBoardInterfaceScale(2);
    const p = await open(TV);
    assert.equal(boardScale(), 1.15, "800 px tall");
    await p.answer();
    assert.deepEqual(drawn.map((d) => d.board), drawn.map(() => 1.15));
    setBoardInterfaceScale(1.3);
    assert.equal(boardScale(), 1.15, "held");
    await p.act(() => {
      Object.assign(fakeWindow, { innerHeight: 1080 });
      for (const { fn } of [...fakeWindow.listeners.get("resize")!]) fn(new PageEvent("resize"));
    });
    assert.equal(boardScale(), 1.5, "as a TV follows its window");
    await p.press("Exit");
    assert.equal(p.viewAs.store.getState().target, null);
    assert.equal(boardScale(), 1.3);
  });

  test("comes back too from one that never loaded, and the party's view leaves it alone", async () => {
    setBoardInterfaceScale(2);
    const tv = await open(TV);
    await tv.act(() => tv.socket().end(1006));
    assert.ok(tv.text().includes("Could not load what the TV shows."), tv.text());
    await tv.press("Exit");
    assert.equal(boardScale(), 2);
    const party = await open(PARTY);
    await party.answer();
    assert.equal(boardScale(), 2);
  });
});

describe("Back on a phone", () => {
  const goBack = async () => {
    history.back();
    await settled();
  };
  /** A sheet open over a room, the DM's own under a preview or one of the previewed page's over it. */
  const sheet = async (scope = new RoomScope()) => {
    const closed = { times: 0 };
    function Sheet() {
      useBackClose(true, () => void closed.times++, "room");
      return null;
    }
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(RoomScopeProvider, { scope, children: createElement(Sheet) }));
    await settled();
    ends.add(async () => {
      root.unmount();
      await settled();
      at.remove();
    });
    return closed;
  };
  const endAll = async () => {
    for (const end of ends) await end();
    ends.clear();
  };

  test("leaves a preview of each kind, waiting, failed or loaded, and only the next Back closes the sheet under it", async () => {
    for (const target of [ANA, PARTY, TV]) {
      for (const shows of ["waiting", "failed", "loaded"]) {
        const under = await sheet();
        const p = await open(target);
        if (shows === "failed") await p.act(() => p.socket().end(1006));
        if (shows === "loaded") await p.answer();
        const at = `${target.kind}, ${shows}`;
        await goBack();
        assert.deepEqual([p.viewAs.store.getState().target === null, p.dialog() === null, under.times], [true, true, 0], at);
        await goBack();
        assert.equal(under.times, 1, at);
        await endAll();
        assert.deepEqual([history.state, went], [null, []], `${at}: the room's own entry is left, and nowhere gone`);
      }
    }
  });

  test("leaves it before a sheet of the DM's own page that comes up under it, as the side panel does when a tablet turns upright", async () => {
    for (const target of [ANA, TV]) {
      const p = await open(target);
      await p.answer();
      const own = await sheet(p.scope);
      await goBack();
      assert.deepEqual([p.viewAs.store.getState().target, own.times], [null, 0], target.kind);
      await goBack();
      assert.equal(own.times, 1, "the next one closes the sheet");
      await endAll();
    }
  });

  test("closes the previewed page's own sheet before the preview", async () => {
    const p = await open(PARTY);
    await p.answer();
    const over = await sheet();
    await goBack();
    assert.deepEqual([over.times, p.viewAs.store.getState().target?.kind], [1, "party"]);
    await endAll();
  });

  test("and Exit takes the preview's entry off again, so the next Back is the sheet's", async () => {
    const under = await sheet();
    const p = await open(TV);
    await p.answer();
    await p.press("Exit");
    assert.equal(under.times, 0);
    await goBack();
    assert.equal(under.times, 1);
    await endAll();
    assert.equal(history.state, null);
  });
});

describe("Escape with a panel's sheet open in the previewed page", () => {
  /** The party's page with a panel's sheet open in it, and a press of Escape that says whether it left. */
  async function sheeted(modal = false, target = PARTY) {
    const p = await open(target);
    await p.answer();
    const sheet = page.createElement("dialog") as ReturnType<typeof page.createElement> & { close(): void };
    sheet.setAttribute("data-rvtt-sheet", "");
    sheet.setAttribute("open", "");
    if (modal) sheet.setAttribute("aria-modal", "true");
    const field = page.createElement("button");
    sheet.appendChild(field);
    p.dialog()!.appendChild(sheet);
    /** The key alone, without the cancel a browser sends the topmost modal after it: with a sheet open Chrome sends none. */
    const press = async (init: Record<string, unknown> = {}, from = field) => {
      const e = new PageEvent("keydown", { key: "Escape", isComposing: false, keyCode: 27, ...init });
      if (init["used"]) e.preventDefault();
      from.dispatchEvent(e);
      await settled();
      return p.viewAs.store.getState().target === null;
    };
    return { ...p, sheet, field, press };
  }

  test("leaves the preview, which the browser would not ask", async () => {
    const p = await sheeted();
    assert.equal(await p.press(), true);
  });

  test("and with the DM's own panel come up as a sheet under the preview, as when the window narrows", async () => {
    const p = await sheeted();
    p.sheet.close();
    const own = page.createElement("dialog");
    own.setAttribute("data-rvtt-sheet", "");
    own.setAttribute("open", "");
    page.body.appendChild(own);
    assert.equal(await p.press(), true);
    page.body.removeChild(own);
  });

  test("but not while the page has a use for the key, an open question or the TV's menu, wherever the focus is and however late the page came to listen", async () => {
    for (const target of [PARTY, TV]) {
      const p = await sheeted(false, target);
      let asks = 2;
      // On the window, as the room's own handler and the TV's page listen.
      const answers = (e: { defaultPrevented: boolean; preventDefault(): void }) => {
        if (asks === 0 || e.defaultPrevented) return;
        asks--;
        e.preventDefault();
      };
      fakeWindow.addEventListener("keydown", answers as never);
      assert.deepEqual([await p.press(), await p.press({}, p.button("Exit")!)], [false, false], "from the page and from the banner");
      assert.equal(asks, 0, "each press answered one");
      assert.equal(await p.press(), true, "the next one leaves");
      fakeWindow.removeEventListener("keydown", answers as never);
      await p.end();
    }
  });

  test("but not a key that something else used, an input method's or another key, nor with the sheet closed, when the browser asks", async () => {
    const p = await sheeted();
    assert.deepEqual([await p.press({ used: true }), await p.press({ isComposing: true }), await p.press({ key: "a" })], [false, false, false]);
    p.sheet.close();
    assert.equal(await p.press(), false);
  });

  test("nor with that sheet over the whole screen, which closes itself", async () => {
    assert.equal(await (await sheeted(true)).press(), false);
  });

  test("nor while something in the sheet has asked and waits for its answer", async () => {
    const p = await sheeted();
    p.field.setAttribute(ESCAPE_FIRST, "");
    assert.equal(await p.press(), false);
  });

  test("nor under a dialog of the DM's over the preview", async () => {
    const p = await sheeted();
    const card = page.createElement("dialog");
    card.setAttribute("aria-modal", "true");
    page.body.appendChild(card);
    assert.equal(await p.press(), false, "an X-card takes it");
    page.body.removeChild(card);
  });
});

describe("a preview that ends", () => {
  test("before or after it loaded, it says it could not load and Try again asks anew, with nothing stored and nowhere gone", async () => {
    for (const [target, failed] of [
      [TV, "Could not load what the TV shows."],
      [PARTY, "Could not load what the party sees."],
    ] as const) {
      for (const loaded of [false, true]) {
        const p = await open(target);
        if (loaded) await p.answer();
        // 4001: the server turned the session away, which on a real TV signs the display out.
        await p.act(() => p.socket().end(4001, "removed"));
        assert.ok(p.text().includes(failed), `${target.kind}, loaded ${loaded}: ${p.text()}`);
        assert.equal(page.querySelector("main"), null, "the page is gone");
        assert.ok(p.button("Exit"));
        assert.equal(Socket.all.length, 1, "it does not try by itself");
        await p.press("Try again");
        assert.equal(Socket.all.length, 2);
        await p.answer();
        assert.ok(page.querySelector("main"));
        assert.deepEqual([wrote, went], [[], []]);
        await p.end();
      }
    }
  });
});
