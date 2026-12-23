import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { TOP_DOWN } from "../lib/view.ts";
import { RoomScope } from "../state/scope.ts";

/*
 * The DM panel's order: join requests while one waits, the players' screens
 * and the handouts, which never fold, then the three parts that do, each
 * saying what it holds. Drawn to markup at a phone's layout width (no
 * window, so layoutWidth reads 0).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScopeProvider } = await import("../state/scope.ts");
const { default: DmPanel } = await import("./DmPanel.tsx");
const { joinRequestsSlot } = await import("../features/dm/JoinRequests.tsx");
const { dmPanelFoldsSlot } = await import("../lib/folds.ts");
const { pdfJobSlot } = await import("../features/handouts/pdf/job.ts");
const { partySightSlot } = await import("../features/vision/sightMode.ts");
const { publishFocus } = await import("../features/dm/camera.ts");
const { tower, TOWER, UPPER, CAVE } = await import("../features/floors/testing.ts");

/** A device's storage for the file, which the panel's fold store reads as it is made. */
const items = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};

/**
 * Sets a store's state for a render to markup, which reads a zustand store's
 * first state (its server snapshot) rather than its state now.
 */
function seed<T>(store: { setState(s: T): void; getState(): T; getInitialState(): T }, state: T): void {
  store.setState(state);
  store.getInitialState = store.getState;
}

type Setup = { view?: RoomState; sceneId?: string; displays?: number; scope?: RoomScope };

function draw(setup: Setup = {}): string {
  const view = setup.view ?? room();
  const store = createStore(() => ({
    view,
    you: { memberId: "dm1", role: "dm" },
    roomId: "r1",
    sceneId: setup.sceneId ?? "s1",
    connection: "open",
    pending: [],
    online: [],
    displays: setup.displays ?? 0,
    accessVersion: 0,
    joinRequestsVersion: 0,
    local: { selectedIds: [], multi: false },
  }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope: setup.scope ?? new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x", sendEph: () => {} } as never,
        ui: { notify: () => {}, openPanel: () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(DmPanel, {} as never),
      }),
    }),
  );
}

/** The panel's titles, in order. */
const titles = (markup: string) => [...markup.matchAll(/<h3[^>]*>(.*?)<\/h3>/g)].map((m) => plain(m[1]!));

/** A control's words, without its marks and without the faces that only keep its width. */
const plain = (html: string) =>
  html
    .replace(/<span(?=[^>]*aria-hidden="true")[^>]*visibility:hidden[^>]*>[^<]*<\/span>/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "'");

/** Each part that folds: its header's words and whether it is open. */
const folds = (markup: string) => [...markup.matchAll(/<h3[^>]*><button[^>]*aria-expanded="(true|false)"[^>]*>(.*?)<\/button><\/h3>/g)].map((m) => ({ open: m[1] === "true", words: plain(m[2]!) }));

describe("the DM panel, top to bottom", () => {
  test("the players' screens first, then the three folded parts, each with what it holds", () => {
    const markup = draw({ displays: 2 });
    assert.deepEqual(folds(markup), [
      { open: false, words: "Preview" },
      { open: false, words: "Player link" },
      { open: false, words: "Table display2 displays" },
    ]);
    const at = ["Show a handout…", "Bring everyone here", "Follow me", "Black out players", ">Preview<"].map((words) => markup.indexOf(words));
    assert.deepEqual(at, [...at].sort((a, b) => a - b));
    assert.ok(!at.includes(-1), `${at}`);
  });

  test("what shows now stands over what was shown before, one row each", () => {
    const view = room({ handouts: { h1: { id: "h1", title: "Map", assetId: "a1", to: "all", shownAt: "2026-11-03T00:00:00Z" } as never } });
    const markup = draw({ view });
    assert.deepEqual(titles(markup)[0], "Showing now");
    assert.match(markup, /aria-label="Hide Map"/);
    assert.match(markup, /Shown to the party/);
    assert.ok(!titles(draw()).includes("Showing now"), "nothing shows");
  });

  test("Preview says how Party sight stands only on a scene with party vision", () => {
    const scope = new RoomScope();
    seed(scope.get(partySightSlot), { on: true });
    assert.equal(folds(draw({ scope }))[0]!.words, "Preview", "a scene with no party vision has no Party sight");
    const view = room();
    view.scenes.s1 = scene("s1", { vision: { on: true } as never });
    assert.equal(folds(draw({ view, scope }))[0]!.words, "PreviewParty sight on");
  });

  test("a PDF waiting on the DM stands in the open, with nothing to unfold", () => {
    const scope = new RoomScope();
    // A range to pick, the first wait on the DM as a PDF opens.
    const job = { fileName: "Map.pdf", docId: "d1", title: "Map", numPages: 3, from: "1", to: "3", range: null, pages: [], leftOut: [], phase: { k: "range" }, uncertain: null, announce: "", announced: 0 };
    seed(scope.get(pdfJobSlot).store, { job, blockShown: false } as never);
    const markup = draw({ scope });
    const block = markup.indexOf("Cancel upload");
    assert.ok(block > 0 && block < markup.indexOf(">Preview<"));
  });

  test("a folded part keeps what it holds mounted, and out of reach", () => {
    const markup = draw();
    for (const words of ["View as the party", "Show the player link", "Show my view on the table display"]) assert.ok(markup.includes(words), words);
    assert.equal([...markup.matchAll(/<div id="[^"]*"[^>]* hidden="">/g)].length, 3);
  });
});

describe("Preview (docs/design/design-v1-audience-previews.md 3)", () => {
  /** The group's words, from its first button on. */
  const preview = (setup: Setup = {}) => draw(setup).replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/\n+/g, "\n");
  const joined = (): RoomState => {
    const view = room();
    return { ...view, members: { ...view.members, p1: { ...member("p1"), name: "Ana" } } };
  };
  const alone = (): RoomState => ({ ...room(), members: { dm1: member("dm1", "dm") } });

  test("with nobody joined it offers the party's view and the TV's, and no picker of players", () => {
    const words = preview({ view: alone() });
    const at = ["View as the party", "View as the TV", "See what every player sees, or what a TV at the table shows, before anyone joins. Nothing you do there is saved."].map((w) => words.indexOf(`\n${w}\n`));
    assert.ok(at.every((i) => i >= 0) && at[0]! < at[1]! && at[1]! < at[2]!, JSON.stringify(at));
    assert.doesNotMatch(words, /View as a player|no players have joined/);
    assert.doesNotMatch(words, /so a preview shows/);
  });

  test("a player who joined adds the picker after them", () => {
    const words = preview({ view: joined() });
    assert.ok(words.indexOf("\nView as the TV\n") < words.indexOf("\nView as a player\n"));
    assert.ok(words.includes("\nAna\n"));
  });

  test("while the DM looks at another scene it says which one a preview shows, and not on another floor of the players' own", () => {
    const view = alone();
    view.scenes.s1 = scene("s1", { name: "Crypt" });
    view.scenes.s2 = scene("s2", { name: "Battle mat" });
    view.meta.playerSceneId = "s2";
    assert.ok(preview({ view, sceneId: "s1" }).includes("\nPlayers are on Battle mat, so a preview shows Battle mat.\n"));
    assert.doesNotMatch(preview({ view, sceneId: "s2" }), /so a preview shows/);
    const floors = tower();
    floors.meta.playerSceneId = TOWER;
    assert.doesNotMatch(preview({ view: floors, sceneId: UPPER }), /so a preview shows/);
    floors.meta.playerSceneId = CAVE;
    assert.match(preview({ view: floors, sceneId: UPPER }), /so a preview shows/);
  });
});

describe("Join requests", () => {
  test("first while one waits, and never folded", () => {
    const scope = new RoomScope();
    seed(scope.get(joinRequestsSlot).store, {
      kind: "shown",
      stale: false,
      list: { mode: "password_or_ask", players: [], requests: [{ id: "q1", name: "Fern", color: "#888", askedAt: "2026-11-03T00:00:00Z" }] },
    } as never);
    const markup = draw({ scope });
    assert.equal(titles(markup)[0], "Join requests");
    assert.match(markup, /aria-label="Let Fern in"/);
    assert.equal(folds(markup).length, 3);
  });
});

describe("Players' screens on a scene of several floors (docs/design/design-v1-floors.md 7.3)", () => {
  /** The words over the two buttons, if any, and whether Bring everyone here is on. */
  const screens = (markup: string) => {
    const over = markup.slice(0, markup.indexOf("Show a handout"));
    const notice = /role="status"[^>]*>(?:<div[^>]*>)?([^<]*)</.exec(over)?.[1]?.replace(/&#x27;/g, "'") ?? null;
    const bring = /<button[^>]*data-search="dm.screens.bring"[^>]*>/.exec(markup)?.[0] ?? "";
    return { notice, bring: bring !== "" && !/\s(aria-)?disabled=/.test(bring) };
  };
  const at = (view: RoomState, sceneId: string) => {
    const scope = new RoomScope();
    publishFocus(scope, { sceneId, live: { camera: { x: 0, y: 0, scale: 40 }, viewport: { width: 320, height: 320 }, view: TOP_DOWN } });
    return screens(draw({ view, sceneId, scope }));
  };

  test("on a floor of the players' scene they hold, Bring everyone here is on with no notice, as the DM menu shows it", () => {
    assert.deepEqual(at(tower({ openFloors: { [UPPER]: { sceneId: UPPER, rev: 0 } } }), UPPER), { notice: null, bring: true });
    assert.deepEqual(at(tower(), TOWER), { notice: null, bring: true }, "the start floor");
  });

  test("on a floor of it they have not reached, Bring everyone here is off with the menu's line", () => {
    assert.deepEqual(at(tower(), UPPER), { notice: "Players haven't reached Upper floor, so their maps stay.", bring: false });
  });

  test("on another scene, today's notice names the players' place, whatever the floor", () => {
    const { notice, bring } = at(tower(), CAVE);
    assert.equal(bring, false);
    assert.match(notice ?? "", /than the players, who are on Tower · Ground floor\. Follow/);
  });
});
