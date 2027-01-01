import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { PREVIEW_IDS } from "#shared/protocol.ts";
import { character, entry, reveal, rng, room, scene, token } from "#shared/testutil.ts";
import { projectState } from "#shared/project.ts";
import { fitRect, screenToView, wholeView, type Rect } from "../../lib/camera.ts";
import { isometric, TOP_DOWN, toView, toWorld, viewBox, type Turn } from "../../lib/view.ts";
import { viewEvent } from "../dm/tableDisplay.ts";
import { labelsFor } from "../../lib/labels.ts";
import { raised, world } from "../movement/testing.ts";
import { pageName } from "../handouts/handouts.ts";
import { revealedMask } from "../../lib/fogTiles.ts";
import {
  bannerStacks,
  barEnabled,
  barFirstFocus,
  barFocusAfter,
  barMove,
  clearUnder,
  codeFromHash,
  containRect,
  displayPress,
  endedText,
  fitMapTarget,
  displaySeen,
  followCamera,
  followGround,
  formatDisplayCode,
  normalizeDisplayCode,
  pageLine,
  refitAt,
  REFIT_MS,
  showsWhole,
  stepPage,
  turnBanner,
  VOLUME_CHOICES,
  volumeChosen,
} from "./logic.ts";

describe("display codes", () => {
  test("typed loosely, read as the server reads them", () => {
    assert.equal(normalizeDisplayCode("K7QH 2MXA 4F"), "K7QH2MXA4F");
    assert.equal(normalizeDisplayCode("k7qh-2mxa-4f"), "K7QH2MXA4F");
    assert.equal(normalizeDisplayCode("K7QH 2MXA 4O"), "K7QH2MXA40", "O reads as zero");
    assert.equal(normalizeDisplayCode("K7QH 2MXA 4I"), "K7QH2MXA41", "I reads as one");
    assert.equal(normalizeDisplayCode("K7QH 2MXA 4U"), null, "U is not in the alphabet");
    assert.equal(normalizeDisplayCode("K7QH 2MXA"), null, "too short");
    assert.equal(normalizeDisplayCode("x".repeat(41)), null);
    assert.equal(formatDisplayCode("K7QH2MXA4F"), "K7QH 2MXA 4F");
    assert.equal(formatDisplayCode("k7qh2m"), "K7QH 2M");
  });

  test("an Open on this device link carries its code in the fragment", () => {
    assert.equal(codeFromHash("#code=K7QH2MXA4F"), "K7QH2MXA4F");
    assert.equal(codeFromHash("#x=1&code=k7qh%202mxa%204f"), "K7QH2MXA4F");
    assert.equal(codeFromHash("#code=nope"), null);
    assert.equal(codeFromHash("#code=%E0%A4%A"), null, "a broken escape is no code");
    assert.equal(codeFromHash(""), null);
  });
});

describe("the display's camera", () => {
  const view = { x: 20, y: 15, w: 9, h: 19.5 };

  test("Follow the DM fits the DM's area to a TV and to a phone, the whole area in view", () => {
    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      const cam = followCamera(viewport, view);
      const tl = toWorld(TOP_DOWN, screenToView(cam, { x: 0, y: 0 }));
      const br = toWorld(TOP_DOWN, screenToView(cam, { x: viewport.width, y: viewport.height }));
      assert.ok(tl.x <= view.x - view.w / 2 + 1e-9 && tl.y <= view.y - view.h / 2 + 1e-9, `${viewport.width}x${viewport.height} keeps the top left`);
      assert.ok(br.x >= view.x + view.w / 2 - 1e-9 && br.y >= view.y + view.h / 2 - 1e-9, `${viewport.width}x${viewport.height} keeps the bottom right`);
      const center = toWorld(TOP_DOWN, screenToView(cam, { x: viewport.width / 2, y: viewport.height / 2 }));
      assert.ok(Math.abs(center.x - view.x) < 1e-9 && Math.abs(center.y - view.y) < 1e-9, "centered on the DM's center");
      // One side fits exactly: the same area, not the same pixels per cell.
      const fitsWidth = Math.abs(br.x - tl.x - view.w) < 1e-6;
      const fitsHeight = Math.abs(br.y - tl.y - view.h) < 1e-6;
      assert.ok(fitsWidth || fitsHeight);
    }
    // A portrait phone's view on a wide TV is fitted by its height.
    const tv = followCamera({ width: 1920, height: 1080 }, view);
    assert.ok(Math.abs(1080 / tv.scale - view.h) < 1e-6);
  });

  test("Fit the map fits the revealed ground and the party's tokens, never other tokens", () => {
    const state = room({
      scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 60, h: 40 } }), s2: scene("s2") },
      tokens: {
        hero: token("hero", { kind: "pc", x: 40, y: 30, ownerIds: ["p1"] }),
        dmOwned: token("dmOwned", { x: 50, y: 5, ownerIds: ["dm1"] }),
        seenMonster: token("seenMonster", { x: 3, y: 3 }),
      },
    });
    reveal(state, "s1", { x: 2, y: 2, w: 8, h: 6 });
    // What a display holds: a player's projection for someone who owns nothing.
    const projected = projectState(state, { memberId: "display:abc", role: "player" }, { sceneId: null });
    assert.equal((projected.tokens.hero as { party?: true }).party, true);
    assert.equal((projected.tokens.seenMonster as { party?: true }).party, undefined);
    const target = fitMapTarget({ bounds: { w: 60, h: 40 }, revealed: revealedMask({ w: 60, h: 40 }, "s1", projected.fogTiles), tokens: Object.values(projected.tokens), sceneId: "s1" });
    // Revealed 2..10 x 2..8 and the hero at 40..41 x 30..31, a cell of room around them.
    assert.deepEqual(target, { x: 1, y: 1, width: 41, height: 31 });
    assert.deepEqual(
      fitMapTarget({ bounds: { w: 60, h: 40 }, revealed: null, tokens: Object.values(projected.tokens), sceneId: "s1" }),
      { x: 0, y: 0, width: 60, height: 40 },
      "with fog off, the whole scene",
    );
  });

  test("the scene's bounds alone, as they come over the wire, say that the DM shows all of it", () => {
    for (const [w, h] of [[40, 30], [39, 41], [1, 200]] as const) {
      const all = JSON.parse(JSON.stringify({ k: "view", ...wholeView({ w, h }) })) as typeof view;
      assert.ok(showsWhole(all, { w, h }));
      for (const other of [{ ...all, x: all.x + 0.01 }, { ...all, y: all.y - 0.01 }, { ...all, w: w * 1.001 }, { ...all, h: h * 0.999 }, { ...all, iso: { turn: 0, vw: w, vh: h } }]) assert.ok(!showsWhole(other, { w, h }), JSON.stringify(other));
      assert.ok(!showsWhole(all, { w: w + 1, h }), "another floor's");
    }
  });

  test("a changed area refits at most once every 2 s", () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    const b = { x: 0, y: 0, width: 20, height: 10 };
    assert.equal(refitAt({ target: a, applied: a, appliedAt: 0, now: 100 }), null, "nothing new");
    assert.equal(refitAt({ target: b, applied: a, appliedAt: 0, now: 5_000 }), 5_000, "long enough ago: at once");
    assert.equal(refitAt({ target: b, applied: a, appliedAt: 4_000, now: 4_500 }), 4_000 + REFIT_MS, "else when 2 s have passed");
    assert.equal(refitAt({ target: a, applied: null, appliedAt: 0, now: 10 }), 10, "the first fit is at once");
  });
});

describe("the map under the turn and the date", () => {
  const TV = { width: 1920, height: 1080 };

  test("Follow the DM fits the DM's area under them, in either view", () => {
    const clear = clearUnder(TV, 83, 1.5);
    assert.deepEqual(clear, { top: 83, right: 0, bottom: 0, left: 0 });
    const topOf = (cam: { y: number; scale: number }, y: number) => cam.y + y * cam.scale;
    const area = { x: 20, y: 15, w: 9, h: 19.5 };
    const flat = followCamera(TV, area, TOP_DOWN, null, null, clear);
    assert.ok(Math.abs(topOf(flat, 15 - 19.5 / 2) - 83) < 1e-6 && Math.abs(topOf(flat, 15 + 19.5 / 2) - 1080) < 1e-6);
    const iso = viewEvent({ camera: { x: 220, y: -40, scale: 40 }, viewport: { width: 400, height: 800 }, view: isometric(1) });
    const same = followCamera(TV, iso, isometric(1), null, null, clear);
    const middle = toView(isometric(1), { x: iso.x, y: iso.y });
    assert.ok(Math.abs(topOf(same, middle.y - 10) - 83) < 1e-6 && Math.abs(topOf(same, middle.y + 10) - 1080) < 1e-6);
  });

  test("a screen too low for a few squares under them keeps its whole map", () => {
    assert.equal(clearUnder({ width: 844, height: 390 }, 47, 1).top, 47);
    assert.equal(clearUnder({ width: 568, height: 180 }, 90, 1).top, 0);
    assert.equal(clearUnder(TV, 0, 1).top, 0, "nothing over the map");
  });
});

describe("a tap on the display", () => {
  test("a tap on an open handout or X-card closes it and nothing else, and the next opens the menu", () => {
    assert.equal(displayPress({ overlay: "handout", menu: false, key: null }), "closeOverlay");
    assert.equal(displayPress({ overlay: "xcard", menu: false, key: "Enter" }), "closeOverlay");
    assert.equal(displayPress({ overlay: null, menu: false, key: null }), "openMenu");
    assert.equal(displayPress({ overlay: null, menu: false, key: "Enter" }), "openMenu", "any key shows the menu");
    assert.equal(displayPress({ overlay: null, menu: true, key: null }), "closeMenu");
    assert.equal(displayPress({ overlay: null, menu: true, key: "Enter" }), "menuKey", "a remote's keys work the menu");
  });

  test("the banner says the round and who acts, as far as the table may know", () => {
    const state = room({ tokens: { g: token("g", { name: "Goblin", number: 2 }) }, characters: { ana: character("ana", { name: "Ana" }) } });
    const entries = [entry("token", { tokenId: "g" }), entry("character", { characterId: "ana" }), entry("lair", { label: "Lair action" }), entry("elsewhere", { tokenId: "gone" }), entry("named", { tokenId: "gone", label: "Ogre" })];
    const at = (activeEntryId: string | null, started = true) =>
      turnBanner({ ...state, encounter: { rev: 0, round: 3, activeEntryId, entries, started } as unknown as NonNullable<typeof state.encounter> }, new Map());
    assert.deepEqual(at("token"), { round: 3, who: { name: "Goblin", number: 2 } });
    assert.deepEqual(at("character"), { round: 3, who: { name: "Ana" } });
    assert.deepEqual(at("lair"), { round: 3, who: { name: "Lair action" } });
    assert.deepEqual(at("named"), { round: 3, who: { name: "Ogre" } });
    for (const unseen of [null, "elsewhere", "hidden"]) assert.deepEqual(at(unseen), { round: 3, who: { name: "Another creature" } }, `${unseen}`);
    assert.equal(at(null, false), null, "before the first turn");
    assert.equal(turnBanner({ ...state, encounter: null }, new Map()), null);
  });

  test("a hidden creature's turn reaches the banner as another creature's, and a disguised one's as the name players read", () => {
    const state = room({ tokens: { spy: token("spy", { name: "Nyx", visibility: "dm" }), orc: token("orc", { name: "Grukk", nameHidden: true, publicName: "Farmer" }) } });
    state.meta.settings.revealHiddenOnTurn = false;
    const banner = (acting: string) => {
      const encounter = { rev: 0, round: 1, activeEntryId: acting, entries: [entry("spy", { tokenId: "spy", hidden: true }), entry("orc", { tokenId: "orc", hadTurn: true })] } as unknown as NonNullable<typeof state.encounter>;
      const sent = projectState({ ...state, encounter }, { memberId: PREVIEW_IDS.tv, role: "player" }, { sceneId: "s1" }) as unknown as RoomState;
      return turnBanner(sent, labelsFor(sent, "player"));
    };
    assert.deepEqual(banner("spy"), { round: 1, who: { name: "Another creature" } });
    assert.deepEqual(banner("orc"), { round: 1, who: { name: "Farmer" } });
  });

  test("the round stands over the name only where a long name has no room beside it: an upright phone at its larger sizes", () => {
    for (const [width, size, stacked] of [[1920, 1.5, false], [1920, 2, false], [1280, 2, false], [844, 2, false], [390, 1, false], [390, 1.15, true], [390, 2, true], [320, 1, true]] as const) assert.equal(bannerStacks(width, 22 * size), stacked, `${width} px at ${size}`);
  });
});

describe("a handout of pages on the display", () => {
  const press = (key: string | null, paging: { page: number; bar: boolean; pages?: number }) =>
    displayPress({ overlay: "handout", menu: false, key, paging: { pages: 3, ...paging } });

  test("a tap on a document opens the bar, and a tap beside the open bar hides it", () => {
    assert.equal(press(null, { page: 0, bar: false }), "openBar");
    assert.equal(press(null, { page: 2, bar: true }), "hideBar");
  });

  test("the page keys step and stop at the ends", () => {
    for (const key of ["ArrowRight", "ArrowDown", "PageDown"]) {
      assert.equal(press(key, { page: 0, bar: false }), "nextPage", key);
      assert.equal(press(key, { page: 1, bar: false }), "nextPage", key);
      assert.equal(press(key, { page: 2, bar: false }), "none", `${key} on the last page`);
    }
    for (const key of ["ArrowLeft", "ArrowUp", "PageUp"]) {
      assert.equal(press(key, { page: 2, bar: false }), "previousPage", key);
      assert.equal(press(key, { page: 0, bar: false }), "none", `${key} on page 1`);
    }
    assert.equal(stepPage(0, 3, 1), 1);
    assert.equal(stepPage(2, 3, 1), 2, "no page after the last");
    assert.equal(stepPage(0, 3, -1), 0, "no page before the first");
  });

  test("PageUp and PageDown still step with the bar open, and stop at the ends", () => {
    assert.equal(press("PageDown", { page: 0, bar: true }), "nextPage");
    assert.equal(press("PageUp", { page: 1, bar: true }), "previousPage");
    assert.equal(press("PageDown", { page: 2, bar: true }), "none");
    assert.equal(press("PageUp", { page: 0, bar: true }), "none");
  });

  test("with the bar open the arrows move between its buttons, and Enter is left to press one", () => {
    assert.equal(press("ArrowRight", { page: 1, bar: true }), "barFocusNext");
    assert.equal(press("ArrowDown", { page: 1, bar: true }), "barFocusNext");
    assert.equal(press("ArrowLeft", { page: 1, bar: true }), "barFocusPrevious");
    assert.equal(press("ArrowUp", { page: 1, bar: true }), "barFocusPrevious");
    assert.equal(press("Enter", { page: 1, bar: true }), "barKey");
    assert.equal(press(" ", { page: 1, bar: true }), "barKey");

    // Around the enabled buttons, as in the menu, skipping a disabled page button.
    assert.equal(barMove(1, 3, "previous", 1), "next");
    assert.equal(barMove(1, 3, "next", 1), "close");
    assert.equal(barMove(1, 3, "close", 1), "previous");
    assert.equal(barMove(1, 3, "previous", -1), "close");
    assert.equal(barMove(0, 3, "next", -1), "close", "Previous page is disabled on page 1");
    assert.equal(barMove(0, 3, "close", 1), "next");
    assert.equal(barMove(2, 3, "close", 1), "previous", "Next page is disabled on the last");
    assert.deepEqual(barEnabled(0, 3), ["next", "close"]);
    assert.deepEqual(barEnabled(1, 3), ["previous", "next", "close"]);
    assert.deepEqual(barEnabled(2, 3), ["previous", "close"]);
    // A tap opened the bar, so focus is outside it: the first arrow lands where a key opening it would.
    assert.equal(barMove(0, 3, null, -1), "next");
    assert.equal(barMove(2, 3, null, 1), "close");
  });

  test("any other key opens the bar, with focus on Next page, or on Close on the last page", () => {
    assert.equal(press("Enter", { page: 0, bar: false }), "openBar");
    assert.equal(press("a", { page: 2, bar: false }), "openBar");
    assert.equal(barFirstFocus(0, 3), "next", "never the disabled Previous page");
    assert.equal(barFirstFocus(1, 3), "next");
    assert.equal(barFirstFocus(2, 3), "close");
  });

  test("a page button the new page disables hands focus to the other, never to Close", () => {
    assert.equal(barFocusAfter("next", 2, 3), "previous");
    assert.equal(barFocusAfter("previous", 0, 3), "next");
    assert.equal(barFocusAfter("next", 1, 3), null, "still enabled");
    assert.equal(barFocusAfter("close", 2, 3), null);
    assert.equal(barFocusAfter(null, 2, 3), null, "focus was not on the bar");
  });

  test("Escape hides the bar, and a second Escape closes the handout", () => {
    assert.equal(press("Escape", { page: 1, bar: true }), "hideBar");
    assert.equal(press("Escape", { page: 1, bar: false }), "closeOverlay");
  });

  test("one page is unchanged: a tap or any key closes it", () => {
    for (const key of [null, "Enter", "ArrowRight", "PageDown", "Escape"]) {
      assert.equal(press(key, { page: 0, bar: false, pages: 1 }), "closeOverlay", String(key));
      assert.equal(displayPress({ overlay: "handout", menu: false, key }), "closeOverlay", String(key));
    }
  });

  test("the X-card over a document closes first, whatever the bar", () => {
    for (const key of [null, "Enter", "ArrowRight", "Escape"]) {
      assert.equal(displayPress({ overlay: "xcard", menu: false, key, paging: { pages: 3, page: 1, bar: true } }), "closeOverlay", String(key));
    }
  });

  test("the page line, each page's name, and where a page draws fitted whole", () => {
    assert.equal(pageLine(1, 5), "Page 2 of 5");
    assert.equal(pageName("Strange letter", 1, 5), "Strange letter, page 2 of 5");
    // A Letter page on a wide TV area fills its height, centered across. A landscape page on a phone fills its width, centered down.
    assert.deepEqual(containRect({ width: 1888, height: 900 }, { width: 1584, height: 2048 }), { x: (1888 - (1584 * 900) / 2048) / 2, y: 0, width: (1584 * 900) / 2048, height: 900 });
    const phone = containRect({ width: 358, height: 700 }, { width: 2048, height: 1584 });
    assert.equal(phone.width, 358);
    assert.ok(Math.abs(phone.y - (700 - phone.height) / 2) < 1e-9 && phone.height < 300);
    assert.deepEqual(containRect({ width: 0, height: 0 }, { width: 10, height: 10 }), { x: 0, y: 0, width: 0, height: 0 }, "an area not yet laid out");
  });
});

describe("the end of a display", () => {
  test("a display paired with another room in another tab says it moved, not that the DM signed it out", () => {
    assert.equal(endedText("revoked", "ROOMBBBB").title, "This display now shows another room");
    assert.equal(endedText("revoked", null).title, "This display was signed out");
    assert.equal(endedText("deleted", "ROOMBBBB").title, "This room was deleted", "a deleted room says so whatever this device shows");
    assert.equal(endedText("denied", null).title, "The room refused this display");
  });
});

describe("following an Isometric DM (docs/design/design-v1-isometric-view.md 4.2, ISO-D17)", () => {
  const dmCam = { x: 220, y: -40, scale: 40 };
  const dmViewport = { width: 400, height: 800 };
  const heightsOf = (state: RoomState, fog: boolean) => displaySeen({ room: state, scene: state.scenes.s1!, fog });
  const eventAt = (turn: Turn) => viewEvent({ camera: dmCam, viewport: dmViewport, view: isometric(turn) });

  test("a display in Isometric at the DM's turn frames the DM's view rectangle exactly", () => {
    const e = eventAt(1);
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 400, height: 800 }]) {
      const cam = followCamera(viewport, e, isometric(1), null);
      const mid = toView(isometric(1), { x: e.x, y: e.y });
      const tl = screenToView(cam, { x: 0, y: 0 });
      const br = screenToView(cam, { x: viewport.width, y: viewport.height });
      assert.ok(tl.x <= mid.x - 5 + 1e-9 && br.x >= mid.x + 5 - 1e-9 && tl.y <= mid.y - 10 + 1e-9 && br.y >= mid.y + 10 - 1e-9);
      assert.ok(Math.abs(br.x - tl.x - 10) < 1e-6 || Math.abs(br.y - tl.y - 20) < 1e-6, "one side fits exactly");
    }
  });

  test("a revealed platform outside the box at 0 but inside the DM's rectangle is in the fit, of a Top-down display too", () => {
    const e = eventAt(0);
    const ground = followGround(e, null);
    // A tall platform just past the box's far edge toward the viewer: its ground lies below the rectangle, its top rises into it.
    const below = { x: Math.floor(ground.x + ground.width) + 1, y: Math.floor(ground.y + ground.height) + 1 };
    const state = world({ blockMovement: false, heights: raised(below.x, below.y, below.x + 1, below.y + 1, 150) });
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 60, h: 60 }, fogEnabled: true };
    reveal(state, "s1", { x: 0, y: 0, w: 60, h: 60 });
    const grown = followGround(e, heightsOf(state, true));
    assert.ok(grown.x + grown.width >= below.x + 1 && grown.y + grown.height >= below.y + 1, `${JSON.stringify(grown)} holds ${JSON.stringify(below)}`);
    const cam = followCamera({ width: 1920, height: 1080 }, e, TOP_DOWN, heightsOf(state, true));
    const br = toWorld(TOP_DOWN, screenToView(cam, { x: 1920, y: 1080 }));
    assert.ok(br.x >= below.x + 1 - 1e-9 && br.y >= below.y + 1 - 1e-9, "the Top-down display shows the platform");
  });

  test("the DM's whole map is the whole map on a display in another view, as large as its screen has room for", () => {
    const [bounds, tv] = [{ w: 40, h: 30 }, { width: 1920, height: 1080 }];
    const whole = { x: 0, y: 0, width: bounds.w, height: bounds.h } as Rect;
    for (const [dm, shown] of [[isometric(0), TOP_DOWN], [isometric(1), isometric(2)], [TOP_DOWN, isometric(0)]] as const) {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        const e = viewEvent({ camera: fitRect(viewport, viewBox(dm, whole), 24), viewport, view: dm });
        assert.deepEqual(followCamera(tv, e, shown, null, bounds), fitRect(tv, viewBox(shown, whole), 0));
      }
    }
  });

  test("whatever the DM pans to, a display in another view shows all of the scene that they see, at a zoom that goes by theirs alone, and in the same view it frames theirs as before", () => {
    const random = rng(9);
    const [bounds, tv] = [{ w: 40, h: 30 }, { width: 1920, height: 1080 }];
    const views = [TOP_DOWN, isometric(0), isometric(1), isometric(3)];
    let edges = 0;
    for (let round = 0; round < 400; round++) {
      const [dm, shown] = [views[Math.floor(random() * 4)]!, views[Math.floor(random() * 4)]!];
      const [viewport, scale] = [random() < 0.5 ? { width: 1440, height: 900 } : { width: 390, height: 844 }, 15 + random() * 120];
      const pans = [0, 1, 2].map(() => {
        const middle = toView(dm, { x: random() * bounds.w, y: random() * bounds.h });
        return { x: viewport.width / 2 - middle.x * scale, y: viewport.height / 2 - middle.y * scale, scale };
      });
      const cams = pans.map((camera) => {
        const e = viewEvent({ camera, viewport, view: dm });
        const cam = followCamera(tv, e, shown, null, bounds);
        const flat = dm.kind === "topDown" && shown.kind === "topDown";
        if (flat || (dm.kind === "isometric" && shown.kind === "isometric" && dm.turn === shown.turn)) {
          assert.deepEqual(cam, followCamera(tv, e, shown));
          return cam;
        }
        for (let i = 0; i < 40; i++) {
          const at = toWorld(dm, screenToView(camera, { x: random() * viewport.width, y: random() * viewport.height }));
          if (at.x < 0 || at.y < 0 || at.x > bounds.w || at.y > bounds.h) {
            edges++;
            continue;
          }
          const p = toView(shown, at);
          const [x, y] = [cam.x + p.x * cam.scale, cam.y + p.y * cam.scale];
          assert.ok(x > -1e-6 && y > -1e-6 && x < tv.width + 1e-6 && y < tv.height + 1e-6, `round ${round}: ${at.x}, ${at.y} at ${x}, ${y}`);
        }
        return cam;
      });
      for (const cam of cams) assert.ok(Math.abs(cam.scale / cams[0]!.scale - 1) < 1e-9, `round ${round}: a pan zooms the display`);
    }
    assert.ok(edges > 5000, `${edges} spots past the scene's edge`);
  });

  test("security: one DM camera and shared fog over different hidden heights give the same event and fit", () => {
    const random = rng(5);
    for (let round = 0; round < 8; round++) {
      const turn = (round % 4) as Turn;
      const e = eventAt(turn);
      const shown: Record<string, number> = {};
      const a: Record<string, number> = {};
      const b: Record<string, number> = {};
      for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
          if (x < 20) shown[`${x},${y}`] = Math.round(random() * 8) * 5;
          else {
            a[`${x},${y}`] = Math.round(random() * 20) * 5;
            b[`${x},${y}`] = Math.round(random() * 20) * 5 - 30;
          }
        }
      }
      const fits = [{ ...shown, ...a }, { ...shown, ...b }].map((heights) => {
        const state = world({ blockMovement: false, heights });
        state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 40, h: 40 }, fogEnabled: true };
        reveal(state, "s1", { x: 0, y: 0, w: 20, h: 40 });
        const seen = heightsOf(state, true);
        return [followCamera({ width: 1280, height: 720 }, e, isometric(((turn + 1) % 4) as Turn), seen), followCamera({ width: 1280, height: 720 }, e, TOP_DOWN, seen)];
      });
      assert.deepEqual(fits[0], fits[1], `round ${round}`);
    }
  });
});

describe("the display menu's Volume", () => {
  test("the level holds, and Off while muted, which keeps the level", () => {
    for (const level of [25, 50, 75, 100] as const) assert.deepEqual([volumeChosen(true, level), volumeChosen(false, level)], [level, "off"]);
  });
  test("the choices are Off then 25, 50, 75 and 100", () => {
    assert.deepEqual([...VOLUME_CHOICES], ["off", 25, 50, 75, 100]);
  });
});
