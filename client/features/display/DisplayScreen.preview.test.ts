import "../../components/testing/register.ts";
import { fakeWindow, page, PageElement, PageEvent, place, pointer, press, settled, type PageNode } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Handout } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { PREVIEW_IDS } from "#shared/protocol.ts";
import { entry, room, scene, token } from "#shared/testutil.ts";
import { BANNER_DELAY_MS } from "../../lib/connection.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

/*
 * The TV's page inside the DM's own ("View as the TV",
 * docs/design/design-v1-audience-previews.md 6 to 8). The DM's browser may
 * hold a real TV's session and choices, so under a PreviewContext nothing on
 * the page may act on them: every control is pressed here with the network,
 * the address, the storage and the device's settings watched. The same
 * page on its own is drawn too, so each watch is seen to work.
 */

type Did = { fetch: string[]; address: string[]; wrote: string[]; read: string[]; applied: string[]; wakeLock: number; sound: number; voices: string[]; loads?: boolean | undefined };
const did = ((globalThis as Record<string, unknown>)["tvDid"] = { fetch: [], address: [], wrote: [], read: [], applied: [], wakeLock: 0, sound: 0, voices: [] } satisfies Did) as Did;
const kept = new Map<string, string>();
const storage = {
  getItem: (k: string) => (did.read.push(k), kept.get(k) ?? null),
  setItem: (k: string, v: string) => void (did.wrote.push(k), kept.set(k, v)),
  removeItem: (k: string) => void (did.wrote.push(k), kept.delete(k)),
};
Object.assign(globalThis, {
  localStorage: storage,
  sessionStorage: storage,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  fetch: (url: unknown) => {
    did.fetch.push(String(url));
    return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  },
});
Object.assign(fakeWindow, { location: { pathname: "/r/ROOM", search: "", hash: "", replace: (url: string) => void did.address.push(url), assign: (url: string) => void did.address.push(url) } });
Object.assign(globalThis, { location: (fakeWindow as unknown as { location: unknown }).location, history: fakeWindow.history });
const went = (_state: unknown, _title?: string, url?: string) => void (url !== undefined && did.address.push(url));
Object.assign(fakeWindow.history, { pushState: went, replaceState: went });
Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => (did.wakeLock++, { addEventListener() {}, release: async () => {} }) } });
Object.assign(page, { fullscreenEnabled: true, fullscreenElement: null });
Object.assign(page.documentElement, { requestFullscreen: async () => {} });

// The canvas and the sound engine need a browser. What the page asks of the settings and of its voices is counted on the way through.
registerHooks({
  load(url, context, next) {
    const stub = (source: string) => ({ format: "module" as const, shortCircuit: true, source });
    if (url.endsWith("/canvas/Stage.tsx")) return stub('import { createElement } from "react"; export const MapStage = (p) => createElement("canvas", { "data-view": p.view?.kind, "data-turn": p.view?.turn, "data-role": p.role });');
    if (url.endsWith("/canvas/SceneLoading.tsx")) return stub("export const SceneLoadingOverlay = (p) => (globalThis.tvDid.loads = p.live, null);");
    if (url.endsWith("/engine/SoundHost.tsx")) return stub("export function SoundHost() { globalThis.tvDid.sound++; return null; }");
    if (url.endsWith("/floors/useFloors.ts")) return stub('export function useFloorVoice() { globalThis.tvDid.voices.push("floor"); }');
    if (url.endsWith("/weather/WeatherVoice.ts")) return stub('export function useWeatherVoice() { globalThis.tvDid.voices.push("weather"); }');
    return next(url, context);
  },
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { createPreview } = await import("../dm/preview.ts");
const { DisplayScreen } = await import("./DisplayRoom.tsx");
const { forgetDmLink, replaceDmLink } = await import("../dm/newDmLink.ts");
const settings = await import("../device/settings.ts");
const { holdBoardScale } = await import("../../lib/boardScale.ts");
for (const [name, subscribe] of [["uiScale", settings.subscribeUiScale], ["weather", settings.subscribeWeatherMode], ["animatedMaps", settings.subscribeAnimatedMaps]] as const) subscribe(() => did.applied.push(name));

const handoutOf = (id: string, title: string, pages = 1): Handout => ({ id, rev: 0, assetId: "a", title, to: "all", shownAt: "2026-10-17T19:10:00.000Z", ...(pages > 1 ? { pages: Array.from({ length: pages }, (_, i) => ({ assetId: `p${i}`, width: 10, height: 10 })) } : {}) }) as Handout;

/** The words on an element that show: a control holds its widest words beside them, unseen (components/kinds/Press.tsx). */
const words = (at: PageNode): string => (at instanceof PageElement ? (at.style["visibility"] === "hidden" ? "" : at.childNodes.map(words).join("")) : at.textContent);

type Tv = { root: PageElement; dialog: PageElement; exit: PageElement; drop(): void; held(): unknown; shows(...handouts: Handout[]): Promise<void>; end(): Promise<void> };

/** What a failed test left up, whose listeners would take the next one's keys. */
const ends = new Set<() => Promise<void>>();
afterEach(async () => {
  for (const end of ends) await end();
});

/** The page as TvPreview stands it: in the preview's dialog, beside a banner with Exit. */
async function tv(options: { preview?: false; handout?: Handout; acting?: string; fight?: true } = {}): Promise<Tv> {
  const preview = options.preview !== false;
  const id = PREVIEW_IDS.tv;
  const state = room({ tokens: { g1: token("g1", { name: "Goblin Warrior", number: 1, met: 1 }) }, scenes: { s1: scene("s1", { numbers: { names: { "Goblin Warrior": [1, 2] } } }) } });
  if (options.acting !== undefined) state.encounter = { rev: 0, round: 2, activeEntryId: options.acting, entries: [entry("e1", { tokenId: "g1", hadTurn: true })] } as never;
  if (options.fight) {
    state.encounter = { rev: 0, round: 1, activeEntryId: "one", entries: [{ id: "one", tokenId: "g1", initiative: 12, order: 0 }] } as never;
    state.clock = { id: "c1", rev: 0, t: 3 * 86_400 + 6 * 3_600, shown: true, calendar: { kind: "days" } };
  }
  const source = createRoomStore({ roomId: "ROOM", you: { memberId: id, role: "player" }, ...(preview ? { display: true as const } : {}) });
  let seq = 0;
  /** The room as the server sends it, with these handouts showing. */
  const send = (showing: readonly Handout[]) => {
    const handouts = Object.fromEntries(showing.map((h) => [h.id, h]));
    source.applySnapshot({ t: "snapshot", seq: ++seq, state: { ...projectState({ ...state, handouts }, { memberId: id, role: "player" }, { sceneId: "s1" }) } as never, you: { memberId: id, role: preview ? "player" : "display", sceneId: "s1" }, watermark: 0 });
  };
  send(options.handout ? [options.handout] : []);
  source.setConnection("open");
  const from = preview ? createPreview(source.store, id) : { store: source.store, ui: source.ui, actions: {} as never };
  const screen = createElement(RoomProvider, {
    store: from.store,
    actions: from.actions,
    ui: from.ui,
    assets: { url: (asset: string) => `/asset/${asset}` },
    display: true,
    children: createElement(DisplayScreen, { roomId: "ROOM", followDm: source.followDm }),
  });
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement("dialog", { "aria-modal": "true", open: true, tabIndex: -1 }, createElement("button", { "data-exit": "" }, "Exit"), createElement(PreviewContext.Provider, { value: preview ? { kind: "tv", memberId: id, name: "the TV", under: new Set<Element>() } : null, children: screen })),
  );
  await settled();
  const end = async () => {
    if (!ends.delete(end)) return;
    root.unmount();
    await settled();
    at.remove();
  };
  ends.add(end);
  const dialog = at.root.querySelector("dialog")!;
  return {
    root: at.root,
    dialog,
    exit: dialog.querySelector("[data-exit]")!,
    drop: () => source.setConnection("reconnecting"),
    held: () => source.store.getState().reloadHeld ?? null,
    shows: async (...handouts) => (send(handouts), settled()),
    end,
  };
}

/** Presses a key on an element, or where focus stands, and says whether the page took it from the browser. */
async function key(name: string, on: PageElement = page.activeElement): Promise<"taken" | "left"> {
  const left = on.dispatchEvent(new PageEvent("keydown", { key: name }));
  await settled();
  return left ? "left" : "taken";
}
const menu = (at: Tv) => at.root.querySelector('[role="menu"]');
const buttons = (at: Tv) => menu(at)?.querySelectorAll("button") ?? [];
const rows = (at: Tv) => buttons(at).map(words);
const row = (at: Tv, name: string) => buttons(at).find((b) => words(b) === name) ?? assert.fail(`no row says "${name}": ${rows(at).join(" | ")}`);
const isOn = (at: Tv, name: string) => row(at, name).getAttribute("aria-checked");
const tap = (at: Tv) => pointer(at.root.querySelector("main")!.children.find((c) => c.hasAttribute("aria-hidden"))!);
const view = (at: Tv) => at.root.querySelector("canvas")?.getAttribute("data-view");
const TURN = "Show whose turn it is";
const shown = (at: Tv) => at.root.querySelectorAll('[role="dialog"]').map((d) => d.getAttribute("aria-label"));
const bar = (at: Tv) => at.root.querySelector('[role="toolbar"]')!.querySelectorAll("button");
const close = (at: Tv) => bar(at).at(-1)!;
/** A press of the handout's Close once it could be read. */
async function pressClose(at: Tv): Promise<void> {
  await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS + 50));
  await pointer(close(at), { at: performance.now() });
}

beforeEach(() => {
  kept.clear();
  // A real TV's choices on this browser, from "Open on this device".
  for (const [k, v] of [["rvtt.display.mode", "follow"], ["rvtt.display.turn", "off"], ["rvtt.display.turnShown", "off"], ["rvtt.display.date", "on"], ["rvtt.display.room", "ROOM"], ["rvtt.displayUiScale", "2"], ["rvtt.displayWeather", "off"], ["rvtt.handoutsClosed.ROOM.preview:tv", JSON.stringify(["h1@2026-10-17T19:10:00.000Z"])]] as const) kept.set(k, v);
  Object.assign(did, { fetch: [], address: [], wrote: [], read: [], applied: [], wakeLock: 0, sound: 0, voices: [] });
  page.focused?.blur();
});

describe("the TV's menu in the preview", () => {
  test("holds the view, the turn and the date, and none of the rows that act on the device or a real TV", async () => {
    const at = await tv();
    await tap(at);
    assert.deepEqual(rows(at), ["Follow the scene", "Top-down", "Isometric", TURN, "Show the date and time"]);
    assert.deepEqual([isOn(at, TURN), isOn(at, "Show the date and time")], ["true", "false"], "a new TV's");
    await at.end();
    const real = await tv({ preview: false });
    await tap(real);
    for (const name of ["Follow the DM", "Fit the map", "Full screen", "200%", "75%", "Leave…"]) row(real, name);
    assert.deepEqual([isOn(real, TURN), isOn(real, "Show the date and time")], ["false", "true"], "the choices this browser keeps");
  });

  test("a real TV stores a choice as it is picked, and none by being opened", async () => {
    kept.clear();
    const at = await tv({ preview: false });
    await tap(at);
    assert.deepEqual([isOn(at, TURN), isOn(at, "Show the date and time")], ["true", "false"]);
    assert.deepEqual([...kept.keys()], []);
    await pointer(row(at, TURN));
    await pointer(row(at, "Follow the DM"));
    assert.deepEqual([...kept], [["rvtt.display.turnShown", "off"], ["rvtt.display.mode", "follow"]]);
  });

  test("every control pressed, in Isometric too, asks the server nothing, goes nowhere, stores nothing and leaves the device's settings", async () => {
    const at = await tv();
    await tap(at);
    const before = [...kept];
    await pointer(row(at, "Isometric"));
    assert.equal(view(at), "isometric");
    row(at, "Turn left");
    row(at, "Turn right");
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < rows(at).length; i++) {
        const name = rows(at)[i];
        await pointer(buttons(at)[i]!);
        assert.ok(menu(at), `the menu stays open over ${name}`);
      }
    }
    await at.end();
    assert.deepEqual([did.fetch, did.address, did.wrote, did.applied], [[], [], [], []]);
    assert.deepEqual([...kept], before, "a real TV's choices here are untouched");
  });

  test("the same presses on a real TV's page are seen by each of those watches", async () => {
    const at = await tv({ preview: false });
    await tap(at);
    await pointer(row(at, "Fit the map"));
    assert.ok(did.wrote.includes("rvtt.display.mode"));
    await pointer(row(at, "130%"));
    assert.ok(did.applied.includes("uiScale"));
    await pointer(row(at, "Leave…"));
    await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS + 50));
    await pointer(buttons(at).find((b) => words(b) === "Leave")!, { at: performance.now() });
    await settled();
    assert.equal(did.fetch.length, 1);
    assert.deepEqual(did.address, ["/"]);
    await at.end();
    settings.restoreUiScale();
  });

  test("its choices last as long as the preview, and the next one starts at a new TV's again", async () => {
    for (let look = 0; look < 2; look++) {
      const at = await tv();
      await tap(at);
      assert.deepEqual([isOn(at, TURN), view(at)], ["true", "topDown"], `look ${look}`);
      await pointer(row(at, TURN));
      await pointer(row(at, "Isometric"));
      assert.deepEqual([isOn(at, TURN), view(at)], ["false", "isometric"], `look ${look}`);
      await at.end();
    }
    assert.deepEqual(did.read.filter((k) => k.startsWith("rvtt.display")), [], "no TV's choice is even read");
  });
});

describe("what the preview does not run", () => {
  test("no wake lock, sound or voice, which a real TV has", async () => {
    const at = await tv();
    assert.deepEqual([did.wakeLock, did.sound, did.voices], [0, 0, []]);
    assert.equal(at.root.querySelectorAll("[data-rvtt-view-status]").length, 0);
    await at.end();
    await tv({ preview: false });
    assert.equal(did.wakeLock, 1);
    assert.ok(did.sound > 0 && did.voices.includes("floor") && did.voices.includes("weather"));
  });

  test("nothing is read aloud over the DM's own page: not the turn, the date, a lost connection or what loads, which a real TV reads", async (t) => {
    /** What a screen reader says by itself: the live regions, which a status is unless it says otherwise. */
    const aloud = (at: Tv) => at.root.querySelectorAll('[role="status"]').filter((el) => el.getAttribute("aria-live") !== "off" && words(el) !== "").map(words);
    for (const preview of [undefined, false] as const) {
      kept.clear();
      const at = await tv({ fight: true, ...(preview === false ? { preview } : {}) });
      await tap(at);
      await pointer(row(at, "Show the date and time"));
      t.mock.timers.enable({ apis: ["setTimeout"] });
      at.drop();
      await settled();
      t.mock.timers.tick(BANNER_DELAY_MS);
      t.mock.timers.reset();
      await settled();
      const shown = ["Day 4", "Reconnecting to the room…"];
      for (const text of shown) assert.ok(at.root.textContent.includes(text), `${text} shows: ${at.root.textContent}`);
      const said = aloud(at);
      if (preview === false) {
        for (const text of shown) assert.ok(said.some((line) => line.includes(text)), `${text} is said: ${said.join(" | ")}`);
        assert.equal(said.length >= 3, true, "the turn too");
      } else assert.deepEqual(said, []);
      assert.equal(did.loads, preview === false);
      await at.end();
    }
  });

  test("a handout that loads says so on the page, and aloud on a real TV alone, whether it has one page or several", async (t) => {
    for (const pages of [1, 3]) {
      for (const preview of [undefined, false] as const) {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const at = await tv({ handout: handoutOf("h4", "Letter", pages), ...(preview === false ? { preview } : {}) });
        t.mock.timers.tick(1_000);
        t.mock.timers.reset();
        await settled();
        const text = "Loading the handout…";
        assert.ok(at.root.textContent.includes(text), at.root.textContent);
        assert.equal(at.root.querySelectorAll('[role="status"]').some((el) => words(el).includes(text)), preview === false, `${pages} pages`);
        await at.end();
      }
    }
  });

  test("the page fills the box it is given, and a TV's the window", async () => {
    const style = (at: Tv) => at.root.querySelector("main")!.parentElement!.style;
    const at = await tv();
    assert.deepEqual([style(at)["position"], style(at)["height"]], ["absolute", undefined]);
    await at.end();
    const real = await tv({ preview: false });
    assert.deepEqual([style(real)["position"], style(real)["height"]], ["fixed", "100dvh"]);
  });
});

test("a tab turned into a table display keeps a new DM link that is not saved yet, its own room's too, and waits with its update for it", async () => {
  for (const [room, held] of [
    ["OTHER", { until: "go back to your other room and save its new DM link", place: true }],
    ["ROOM", { until: "save the new DM link", loses: "the link" }],
  ] as const) {
    await replaceDmLink(room, async () => ({ path: `/r/${room}#dm=new`, revision: 1 }), String);
    const real = await tv({ preview: false });
    assert.deepEqual(real.held(), held, room);
    forgetDmLink(room);
    await settled();
    assert.equal(real.held(), null, room);
    await real.end();
  }
});

describe("the round and whose turn it is, over the map", () => {
  const status = (at: Tv) => at.root.querySelectorAll('[role="status"]').find((el) => el.textContent.startsWith("Round"));

  test("show from the first look at a fight, in words a screen reader hears whole, and aloud on a real TV alone", async () => {
    for (const preview of [undefined, false] as const) {
      kept.clear();
      const at = await tv({ preview, acting: "e1" });
      assert.equal(status(at)?.textContent, "Round 2, Goblin Warrior 1's turn");
      assert.equal(status(at)?.getAttribute("aria-live") ?? null, preview === false ? null : "off");
      await tap(at);
      await pointer(row(at, TURN));
      assert.equal(status(at), undefined);
      await at.end();
    }
  });

  test("go out of sight under a handout and keep their place", async () => {
    const at = await tv({ acting: "e1", handout: handoutOf("h1", "The old map") });
    assert.equal(status(at)!.parentElement!.style["visibility"], "hidden");
    await at.end();
    assert.equal(status(await tv({ acting: "e1" }))!.parentElement!.style["visibility"] ?? "", "");
  });

  test("say another creature's turn for one the table can't see, and nothing with no fight", async () => {
    assert.equal(status(await tv({ acting: "hidden" }))?.textContent, "Round 2, Another creature's turn");
    assert.equal(status(await tv()), undefined);
  });

  test("have the size the board has under the preview, never the DM's interface size", async () => {
    settings.setUiScale(2);
    const held = holdBoardScale(1.5);
    try {
      assert.equal(status(await tv({ acting: "e1" }))?.style["fontSize"], "33px");
    } finally {
      held.release();
      settings.setUiScale(1);
    }
  });
});

describe("a handout", () => {
  test("stays through a tap anywhere on it and through every key, and only its Close takes it away", async () => {
    for (const preview of [undefined, false] as const) {
      for (const pages of [1, 3]) {
        const at = await tv({ preview, handout: handoutOf(`h7-${pages}`, "Letter", pages) });
        const handout = at.root.querySelector('[role="dialog"]')!;
        for (const on of [handout, handout.querySelector("h2")!, handout.querySelector("img")!, handout.querySelector('[role="toolbar"]')!]) await pointer(on);
        for (const name of ["ArrowRight", "ArrowLeft", "PageDown", "PageUp", "a"]) await press(name);
        if (preview === false) await press("Escape");
        assert.deepEqual(shown(at), ["Letter"]);
        assert.equal(menu(at), null, "and no menu opens");
        await pressClose(at);
        assert.deepEqual(shown(at), []);
        await at.end();
      }
    }
  });

  test("always shows its bar: Close under a picture, and the two that step before it under pages", async () => {
    assert.deepEqual(bar(await tv({ handout: handoutOf("h8", "Letter") })).map(words), ["Close"]);
    const log = await tv({ handout: handoutOf("h9", "Log", 2) });
    assert.deepEqual(bar(log).map((b) => [words(b), b.disabled]), [["Previous page", true], ["Next page", false], ["Close", false]]);
    await pointer(bar(log)[1]!);
    assert.deepEqual(bar(log).map((b) => b.disabled), [false, true, false]);
    assert.equal(words(page.activeElement), "Previous page", "the next OK never closes what it paged through");
  });

  test("says who showed it, and a page its place, as its description too", async () => {
    const at = await tv({ handout: handoutOf("h13", "Log", 2) });
    const under = () => page.querySelectorAll("p").find((p) => p.getAttribute("id") === at.root.querySelector('[role="dialog"]')!.getAttribute("aria-describedby"))?.textContent;
    assert.equal(under(), "Handout shown by the DM · Page 1 of 2");
    await press("ArrowRight");
    assert.equal(under(), "Handout shown by the DM · Page 2 of 2");
    await at.shows(handoutOf("h14", "Letter"));
    assert.equal(under(), "Handout shown by the DM");
  });

  test("on a page too low for its title keeps its Close, and the title stays its name", async (t) => {
    // No canvas to measure letters with: measureText.ts then goes by their size alone.
    const box = (width: number, height: number) => Object.defineProperties(PageElement.prototype, { getContext: { configurable: true, value: () => null }, clientWidth: { configurable: true, get: () => width }, clientHeight: { configurable: true, get: () => height } });
    t.after(() => {
      for (const own of ["getContext", "clientWidth", "clientHeight"]) delete (PageElement.prototype as unknown as Record<string, unknown>)[own];
    });
    const long = handoutOf("h15", "The last will and testament of Baron Osric Vandermeer, signed in his own hand", 2);
    box(844, 180);
    const low = await tv({ handout: long });
    assert.equal(low.root.querySelector("h2"), null);
    assert.deepEqual([shown(low), bar(low).length], [[long.title], 3]);
    await low.end();
    box(844, 330);
    const title = (await tv({ handout: long })).root.querySelector("h2")!;
    assert.equal(title.getAttribute("aria-label"), long.title);
    assert.ok(title.children.length === 1 && title.textContent.endsWith("…"), title.textContent);
  });

  test("takes two presses of a remote to close: the first puts the focus on Close and presses nothing, a held one neither", async () => {
    const at = await tv({ preview: false, handout: handoutOf("h10", "Letter") });
    assert.ok(page.focused === null, "it takes no focus as it comes up");
    for (const name of ["Enter", " ", "Escape"]) {
      await press(name);
      assert.equal(words(page.activeElement), "Close", name);
      assert.deepEqual(shown(at), ["Letter"], name);
      await press("Escape");
      assert.ok(page.focused === null, "Escape goes out of the bar");
    }
    await press(" ", { held: true });
    await press(" ", { repeat: true });
    assert.equal(words(page.activeElement), "Close");
    assert.deepEqual(shown(at), ["Letter"]);
    assert.equal(await key("Enter"), "left", "the next OK is the button's own");
  });

  test("keeps the focus off the Close of the one that comes after it, and lets no double tap close both", async () => {
    const [older, newer] = [handoutOf("h11", "Older"), { ...handoutOf("h12", "Newer"), shownAt: "2026-10-17T19:20:00.000Z" }];
    const at = await tv({ preview: false, handout: older });
    await press("Enter");
    assert.equal(words(page.activeElement), "Close");
    await at.shows(older, newer);
    assert.deepEqual([shown(at), page.focused === null], [["Newer"], true]);
    await pressClose(at);
    assert.deepEqual(shown(at), ["Older"]);
    await pointer(close(at), { at: performance.now() });
    assert.deepEqual(shown(at), ["Older"]);
    await pressClose(at);
    assert.deepEqual(shown(at), []);
  });

  test("in the preview shows whatever a list here says was closed, and is closed for this look alone", async () => {
    for (let look = 0; look < 2; look++) {
      const at = await tv({ handout: handoutOf("h1", "The old map") });
      assert.deepEqual(shown(at), ["The old map"]);
      await pressClose(at);
      assert.deepEqual(shown(at), []);
      await at.end();
    }
    assert.deepEqual(did.wrote, []);
  });
});

describe("the preview's keys", () => {
  test("a key opens the menu from the dialog, which has focus from the start, and from the body, where it falls", async () => {
    for (const from of ["dialog", "body"] as const) {
      const at = await tv();
      assert.equal(await key("Enter", from === "dialog" ? at.dialog : page.body), "taken");
      assert.ok(menu(at), from);
      assert.equal(words(page.activeElement), "Follow the scene", "focus goes to the first row");
      assert.equal(await key("ArrowDown"), "taken");
      assert.equal(words(page.activeElement), "Top-down");
      await at.end();
    }
  });

  test("Enter and Space on Exit are Exit's: no menu opens, closed or open, or with a handout showing", async () => {
    for (const setup of ["at rest", "menu", "handout"] as const) {
      const at = await tv(setup === "handout" ? { handout: handoutOf("h2", "Letter", 2) } : {});
      if (setup === "menu") await tap(at);
      const drawn = at.root.textContent;
      for (const name of ["Enter", " "]) assert.equal(await key(name, at.exit), "left", `${setup} ${name}`);
      assert.equal(at.root.textContent, drawn, setup);
      await at.end();
    }
  });

  test("Escape closes the open menu, from the banner too, and is left to leave the preview otherwise", async () => {
    const at = await tv();
    for (const from of [at.dialog, at.exit]) {
      await tap(at);
      assert.ok(menu(at));
      assert.equal(await key("Escape", from), "taken");
      assert.ok(!menu(at));
      assert.equal(await key("Escape", from), "left", "the next one leaves");
      assert.ok(!menu(at));
    }
  });

  test("Escape over a handout leaves, whether it has one page or several, from its bar too, and the handout stays", async () => {
    for (const pages of [1, 3]) {
      const at = await tv({ handout: handoutOf("h2", "Letter", pages) });
      assert.equal(await key("Escape", at.dialog), "left", `${pages} pages`);
      assert.equal(await key("Enter", at.dialog), "taken");
      assert.equal(words(page.activeElement), pages > 1 ? "Next page" : "Close");
      assert.equal(await key("Escape"), "left", "with the focus in its bar");
      assert.deepEqual(shown(at), ["Letter"]);
      await at.end();
    }
  });

  test("while the DM's own dialog is over the preview the page takes no key, from the dialog, or from the body its button dropped focus to", async () => {
    const at = await tv();
    const card = page.createElement("dialog");
    card.setAttribute("aria-modal", "true");
    const dismiss = page.createElement("button");
    card.appendChild(dismiss);
    for (const open of [false, true]) {
      if (open) await tap(at);
      page.body.appendChild(card);
      for (const target of [dismiss, page.body]) for (const name of ["Enter", " ", "Escape", "ArrowDown"]) assert.equal(await key(name, target), "left", `${name}, menu ${open ? "open" : "closed"}`);
      assert.equal(menu(at) !== null, open, "the TV's menu neither opens nor closes");
      page.body.removeChild(card);
    }
    assert.equal(await key("Escape", page.body), "taken", "once it goes, the menu's Escape is the menu's again");
  });

  test("a real TV still takes every key, Escape over a handout included", async () => {
    await tv({ preview: false, handout: handoutOf("h3", "Letter") });
    assert.equal(await key("Escape", page.body), "taken");
  });
});
