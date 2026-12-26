import { place, pointer, settled, type PageElement } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { room } from "#shared/testutil.ts";
import type { Sound } from "#shared/sound.ts";
import type { MakerDraft } from "./open.ts";

/*
 * The playlist maker's list of music under a finger: a DM fills a playlist
 * with one tap a track, as fast as they can go down the list (D-261225-412).
 */

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { MakerBody } = await import("./Maker.tsx");
const { newDraft } = await import("./open.ts");

const NAMES = ["Cavern", "Forest", "Harbor", "Market", "Tavern", "Winter"];
const SOUNDS = Object.fromEntries(NAMES.map((name, i) => [`t${i}`, { id: `t${i}`, rev: 1, name, assetId: `a${i}`, ms: 90_000, use: "music" } as Sound]));

const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  mock.restoreAll();
});

/** The maker's Add tracks, on a phone. */
async function addTracks(start: Partial<MakerDraft> = {}) {
  // One clock for a press and for the guard. React stamps an event that has no time of its own by Date.now.
  let clock = 1_000;
  mock.method(performance, "now", () => clock);
  mock.method(Date, "now", () => clock);
  const at = place();
  const root = createRoot(at.root as never);
  let draft: MakerDraft = { ...newDraft(""), tab: "add", ...start };
  function Maker(props: { sounds: Record<string, Sound> }) {
    const [now, set] = useState(draft);
    draft = now;
    return createElement(MakerBody, { draft: now, stored: undefined, sounds: props.sounds, scenes: {}, wide: false, dirty: false, playBusy: false, onChange: set, onPlay() {}, onAsk() {}, onDelete() {} });
  }
  const store = createStore(() => ({ view: room(), roomId: "r1", connection: "open", sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const draw = async (sounds: Record<string, Sound>) => {
    root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: { holdReload() {}, notify() {} } as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Maker, { sounds }) }) }));
    await settled();
  };
  await draw(SOUNDS);
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  const rows = () => at.root.querySelectorAll("div").filter((el) => el.getAttribute("data-music-row") !== null);
  const says = (row: PageElement) => row.querySelectorAll("span").filter((el) => el.getAttribute("aria-hidden") === null && el.childNodes.length === 1 && el.textContent === "Added").length > 0;
  const add = (row: PageElement | undefined) => row?.querySelectorAll("button").find((b) => b.getAttribute("aria-label") !== null);
  return {
    draw,
    order: () => draft.sounds.map((id) => SOUNDS[id]!.name),
    names: () => rows().map((row) => row.querySelectorAll("span").find((el) => el.getAttribute("data-music-row-name") !== null)!.textContent),
    isIn: () => rows().filter(says).map((row) => rows().indexOf(row)),
    offers: () => rows().map((row) => add(row)?.getAttribute("aria-label") ?? null),
    async tap(row: number, after: number) {
      clock += after;
      const on = add(rows()[row]) ?? rows()[row]!;
      await pointer(on, { focuses: false, at: clock });
    },
  };
}

describe("adding tracks to a playlist", () => {
  test("five quick taps down the list add five tracks, and no row moves", async () => {
    const t = await addTracks();
    for (let row = 0; row < 5; row++) await t.tap(row, 150);
    assert.deepEqual(t.order(), NAMES.slice(0, 5));
    assert.deepEqual(t.names(), NAMES, "every row where it was");
    assert.deepEqual(t.isIn(), [0, 1, 2, 3, 4]);
    assert.deepEqual(t.offers(), [null, null, null, null, null, "Add Winter"]);
  });

  test("a double tap adds its track once and nothing else", async () => {
    const t = await addTracks();
    await t.tap(2, 1_000);
    await t.tap(2, 120);
    assert.deepEqual(t.order(), ["Harbor"]);
  });

  test("a track that was in as the maker opened says so too", async () => {
    const t = await addTracks({ sounds: ["t1"] });
    assert.deepEqual(t.isIn(), [1]);
    assert.deepEqual(t.offers(), ["Add Cavern", null, "Add Harbor", "Add Market", "Add Tavern", "Add Winter"]);
  });

  test("a track that another device adds moves the rows, and they take no tap for a moment", async () => {
    const t = await addTracks();
    await t.draw({ new: { ...SOUNDS.t0!, id: "new", name: "Abbey" }, ...SOUNDS });
    await t.tap(1, 150);
    assert.deepEqual(t.order(), []);
    await t.tap(1, 600);
    assert.deepEqual(t.order(), ["Cavern"]);
  });
});
