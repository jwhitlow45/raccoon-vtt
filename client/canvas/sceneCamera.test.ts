import assert from "node:assert/strict";
import { test } from "node:test";
import { room, scene, token } from "#shared/testutil.ts";
import { cameraForView, fitRect, NO_INSETS, rectClear, viewToScreen, type Camera, type Rect, type Size } from "../lib/camera.ts";
import { RoomScope } from "../state/scope.ts";
import { isometric, TOP_DOWN, toView, viewBox, type View } from "../lib/view.ts";
import { boardPickFor, DrawnHeightsMemo } from "./boardPick.ts";
import { fitSlot, openFramed } from "./fitSlot.ts";
import type { Worked } from "./ownView.ts";
import { middleOf, focusOn, type FirstFocus } from "./firstView.ts";
import { acrossFirst, afterPress, fitScene, fitUnder, holdViewStill, keepFitOnFloor, openFirst, openSceneCamera, refitAcrossView, refitted, screenHeld, seatBox, SETTLE_MS, settleNow, type Board, type Fit, type Lent, type Settle } from "./sceneCamera.ts";

/** A camera on ground everyone knows. */
const plainly = (cam: Camera): Worked => ({ cam, out: cam });

// Run the scene and view effects in their real commit order (the scene's
// first, as Stage declares them). Camera math and ground picking stay real,
// so a double conversion moves the measured target.
function commit(before: View, shown: View, changedScene: boolean, saved = true) {
  const size = { width: 920, height: 800 };
  const target = { x: 12, y: 9, zoom: 40 };
  const current = scene("cavern", { bounds: { w: 24, h: 20 }, ...(saved ? { defaultView: target } : {}) });
  const state = room({ scenes: { cavern: current } });
  const camRef = { current: cameraForView(size, toView(before, target), target.zoom) as Camera | null };
  const viewSeen = { current: before };
  const cameras: Camera[] = [];
  const fitted = plainly(cameraForView(size, toView(shown, target), target.zoom));
  // A fit still standing from before a same-scene turn: the turn moves the camera off it.
  const fittedRef = { current: (changedScene ? null : fitted) as typeof fitted | null };
  const pendingCam = { current: null as Camera | null };
  const show = (c: Camera) => { camRef.current = c; cameras.push(c); };
  const shownRef = { current: shown };
  openSceneCamera({
    size, scene: current, shown: shownRef, viewSeen, cameraScene: { current: changedScene ? "previous" : current.id }, sceneNow: (id) => state.scenes[id], pendingCam, fitted: fittedRef, cam: camRef,
    groundKnown: () => 0,
    fit: () => { assert.equal(saved, false); return fitted; },
    setCam: ({ cam }) => show(cam),
  });
  const heights = new DrawnHeightsMemo();
  holdViewStill({
    shown, viewSeen, pendingCam, cam: camRef, size: { current: size }, fitted: fittedRef, insets: NO_INSETS,
    pick: (view, camera, s) => boardPickFor({ room: state, scene: current, role: "dm", fog: false, view, camera, lowPower: false, canvasHeight: s.height }, heights),
    selected: () => undefined,
    stands: () => true,
    turns: (_was, to) => show("cam" in to ? to.cam : to),
  });
  return { cam: camRef.current!, cameras, size, target, fittedRef };
}

test("FU40-B ISOA-5: a new scene's saved camera is not converted again from the previous scene's turn", () => {
  for (const before of [isometric(3), TOP_DOWN, isometric(0), isometric(1), isometric(2)]) {
    const shown = isometric(0);
    const { cam, cameras, size, target } = commit(before, shown, true);
    const center = viewToScreen(cam, toView(shown, target));
    assert.deepEqual(center, { x: size.width / 2, y: size.height / 2 }, `from ${JSON.stringify(before)}: saved center moved to ${JSON.stringify(center)}`);
    assert.equal(cameras.length, 1, "only the scene's saved camera is applied");
  }
});

test("FU40-B ISOA-5: a new scene's fit also stays in that scene's view", () => {
  const shown = isometric(0);
  const { cam, cameras, size, target } = commit(isometric(3), shown, true, false);
  assert.deepEqual(cam, cameraForView(size, toView(shown, target), target.zoom));
  assert.equal(cameras.length, 1, "the fitted camera is not converted a second time");
});

test("FU40-B ISOA-5: turning inside the same scene still holds its center and zoom", () => {
  const shown = isometric(0);
  const { cam, cameras, size, target, fittedRef } = commit(isometric(3), shown, false);
  const center = viewToScreen(cam, toView(shown, target));
  assert.ok(Math.abs(center.x - size.width / 2) < 1e-9 && Math.abs(center.y - size.height / 2) < 1e-9);
  assert.equal(cam.scale, 40);
  assert.equal(cameras.length, 1, "the same-scene turn applies its camera");
  assert.equal(fittedRef.current, null, "the turned camera is no longer the fit");
});

/**
 * Stage's opening effect as it runs on each commit of a size or a scene
 * (fitSlot.ts `openFramed`), with a fit that records what it was asked to
 * frame.
 */
function canvas(scope: RoomScope) {
  const cameraScene = { current: null as string | null };
  const framed: (Rect | null)[] = [];
  const cameras: Camera[] = [];
  /** Whether each opened on a view picked for it. */
  const picked: boolean[] = [];
  const open = (size: Size | null, s: ReturnType<typeof scene>) => {
    openFramed(scope.get(fitSlot), {
      size, scene: s, shown: { current: TOP_DOWN }, viewSeen: { current: TOP_DOWN }, cameraScene, sceneNow: () => undefined, pendingCam: { current: null }, fitted: { current: null }, cam: { current: null },
      groundKnown: () => 0,
      fit: (frame) => {
        framed.push(frame);
        return plainly({ x: 0, y: 0, scale: 10 });
      },
      fitMap: () => assert.fail("no page before this one"),
      lends: () => assert.fail("no page before this one"),
      at: () => assert.fail("no page before this one"),
      shows: () => assert.fail("no page before this one"),
      setCam: ({ cam }, chosen) => { cameras.push(cam); picked.push(chosen); },
    });
  };
  return { open, framed, cameras, picked };
}

const ENTRANCE = { x: 2, y: 20, width: 14, height: 13 };
const SIZE = { width: 920, height: 800 };

test("DG-C DG-OPUS-27: a canvas sized late frames the entrance once its size comes, and only once", () => {
  const scope = new RoomScope();
  const crypt = scene("crypt", { bounds: { w: 50, h: 50 } });
  const c = canvas(scope);
  scope.get(fitSlot).frameOnOpen = { sceneId: crypt.id, rect: ENTRANCE };
  c.open(null, crypt);
  assert.deepEqual(c.framed, [], "no size, no opening");
  c.open(SIZE, crypt);
  assert.deepEqual(c.framed, [ENTRANCE]);
  c.open({ width: 600, height: 800 }, crypt);
  assert.deepEqual(c.framed, [ENTRANCE], "a new size on the open scene is not a new opening");
  assert.equal(scope.get(fitSlot).frameOnOpen, null);
  assert.deepEqual(c.picked, [true]);
});

test("DG-C DG-OPUS-27: a scene with a saved view opening first drops the request, so the new scene opens on a plain fit", () => {
  const scope = new RoomScope();
  const crypt = scene("crypt", { bounds: { w: 50, h: 50 } });
  const arena = scene("arena", { bounds: { w: 20, h: 20 }, defaultView: { x: 10, y: 10, zoom: 40 } });
  const c = canvas(scope);
  c.open(SIZE, scene("start", { bounds: { w: 30, h: 20 } }));
  scope.get(fitSlot).frameOnOpen = { sceneId: crypt.id, rect: ENTRANCE };
  c.open(SIZE, arena);
  assert.equal(scope.get(fitSlot).frameOnOpen, null, "taken by the saved view's opening, which never fits");
  c.open(SIZE, crypt);
  assert.deepEqual(c.framed, [null, null], "the start scene and the generated one both fit whole");
  assert.deepEqual(c.picked, [false, true, false], "only the saved view counts as the DM's own");
});

test("DG-C DG-OPUS-27: View as a player, its own scope, opens the same scene on a plain fit and leaves the DM's request", () => {
  const dm = new RoomScope();
  const preview = new RoomScope();
  const crypt = scene("crypt", { bounds: { w: 50, h: 50 } });
  dm.get(fitSlot).frameOnOpen = { sceneId: crypt.id, rect: ENTRANCE };
  const player = canvas(preview);
  player.open(SIZE, crypt);
  assert.deepEqual(player.framed, [null]);
  const own = canvas(dm);
  own.open(SIZE, crypt);
  assert.deepEqual(own.framed, [ENTRANCE]);
});

test("a switch to another floor of the same scene keeps the camera, and another scene or a scene of one floor opens anew (docs/design/design-v1-floors.md 7.3)", () => {
  const size = { width: 920, height: 800 };
  const panned: Camera = { x: -300, y: -120, scale: 55 };
  const floor = (id: string, level: number, of?: string) => scene(id, { name: "Tower", bounds: { w: 24, h: 20 }, defaultView: { x: 4, y: 4, zoom: 30 }, floor: { ...(of ? { of } : {}), level, name: id } });
  const run = (shown: ReturnType<typeof scene>[], now: Readonly<Record<string, ReturnType<typeof scene>>> = {}) => {
    const cameraScene = { current: null as string | null };
    const cam = { current: null as Camera | null };
    const opened: Camera[] = [];
    for (const s of shown) {
      openSceneCamera({
        size, scene: s, shown: { current: TOP_DOWN }, viewSeen: { current: TOP_DOWN }, cameraScene, sceneNow: (id) => now[id], pendingCam: { current: null }, fitted: { current: null }, cam,
        groundKnown: () => 0,
        fit: () => plainly({ x: 0, y: 0, scale: 10 }),
        setCam: ({ cam: c }) => opened.push(c),
      });
      // The viewer pans after each opening.
      cam.current = panned;
    }
    return { opened: opened.length, cam: cam.current, at: cameraScene.current };
  };
  // A DM's floors name their main floor, a player's carry none and share the scene's name.
  assert.deepEqual(run([floor("ground", 0, "ground"), floor("upper", 1, "ground"), floor("ground", 0, "ground")]), { opened: 1, cam: panned, at: "ground" });
  assert.deepEqual(run([floor("ground", 0), floor("upper", 1)]), { opened: 1, cam: panned, at: "upper" });
  assert.equal(run([floor("ground", 0, "ground"), floor("keep", 1, "keep")]).opened, 2, "floors of another scene open on their own view");
  assert.equal(run([scene("cave"), scene("crypt")]).opened, 2, "scenes of one floor each open on their own view");
  assert.equal(run([floor("ground", 0, "ground"), scene("cave")]).opened, 2);
  // The scene opened while it had one floor, and has come by more, or by another name, since.
  assert.deepEqual(run([scene("ground"), floor("upper", 1, "ground")], { ground: floor("ground", 0, "ground") }), { opened: 1, cam: panned, at: "upper" });
  assert.deepEqual(run([scene("ground"), floor("upper", 1)], { ground: floor("ground", 0) }), { opened: 1, cam: panned, at: "upper" });
  assert.deepEqual(run([{ ...floor("ground", 0), name: "Old tower" }, floor("upper", 1)], { ground: floor("ground", 0) }), { opened: 1, cam: panned, at: "upper" });
  assert.equal(run([scene("cave"), floor("upper", 1, "ground")], { cave: scene("cave") }).opened, 2, "a scene that still has one floor is another scene");
  assert.deepEqual(run([floor("ground", 0, "ground"), floor("upper", 1, "ground"), scene("ground")]), { opened: 1, cam: panned, at: "ground" }, "its only other floor is gone");
  assert.equal(run([floor("ground", 0, "ground"), floor("upper", 1, "ground"), scene("cave")]).opened, 2, "and another scene opens then");
});

test("UIPOLISH: a map still at its fit stays a fit across a view switch that would cut its corners, and a moved camera keeps its zoom", () => {
  const size = { width: 390, height: 844 };
  const box = { x: 0, y: 0, width: 14, height: 9 };
  const iso = isometric(0);
  const topDown = fitRect(size, viewBox(TOP_DOWN, box), 24, NO_INSETS);
  const refitted = fitRect(size, viewBox(iso, box), 24, NO_INSETS);
  const held = fitRect(size, viewBox(TOP_DOWN, box), 24, NO_INSETS);
  const ask = (before: Camera, fitted: Worked | null, held: Camera) =>
    refitAcrossView({ before, held, fitted, size, clear: NO_INSETS, box: () => viewBox(iso, box), fit: () => plainly(refitted) });
  assert.ok(!rectClear(held, viewBox(iso, box), size, NO_INSETS), "held at its top-down zoom, the diamond runs past the phone's edges");
  assert.deepEqual(ask(topDown, plainly(topDown), held), plainly(refitted));
  assert.equal(ask({ ...topDown, x: topDown.x + 5 }, plainly(topDown), held), null, "a camera the viewer moved is held");
  assert.equal(ask(topDown, null, held), null, "no fit stands");
  assert.equal(ask(topDown, plainly(topDown), refitted), null, "a held camera that shows the whole box is kept");
});

test("LP52-ISO-BACK: Isometric back to Top-down refits a map still at its Isometric fit, and a camera the viewer moved keeps its place both ways", () => {
  const size = { width: 390, height: 844 };
  const rect = { x: 0, y: 0, width: 14, height: 9 };
  const current = scene("hall", { bounds: { w: 14, h: 9 } });
  const state = room({ scenes: { hall: current } });
  const heights = new DrawnHeightsMemo();
  const fitIn = (view: View) => plainly(fitRect(size, viewBox(view, rect), 24, NO_INSETS));
  const topFit = fitIn(TOP_DOWN);
  const isoFit = fitIn(isometric(0));
  assert.ok(topFit.cam.scale > isoFit.cam.scale, "Top-down's fit zooms in past the Isometric one");

  // One switch, as Stage's effect runs it.
  const switchTo = (from: View, to: View, start: Camera, fitted: Worked | null) => {
    const camRef = { current: start as Camera | null };
    const fittedRef = { current: fitted as Worked | null };
    const viewSeen = { current: from };
    holdViewStill({
      shown: to, viewSeen, pendingCam: { current: null }, cam: camRef, size: { current: size }, fitted: fittedRef, insets: NO_INSETS,
      pick: (view, camera, s) => boardPickFor({ room: state, scene: current, role: "dm", fog: false, view, camera, lowPower: false, canvasHeight: s.height }, heights),
      selected: () => undefined,
      stands: () => true,
      refit: (before, held, leaving) =>
        refitAcrossView({ before, held, leaving, fitted: fittedRef.current, size, clear: NO_INSETS, box: () => viewBox(to, rect), fit: () => fitIn(to) }),
      turns: (_was, to) => { camRef.current = "cam" in to ? to.cam : to; },
    });
    return { cam: camRef.current!, fitted: fittedRef.current };
  };

  const into = switchTo(TOP_DOWN, isometric(0), topFit.cam, topFit);
  assert.deepEqual(into.cam, isoFit.cam, "into Isometric a map at its fit refits");
  const back = switchTo(isometric(0), TOP_DOWN, into.cam, into.fitted);
  assert.deepEqual(back.cam, topFit.cam, "back to Top-down the map refits instead of staying at the Isometric zoom");
  assert.deepEqual(back.fitted, topFit);

  const moved = { ...topFit.cam, x: topFit.cam.x + 5, scale: topFit.cam.scale * 1.5 };
  const movedIn = switchTo(TOP_DOWN, isometric(0), moved, topFit);
  assert.equal(movedIn.cam.scale, moved.scale, "a moved camera keeps its zoom into Isometric");
  const movedBack = switchTo(isometric(0), TOP_DOWN, movedIn.cam, movedIn.fitted);
  assert.equal(movedBack.cam.scale, moved.scale, "and back to Top-down");
  assert.equal(movedBack.fitted, null);

  const turned = switchTo(isometric(0), isometric(1), isoFit.cam, isoFit);
  assert.equal(turned.cam.scale, isoFit.cam.scale, "a turn inside Isometric is not a way out and keeps the zoom");
});

test("a map lent from its fit still stands on it, until a hand or a new fit changes either", () => {
  const fit = { cam: { x: 10, y: 20, scale: 30 } };
  const lent = { fit, cam: { x: -200, y: 20, scale: 30 } };
  assert.equal(fitUnder(fit.cam, fit, null), fit);
  assert.equal(fitUnder({ ...lent.cam }, fit, lent), fit);
  assert.equal(fitUnder({ ...fit.cam }, fit, lent), fit, "given back");
  assert.equal(fitUnder({ ...lent.cam, x: -199 }, fit, lent), null, "panned from there");
  assert.equal(fitUnder(lent.cam, fit, null), null);
  assert.equal(fitUnder(lent.cam, { cam: { ...fit.cam } }, lent), null, "fitted again since");
  assert.equal(fitUnder(lent.cam, null, lent), null, "a move of the app's took the map elsewhere");
});

/*
 * A switch to a floor of another size keeps the camera, and the fit under it
 * goes on framing the same squares: each row is held against a map that
 * never left its floor.
 */
for (const view of [TOP_DOWN, isometric(1)]) {
  for (const kind of ["fit", "part", "first", "zoomed"] as const) {
    test(`a map fitted on one floor does not jump on a floor of another size as the bars change, ${view.kind}, ${kind}`, () => {
      const ground = { w: 30, h: 20 };
      const size = kind === "zoomed" ? { width: 390, height: 844 } : { width: 920, height: 800 };
      const board = (bounds: { w: number; h: number }, bottom: number, wide = size): Board => ({ size: wide, bounds, bars: { top: 52, right: 0, bottom, left: 0 }, view, ui: 1, held: null, lift: () => 0, known: () => 0 });
      const opens = () => {
        const on = board(ground, 60);
        if (kind === "fit") return fitScene(on);
        if (kind === "part") return fitScene(on, { x: 4, y: 3, width: 9, height: 8 });
        return openFirst(on, null, middleOf({ x: 0, y: 0, width: 30, height: 20 }), []);
      };
      const stays = opens();
      for (const upstairs of [{ w: 12, h: 10 }, { w: 50, h: 44 }]) {
        const fitted = { current: opens() as Fit | null };
        const lent = { current: null as Lent<Fit> | null };
        const cameraScene = { current: null as string | null };
        const cam = { current: fitted.current!.cam as Camera | null };
        const to = (id: string, bounds: { w: number; h: number }) =>
          openSceneCamera({
            size, scene: scene(id, { name: "Keep", bounds, floor: { of: "ground", level: id === "ground" ? 0 : 1, name: id } }), shown: { current: view }, viewSeen: { current: view }, cameraScene, sceneNow: () => undefined, pendingCam: { current: null }, fitted, cam,
            onFloor: () => keepFitOnFloor(fitted, lent, bounds), groundKnown: () => 0, fit: opens, setCam: ({ cam: c }) => (cam.current = c),
          });
        to("ground", ground);
        const before = cam.current!;
        to("upper", upstairs);
        assert.equal(cam.current, before, "the switch keeps the camera");
        const at = fitted.current!;
        assert.equal(fitUnder(before, at, null), at, "and the map still stands on its fit");
        // The options row of a tool opens, a panel takes half of the map, the window turns.
        for (const [bottom, wide] of [[61, size], [104, size], [420, size], [60, { width: size.height, height: size.width }]] as const) {
          const settle = wide === size ? null : settleNow(at, board(upstairs, bottom, wide), null, 0, () => false);
          assert.deepEqual((refitted(at, board(upstairs, bottom, wide), settle, 0, () => []) ?? at).cam, (refitted(stays, board(ground, bottom, wide), settle, 0, () => []) ?? stays).cam, `${upstairs.w} x ${upstairs.h}, ${bottom} px of bars, ${wide.width} px wide`);
        }
        // A turn of the view and the other view, which start from what the scene opened with.
        if (at.first && stays.first) {
          for (const [other, turned] of [[isometric(2), at.cam], [view.kind === "topDown" ? isometric(0) : TOP_DOWN, null]] as const) {
            const across = (fit: Fit, bounds: { w: number; h: number }) => acrossFirst({ ...fit, first: fit.first! }, { ...board(bounds, 60), view: other }, null, turned).cam;
            assert.deepEqual(across(at, upstairs), across(stays, ground), `${upstairs.w} x ${upstairs.h}, ${other.kind}`);
          }
        }
        to("ground", ground);
        assert.deepEqual(fitted.current, stays, "back downstairs it is the fit it was");
      }
    });
  }
}

test("a map lent from its fit is still lent on a floor of another size, and a floor of the same size changes nothing", () => {
  const size = { width: 920, height: 800 };
  const fit = fitScene({ size, bounds: { w: 30, h: 20 }, bars: NO_INSETS, view: TOP_DOWN, ui: 1, held: null, lift: () => 0, known: () => 0 });
  const fitted = { current: fit as Fit | null };
  const lent = { current: { fit, cam: { ...fit.cam, y: fit.cam.y - 90 } } as Lent<Fit> | null };
  const { current: was } = lent;
  keepFitOnFloor(fitted, lent, { w: 30, h: 20 });
  assert.equal(fitted.current, fit);
  assert.equal(lent.current, was);
  keepFitOnFloor(fitted, lent, { w: 12, h: 10 });
  assert.deepEqual(fitted.current!.target, { x: 0, y: 0, width: 30, height: 20, floor: true });
  assert.equal(fitUnder(was!.cam, fitted.current, lent.current), fitted.current, "where it was lent to");
  assert.equal(fitUnder(fit.cam, fitted.current, lent.current), fitted.current, "and given back");
});

test("a fit of a part stays one on a floor just as large, and on that floor made larger", () => {
  const size = { width: 920, height: 800 };
  const on = (w: number, h: number): Board => ({ size, bounds: { w, h }, bars: NO_INSETS, view: TOP_DOWN, ui: 1, held: null, lift: () => 0, known: () => 0 });
  const part = { x: 0, y: 0, width: 8, height: 8 };
  for (const opens of [() => fitScene(on(30, 20), part), () => openFirst(on(30, 20), part, middleOf(part), [])]) {
    const fitted = { current: opens() as Fit | null };
    const targets = () => [fitted.current!.target, ...(fitted.current!.first ? [fitted.current!.first.opened.target] : [])];
    keepFitOnFloor(fitted, { current: null }, { w: 8, h: 8 });
    for (const target of targets()) assert.deepEqual(target, part);
    const before = fitted.current!.cam;
    assert.deepEqual((refitted(fitted.current!, on(12, 12), null, 0, () => []) ?? fitted.current!).cam, before, "the DM makes the floor larger");
    keepFitOnFloor(fitted, { current: null }, { w: 30, h: 20 });
    for (const target of targets()) assert.deepEqual(target, part, "and back");
  }
});

/*
 * A scene's first view through what the layout does to it, as Stage runs
 * it: the settle read, then the refit, on a clock of its own.
 */
const START = { w: 30, h: 20 };
const CENTER = { x: 14.5, y: 9.5, width: 1, height: 1 };
const middleOnly: FirstFocus = { group: { x: 0, y: 0, width: 30, height: 20 }, anchor: CENTER };

function firstView(size: Size, opts: { bounds?: { w: number; h: number }; view?: View; focus?: FirstFocus; target?: Rect | null; bars?: Partial<Board["bars"]>; held?: Board["held"] } = {}) {
  let board: Board = { size, bounds: opts.bounds ?? START, bars: { top: 52, right: 0, bottom: 60, left: 0, ...opts.bars }, view: opts.view ?? TOP_DOWN, ui: 1, held: opts.held === undefined ? "landscape" : opts.held, lift: () => 0, known: () => 0 };
  let now = 0;
  let fit: Fit = openFirst(board, opts.target ?? null, opts.focus ?? middleOnly, []);
  let settle: Settle | null = { until: SETTLE_MS, shows: false, lineUntil: SETTLE_MS };
  const run = () => {
    settle = settleNow(fit, board, settle, now, () => false);
    const next = refitted(fit, board, settle, now, () => []);
    if (next) fit = next;
  };
  return {
    get fit() { return fit; },
    get cam() { return fit.cam; },
    get board() { return board; },
    /** Lets time pass, by default past every moment that still settles. */
    wait(ms = SETTLE_MS + 1) { now += ms; },
    change(next: Partial<Board>) {
      board = { ...board, ...next };
      run();
      return fit.cam;
    },
    ask: run,
    look(view: View, selected: Rect | null = null, turned: Camera | null = null) {
      board = { ...board, view };
      fit = acrossFirst({ ...fit, first: fit.first! }, board, selected && focusOn(selected), turned);
      return fit.cam;
    },
    shows(rect: Rect) { return rectClear(fit.cam, viewBox(board.view, rect), board.size, board.bars); },
  };
}

test("bars measured after the first frame place a first view again, at the same zoom", () => {
  const v = firstView({ width: 390, height: 844 });
  assert.deepEqual(v.cam, { x: -300, y: 88, scale: 33 });
  v.wait(100);
  assert.deepEqual(v.change({ bars: { top: 90, right: 0, bottom: 60, left: 0 } }), { x: -300, y: 107, scale: 33 }, "a turn band under the top bar");
  v.wait();
  assert.deepEqual(v.change({ bars: { top: 52, right: 0, bottom: 60, left: 0 } }), { x: -300, y: 107, scale: 33 }, "once settled, a bar that goes moves nothing");
});

test("a first view near the line is tested on the bars that come through its opening, and never after", () => {
  // 25.2 px a square under the bars alone, and 23.3 once the turn band stands under them.
  const size = { width: 1200, height: 664 };
  const v = firstView(size);
  assert.equal(v.fit.first!.zoomed, false);
  v.wait(200);
  assert.equal(v.change({ bars: { top: 90, right: 0, bottom: 60, left: 0 } }).scale, 33);
  const late = firstView(size);
  late.wait();
  const cam = late.change({ bars: { top: 90, right: 0, bottom: 60, left: 0 } });
  assert.equal(late.fit.first!.zoomed, false, "the whole map still, a little smaller");
  assert.ok(Math.abs(cam.scale - 23.3) < 0.01, `${cam.scale}`);
});

test("a tool's options jog no zoomed first view while what it centered shows, and place it again once it does not", () => {
  const own = { x: 3, y: 18, width: 1, height: 1 };
  const v = firstView({ width: 390, height: 844 }, { bounds: { w: 60, h: 40 }, focus: focusOn(own) });
  v.wait();
  const { cam } = v;
  assert.equal(v.change({ bars: { top: 52, right: 0, bottom: 150, left: 0 } }), cam, "the very same camera");
  v.change({ bars: { top: 52, right: 0, bottom: 420, left: 0 } });
  assert.notDeepEqual(v.cam, cam);
  assert.equal(v.cam.scale, 33);
  assert.ok(v.shows(own));
  // With nothing to center, the map's own middle stands for it, or every tool would move the map.
  const plain = firstView({ width: 390, height: 844 });
  plain.wait();
  const before = plain.cam;
  assert.equal(plain.change({ bars: { top: 52, right: 0, bottom: 150, left: 0 } }), before);
});

test("a new size of the scene fits it again where it stands, at once and against the covers it had", () => {
  const v = firstView({ width: 390, height: 844 });
  v.wait();
  // The grid lined up: 24 x 16 squares, where 30 x 20 were guessed.
  const cam = v.change({ bounds: { w: 24, h: 16 } });
  assert.equal(cam.scale, 33, "the side of the line it was on");
  assert.deepEqual([cam.x + 12 * 33, cam.y + 8 * 33], [195, 52 + 732 / 2], "the new middle in the middle");
  assert.deepEqual(v.fit.bounds, { w: 24, h: 16 });
  // A new middle from then on, for a switch of view too.
  assert.deepEqual(v.fit.first!.opened.focus, middleOf({ x: 0, y: 0, width: 24, height: 16 }));
  const own = { x: 3, y: 5, width: 1, height: 1 };
  const player = firstView({ width: 390, height: 844 }, { focus: focusOn(own) });
  player.wait();
  player.change({ bounds: { w: 24, h: 16 } });
  assert.deepEqual(player.fit.first!.at, own, "a token stays what it centers");
  // A new scene size is no new layout, so no cover is measured again.
  const fit = openFirst(v.board, null, middleOnly, []);
  assert.equal(settleNow(fit, { ...v.board, bounds: { w: 30, h: 20 } }, null, 0, () => false), null);
  for (const size of [{ width: 400, height: 844 }, { width: 390, height: 700 }]) assert.ok(settleNow(fit, { ...v.board, size }, null, 0, () => false), "a new size of the canvas is one");
});

test("the moment after a scene opens is its first view's alone: Fit the map pressed within it is a fit like any other", () => {
  const { board, fit } = firstView({ width: 390, height: 844 });
  const opening: Settle = { until: SETTLE_MS, shows: false, lineUntil: SETTLE_MS, opening: true };
  assert.equal(settleNow(fit, board, opening, 10, () => false), opening);
  const options = { ...board, bars: { ...board.bars, bottom: 112 } };
  const whole = fitScene(board, null, []);
  assert.equal(refitted(whole, options, settleNow(whole, options, opening, 10, () => false), 10, () => []), null, "a tool's options move it nowhere");
  // A new size starts a moment that any fit follows.
  const wider = settleNow(whole, { ...board, size: { width: 400, height: 844 } }, opening, 10, () => false)!;
  assert.equal(settleNow({ ...whole, size: { width: 400, height: 844 } }, { ...board, size: { width: 400, height: 844 } }, wider, 20, () => false), wider);
});

test("on a page that came back a token's window counts in that moment as it did before, and in any later one as on an open page", () => {
  const { board, fit } = firstView({ width: 390, height: 844 });
  const whole = fitScene(board, null, []);
  const wide = { ...board, size: { width: 400, height: 844 } };
  for (const window of [false, true]) {
    for (const [what, stands, opening] of [["a first view", fit, { opening: true }], ["Fit the map", whole, {}]] as const) {
      const back = { window, sheet: !window };
      const opens: Settle = { until: SETTLE_MS, shows: window, lineUntil: SETTLE_MS, back, ...opening };
      assert.equal(settleNow(stands, board, opens, 10, () => true), opens, what);
      const resized = settleNow(stands, wide, opens, 10, () => true)!;
      assert.deepEqual([resized.shows, resized.back], [window, back], `${what}, in a new size`);
      assert.equal(settleNow(stands, wide, opens, 10, () => false)!.shows, false, `${what}, with no window there`);
      const later = settleNow(stands, wide, resized, resized.until + 1, () => true)!;
      assert.deepEqual([later.shows, later.back], [true, undefined], `${what}, in a new size once that is over`);
    }
  }
});

test("the first press ends the moment of a page that came back, as it ends an opening's, and leaves a turned screen's", () => {
  const moment: Settle = { until: SETTLE_MS, shows: false, lineUntil: SETTLE_MS };
  assert.equal(afterPress({ ...moment, back: { window: false, sheet: false } }), null);
  assert.equal(afterPress({ ...moment, opening: true }), null);
  assert.equal(afterPress(moment), moment);
  assert.equal(afterPress(null), null);
});

test("a side panel dragged wider never tips a whole map into a zoomed one, however long the drag", () => {
  const v = firstView({ width: 920, height: 800 });
  assert.ok(Math.abs(v.cam.scale - 29.07) < 0.01);
  // It starts while the scene still settles, and goes on long past that.
  v.wait(900);
  for (let width = 920; width >= 780; width -= 10) {
    v.wait(200);
    v.change({ size: { width, height: 800 } });
    assert.equal(v.fit.first!.zoomed, false, `${width} px`);
  }
  assert.ok(Math.abs(v.cam.scale - 24.4) < 0.01, `${v.cam.scale}`);
});

test("a turned screen and a new interface size test the line again, whichever of the size and the turn comes first", () => {
  const upright = { width: 820, height: 1106 };
  const flat = { width: 1106, height: 740 };
  for (const order of [["held", "size"], ["size", "held"]] as const) {
    const v = firstView(upright, { held: "portrait", bounds: { w: 40, h: 20 } });
    assert.equal(v.fit.first!.zoomed, true);
    v.wait();
    for (const what of order) {
      v.change(what === "held" ? { held: "landscape" } : { size: flat });
      v.wait(50);
    }
    assert.equal(v.fit.first!.zoomed, false, order.join(" then "));
    v.wait();
    v.change({ size: { ...flat, width: 900 } });
    assert.equal(v.fit.first!.zoomed, false, "a resize after it keeps the side");
  }
  const v = firstView({ width: 920, height: 800 });
  v.wait();
  assert.equal(v.change({ ui: 2, bars: { top: 104, right: 0, bottom: 120, left: 0 } }).scale, 66);
  v.wait();
  assert.ok(v.change({ ui: 1, bars: { top: 52, right: 0, bottom: 60, left: 0 } }).scale < 30);
});

test("a browser that never says how it is held keeps its side through every resize", () => {
  const v = firstView({ width: 820, height: 1106 }, { held: null, bounds: { w: 40, h: 20 } });
  v.wait();
  v.change({ size: { width: 1106, height: 740 } });
  assert.equal(v.fit.first!.zoomed, true);
  const { screen } = globalThis as { screen?: unknown };
  const put = (value: unknown) => Object.defineProperty(globalThis, "screen", { value, configurable: true, writable: true });
  try {
    for (const [value, held] of [[undefined, null], [{}, null], [{ orientation: {} }, null], [{ orientation: { type: "portrait-secondary" } }, "portrait"], [{ orientation: { type: "landscape-primary" } }, "landscape"]] as const) {
      put(value);
      assert.equal(screenHeld(), held);
    }
  } finally {
    put(screen);
  }
});

test("a whole map in Isometric stays whole while a tool shows it from above, and again after", () => {
  // 40 x 30 beside a side panel at 1440 x 900: whole in both views, though from above it lies just under the line.
  const v = firstView({ width: 1080, height: 893 }, { bounds: { w: 40, h: 30 }, view: isometric(0) });
  const iso = v.cam;
  assert.ok(Math.abs(iso.scale - 20.85) < 0.01, `${iso.scale}`);
  v.wait();
  const above = v.look(TOP_DOWN);
  assert.ok(above.scale < 24.75 && above.scale > 24, `${above.scale}`);
  assert.ok(v.shows({ x: 0, y: 0, width: 40, height: 30 }));
  assert.deepEqual(v.look(isometric(0)), iso);
});

test("a switch holds the selected token and what the scene opened with, and never the fog revealed since", () => {
  const own = { x: 12, y: 8, width: 1, height: 1 };
  const picked = { x: 14, y: 3, width: 1, height: 1 };
  const target = { x: 11, y: 7, width: 3, height: 3 };
  const v = firstView({ width: 390, height: 844 }, { focus: focusOn(own), target });
  const opened = v.cam;
  v.wait();
  const seen: Camera[] = [];
  for (let i = 0; i < 10; i++) {
    seen.push(v.look(i % 2 === 0 ? isometric(0) : TOP_DOWN, picked));
    assert.deepEqual(v.fit.target, { x: 11, y: 2, width: 5, height: 8 });
    assert.ok(v.shows(own) && v.shows(picked), `switch ${i + 1}`);
    assert.deepEqual(seen[i], seen[i % 2], "the same two cameras each time");
  }
  v.look(TOP_DOWN, { x: 13, y: 12, width: 1, height: 1 });
  assert.deepEqual(v.fit.target, { x: 11, y: 7, width: 4, height: 7 }, "another token picked grows what the scene opened with, not the last frame");
  assert.deepEqual(v.look(TOP_DOWN), opened, "with nothing selected, the opening's own frame");
});

test("a zoomed view centers the selected token on a switch, one near the map's edge whole", () => {
  const v = firstView({ width: 390, height: 844 });
  v.wait();
  for (const picked of [{ x: 20, y: 0, width: 1, height: 1 }, { x: 29, y: 19, width: 1, height: 1 }, { x: -3, y: 9, width: 2, height: 2 }]) {
    for (const view of [isometric(1), TOP_DOWN]) {
      v.look(view, picked);
      assert.equal(v.fit.first!.zoomed, true);
      assert.ok(v.shows(picked), JSON.stringify({ picked, view }));
    }
  }
});

test("a turn inside Isometric holds its point while what the view centered shows, and the first view goes on from there", () => {
  const own = { x: 12, y: 8, width: 1, height: 1 };
  const v = firstView({ width: 390, height: 844 }, { focus: focusOn(own), view: isometric(0) });
  v.wait();
  const kept = { ...v.cam, x: 195 - viewBox(isometric(1), own).x * v.cam.scale, y: 300 - viewBox(isometric(1), own).y * v.cam.scale };
  assert.equal(v.look(isometric(1), null, kept), kept);
  assert.equal(v.look(TOP_DOWN).scale, 33, "still a first view");
  v.look(isometric(0));
  const lost = { ...kept, x: kept.x - 2_000 };
  assert.notEqual(v.look(isometric(1), null, lost), lost);
  assert.ok(v.shows(own));
});

test("a plain fit asks nothing of the line: Fit the map still frames the whole target through a turn", () => {
  const board: Board = { size: { width: 390, height: 844 }, bounds: START, bars: { top: 52, right: 0, bottom: 60, left: 0 }, view: TOP_DOWN, ui: 1, held: "portrait", lift: () => 0, known: () => 0 };
  const fit = fitScene(board);
  assert.ok(Math.abs(fit.cam.scale - 11.4) < 0.01);
  const turned: Board = { ...board, size: { width: 844, height: 390 }, held: "landscape" };
  assert.equal(settleNow(fit, { ...board, held: "landscape" }, null, 0, () => false), null, "the turn alone is nothing to it");
  const next = refitted(fit, turned, settleNow(fit, turned, null, 0, () => false), 0, () => [])!;
  assert.equal(next.first, undefined);
  assert.ok(rectClear(next.cam, viewBox(TOP_DOWN, { x: 0, y: 0, width: 30, height: 20 }), turned.size, turned.bars));
});

test("the switch tells the refit whether the selected token showed, and a turn inside Isometric from a change of view", () => {
  const current = scene("hall", { bounds: { w: 30, h: 20 } });
  const goblin = token("goblin", { sceneId: current.id, x: 4, y: 4 });
  const state = room({ scenes: { hall: current }, tokens: { goblin } });
  const heights = new DrawnHeightsMemo();
  const size = { width: 390, height: 844 };
  const asked: unknown[] = [];
  const go = (from: View, to: View, cam: Camera, selected = true) =>
    holdViewStill({
      shown: to, viewSeen: { current: from }, pendingCam: { current: null }, cam: { current: cam }, size: { current: size }, fitted: { current: null }, insets: { top: 52, right: 0, bottom: 60, left: 0 },
      pick: (view, camera, s) => boardPickFor({ room: state, scene: current, role: "dm", fog: false, view, camera, lowPower: false, canvasHeight: s.height }, heights),
      selected: () => (selected ? goblin : undefined),
      stands: () => true,
      refit: (_before, _held, _leaving, now) => { asked.push(now); return null; },
      turns: () => {},
    });
  go(TOP_DOWN, isometric(0), { x: 0, y: 0, scale: 33 });
  go(TOP_DOWN, isometric(0), { x: 0, y: -132, scale: 33 });
  go(TOP_DOWN, isometric(0), { x: 0, y: 0, scale: 33 }, false);
  go(isometric(0), isometric(1), { x: 100, y: 100, scale: 33 });
  assert.deepEqual(asked, [[false, true, TOP_DOWN], [false, false, TOP_DOWN], [false, false, TOP_DOWN], [true, true, isometric(0)]].map(([turn, selected, from]) => ({ turn, selected, from })));
});

test("a view switch says what the map was, whatever it turns around, and nothing where the map is fitted anew", () => {
  const current = scene("hall", { bounds: { w: 30, h: 30 } });
  const size = { width: 390, height: 844 };
  const start = { x: -200, y: -100, scale: 33 };
  const heights = new DrawnHeightsMemo();
  const helds: Camera[] = [];
  const go = (x: number | null, refit: Worked | null = null, pending: Camera | null = null) => {
    const goblin = token("goblin", { sceneId: current.id, x: x ?? 0, y: 14 });
    const state = room({ scenes: { hall: current }, tokens: { goblin } });
    const told: unknown[] = [];
    holdViewStill({
      shown: isometric(1), viewSeen: { current: TOP_DOWN }, pendingCam: { current: pending }, cam: { current: start }, size: { current: size }, fitted: { current: null }, insets: NO_INSETS,
      pick: (view, camera, s) => boardPickFor({ room: state, scene: current, role: "dm", fog: false, view, camera, lowPower: false, canvasHeight: s.height }, heights),
      selected: () => (x === null ? undefined : goblin),
      stands: () => true,
      refit: () => refit,
      turns: (was, to, held) => {
        told.push(["cam" in to, was]);
        helds.push(held);
        if (!("cam" in to)) assert.equal(to, held);
      },
    });
    return told;
  };
  assert.deepEqual(go(8), [[false, { camera: start, view: TOP_DOWN }]]);
  const panned = { ...start, x: -190 };
  assert.deepEqual(go(8, null, panned), [[false, { camera: panned, view: TOP_DOWN }]], "a pan still to be drawn counts");
  assert.deepEqual(go(null), [[false, { camera: start, view: TOP_DOWN }]], "nothing is selected, and the ground in the middle can be raised where players do not know it");
  assert.deepEqual(go(8, plainly(start)), [[true, { camera: start, view: TOP_DOWN }]], "the map is fitted anew");
  assert.deepEqual(helds.at(-1), helds[0], "and hears of the camera that would have kept what it showed");
});

test("a first view's tokens stand in Isometric where they draw, a creature in the air at its own height", () => {
  const current = scene("hall", { bounds: { w: 30, h: 20 } });
  const bat = token("bat", { sceneId: current.id, x: 4, y: 4, elevation: 30 });
  const rat = token("rat", { sceneId: current.id, x: 9, y: 9 });
  const state = room({ scenes: { hall: current }, tokens: { bat, rat } });
  const pickOf = (view: View) => boardPickFor({ room: state, scene: current, role: "dm", fog: false, view, camera: { x: 0, y: 0, scale: 23 }, lowPower: false, canvasHeight: 844 }, new DrawnHeightsMemo());
  const at = (x: number, y: number) => ({ x, y, width: 1, height: 1 });
  const seat = (view: View, ...bodies: (typeof bat)[]) => seatBox(pickOf(view), bodies, () => true);
  assert.deepEqual(seat(TOP_DOWN, bat), viewBox(TOP_DOWN, at(4, 4)));
  const iso = isometric(0);
  const flat = viewBox(iso, at(4, 4));
  const raised = seat(iso, bat);
  assert.ok(Math.abs(flat.y - raised.y - 6 * 0.8660254037844386) < 1e-9 && raised.height === flat.height, JSON.stringify({ flat, raised }));
  assert.deepEqual(seat(iso, rat), viewBox(iso, at(9, 9)));
  assert.equal(seat(iso, rat, bat).y, raised.y, "a group reaches up to its highest");
});
