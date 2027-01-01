import { PageInput, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { playerLink } from "#shared/playerLink.ts";
import { DM } from "#shared/testutil.ts";
import type { SearchContext } from "./catalog/types.ts";
import type { SearchRoute } from "./entry.ts";
import { DM_CATALOGS, seededRoom, towerRoom, viewOf } from "./search.testutil.ts";

/*
 * Each entry that leads into a page whose parts fold lands on its control,
 * in sight and able to take focus, and not on an opened fold alone: from the
 * page as it first shows, every part shut, and from each state in which a
 * control has given way to something else. anchors.test.ts holds what is
 * drawn, and this what a search finds there once it has turned the page.
 * This device is left to the browser's sweep (e2e/search-sweep.e2e.ts): it
 * does not come to rest on the test page, and no control on it gives way.
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api } = await import("../../lib/api.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { joinRequestsSlot } = await import("../dm/JoinRequests.tsx");
const { forgetDmLink } = await import("../dm/newDmLink.ts");
const { dmMenuViewOf } = await import("./catalog/dm.ts");
const { focusTarget, landing, openAt, routeSlot } = await import("./route.ts");
const { default: DmPanel } = await import("../../panels/DmPanel.tsx");
const { default: MembersPanel } = await import("../../panels/MembersPanel.tsx");
const { default: ScenesPanel } = await import("../../panels/ScenesPanel.tsx");
const { default: SettingsPanel } = await import("../../panels/SettingsPanel.tsx");

// The test page has no layout.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  addEventListener() {},
  removeEventListener() {},
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

/** A device's storage, which the fold stores read: with none, every fold opens (lib/folds.ts). */
const items = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
  items.clear();
  Object.assign(api, real);
});

/** What the pages ask the server for, and what it makes. */
const ANSWERS = {
  getConfig: async () => ({ roomSound: true }),
  roomStorage: async () => ({ sounds: 1_000_000 }),
  getRoom: async () => ({ name: "The Den" }),
  listDmDevices: async () => ({ devices: [], invites: [] }),
  mintInvite: async () => ({ link: "/i/abc", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
  replaceDmLink: async () => ({ dmLink: "/dm/new" }),
  mintDisplayCode: async () => ({ code: "ABCD2345", link: "/d/abc", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
  getPlayerLink: async () => ({ playerLink: playerLink("room1", "three words here") }),
};

/** Tower with its upper floor in view, which has a map with two phases and party vision: every control of the scene's settings. */
function towerScene(): RoomState {
  const room = towerRoom();
  const phase = (id: string, name: string) => ({ id, name, assetId: `map-${id}`, widthPx: 700, heightPx: 700 });
  room.scenes.upper = { ...room.scenes.upper!, vision: { on: true } as never, map: { assetId: "map-day", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } }, phases: [phase("day", "Day"), phase("night", "Night")], phaseId: "day" };
  return room;
}

/** The same with the tower in a folder. */
function towerInFolder(): RoomState {
  const room = towerScene();
  room.scenes.ground = { ...room.scenes.ground!, folder: "Keep" };
  return room;
}

/** The seeded room with chosen movers and party vision, for the parts that wait on them. */
function settingsRoom(): RoomState {
  const room = seededRoom();
  room.scenes.s1 = { ...room.scenes.s1!, vision: { on: true } as never };
  room.meta.settings.playersMoveAny = ["p1"];
  return room;
}

type Page = { panel: string; page?: string; Component: (props: never) => unknown; room(): RoomState; sceneId: string };

/** The page as the DM first sees it on a device that has never been there. */
async function mount(of: Page, answers: object = {}) {
  Object.assign(api, ANSWERS, answers);
  const view = viewOf(of.room(), DM, { sceneId: of.sceneId });
  const store = createStore<object>(() => ({ ...view, floorView: view.view, online: [], displays: 0, accessVersion: 0, joinRequestsVersion: 0, connection: "open", pending: [] }));
  const scope = new RoomScope();
  scope.get(routeSlot).room = { offers: () => true, ask() {} };
  scope.get(joinRequestsSlot).store.setState({ kind: "shown", stale: false, list: { mode: "password_or_ask", players: [], requests: [] } } as never);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x", showFloor() {}, switchScene() {} } as never,
      ui: { notify() {}, holdReload() {}, setTool() {}, openPanel() {}, closePanel() {} } as never,
      assets: { url: () => "/map.png" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(of.Component as never, { close() {}, selectedTokenId: null } as never) }),
    }),
  );
  await settled();
  const gone = () => {
    root.unmount();
    at.remove();
    forgetDmLink(view.roomId);
  };
  leave = gone;
  const buttons = () => at.root.querySelectorAll("button");
  let now = performance.now();
  const press = async (words: string) => {
    const on = buttons().findLast((b) => b.textContent.startsWith(words) && b.getClientRects().length > 0);
    assert.ok(on, `a button ${words}`);
    // Long enough after the press before it to be one of its own.
    await pointer(on, { at: (now += PRESS_AGAIN_MS + 100) });
    await settled();
  };
  const context: SearchContext = { role: "dm", memberId: DM.memberId, state: view, wide: true, dmMenu: { ...dmMenuViewOf(view), recent: [] } };
  return {
    root: at.root,
    press,
    context,
    gone() {
      leave = () => {};
      gone();
    },
    async open(route: SearchRoute) {
      openAt(scope, { openPanel() {} }, { ...route, press: undefined });
      await settled();
    },
  };
}
type Mounted = Awaited<ReturnType<typeof mount>>;

/** Every route into the page that names a control, from what the DM's catalogs offer now. */
function routes(of: Page, ctx: SearchContext): SearchRoute[] {
  const all = DM_CATALOGS.flatMap((c) => [...c.entries.filter((e) => !e.when || e.when(ctx)), ...(c.items?.(ctx) ?? [])]).flatMap((e) => (e.act.t === "open" ? [e.act.route] : e.act.t === "item" && e.act.twin ? [e.act.twin] : []));
  const here = all.filter((r) => r.panel === of.panel && r.page === of.page && r.anchor !== undefined);
  return [...new Map(here.map((r) => [r.anchor!, r])).values()];
}

const SCENES: Page = { panel: "scenes", Component: ScenesPanel as never, room: towerScene, sceneId: "upper" };
const MEMBERS: Page = { panel: "menu", page: "members", Component: MembersPanel as never, room: settingsRoom, sceneId: "s1" };
const DM_PANEL: Page = { panel: "dm", Component: DmPanel as never, room: settingsRoom, sceneId: "s1" };
const SETTINGS: Page = { panel: "menu", page: "settings", Component: SettingsPanel as never, room: settingsRoom, sceneId: "s1" };

/** A page, and the buttons the DM pressed there before the search, each by its first words, so that something stands in a control's place in a part that is shut again. */
const STATES: { name: string; of: Page; pressed?: string[]; answers?: object }[] = [
  { name: "Scenes", of: SCENES },
  { name: "Scenes with Export as image's options open", of: SCENES, pressed: ["Export", "Export as image…", "Export"] },
  { name: "Scenes with Export as VTT file's options open", of: SCENES, pressed: ["Export", "Export as VTT file…", "Export"] },
  { name: "Scenes with a floor's page open", of: SCENES, pressed: ["Floors", "Attic", "Floors"] },
  { name: "Scenes while they are reordered", of: SCENES, pressed: ["Reorder"] },
  { name: "Scenes with the folder of the scene in view shut", of: { ...SCENES, room: towerInFolder }, pressed: ["Keep"] },
  { name: "Members", of: MEMBERS },
  { name: "Members with an invite made", of: MEMBERS, pressed: ["DM devices", "Add a DM device", "DM devices"] },
  { name: "Members with a new DM link made", of: MEMBERS, pressed: ["DM link", "Replace the DM link…", "Replace the DM link", "DM link"] },
  { name: "the DM panel", of: DM_PANEL },
  { name: "the DM panel with the player link shown", of: DM_PANEL, pressed: ["Player link", "Show the player link", "Player link"] },
  { name: "the DM panel with no player link to show", of: DM_PANEL, pressed: ["Player link", "Show the player link", "Player link"], answers: { getPlayerLink: async () => ({ playerLink: null }) } },
  { name: "the DM panel with a display's code made", of: DM_PANEL, pressed: ["Table display", "Add a TV", "Table display"] },
  { name: "Room settings", of: SETTINGS },
];

describe("a search lands on the control it names, whatever stood on the page before", () => {
  for (const { name, of, pressed = [], answers } of STATES) {
    test(name, async () => {
      const first = await mount(of, answers);
      const all = routes(of, first.context);
      first.gone();
      assert.ok(all.some((r) => r.section !== undefined), "the check reads routes into a fold");
      for (const route of all) {
        const page = await mount(of, answers);
        for (const words of pressed) await page.press(words);
        await page.open(route);
        const step = landing(route, { container: page.root as never, subpage: of.page ?? null });
        assert.equal(step.t, "land", `${route.anchor} is there`);
        const el = (step as { el: unknown }).el as PageElement;
        assert.ok(el.getClientRects().length > 0, `${route.anchor} is in sight`);
        const target = focusTarget(el as never) as unknown as PageElement;
        assert.ok(target.getClientRects().length > 0 && target.focusable, `${route.anchor} takes the focus`);
        page.gone();
      }
    });
  }
});

test("the search for Delete scene lands on the three dots of the scene in view, and its press opens their menu", async () => {
  const page = await mount(SCENES);
  const route = routes(SCENES, page.context).find((r) => r.anchor === "scenes.delete")!;
  await page.open(route);
  const step = landing(route, { container: page.root as never, subpage: null });
  assert.equal(step.t, "land");
  const dots = (step as { el: unknown }).el as PageElement;
  // The menu itself is the browser's to open (e2e/search.e2e.ts se-10).
  assert.deepEqual([route.press, dots.getAttribute("aria-label"), dots.getAttribute("aria-haspopup")], [true, "More for Tower", "menu"]);
});
