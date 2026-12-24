import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTIC, GROUND, UPPER, onThornsTurn, run, thornToken, tower, withOpening, withStairs } from "#shared/floorLinksTestutil.ts";
import type { FloorLink, RoomState } from "#shared/model.ts";
import { viewPointOf } from "../../canvas/isoPlace.ts";
import { sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import { standeeFooting } from "../../canvas/relief/stand.ts";
import { standeeShape } from "../../canvas/relief/standee.ts";
import { hexFootprintOutline } from "../../lib/scene.ts";
import type { PillSpec } from "../../canvas/boardView.ts";
import type { Box } from "../../lib/boardText.ts";
import { theme } from "../../lib/theme.ts";
import { isometric, toView, toWorld, type Turn, type ViewPoint } from "../../lib/view.ts";
import { pillGeometry, pillPlace, pillReach } from "../measure/pillPlace.ts";
import { boxCoversOutline, clearOfMarkers, cornersOf, drawnBox, linkLabel, notReachedLinks, outlineBox, outlineOf, placeEnds, quietLinks, spotsOf, tokenBox, tokenSpots, type DrawSpace, type EndPills } from "./linkMarks.ts";

/*
 * The board's marks of stairs and ladders (docs/design/design-v1-floors.md
 * phase 2, 10, 11): each end's name by what the viewer holds, the DM's
 * "Not reached yet", and the name giving way to the turn's marker.
 */

const end = (s: RoomState, id: string): FloorLink => s.floorLinks![id]!;
/** A player's cut of an end (4): `to` only where they hold that floor, and its way. */
const cut = (link: FloorLink, dir: "up" | "down", holds: boolean) => {
  const { pair: _p, to, ground: _g, made: _m, ...rest } = link;
  return { ...rest, ...(holds ? { to } : {}), dir };
};

describe("an end's name (11)", () => {
  test("names the far floor where the copy holds it, else the kind and the way", () => {
    const s = withStairs();
    assert.equal(linkLabel(s, end(s, "l1")), "Up to Upper floor");
    assert.equal(linkLabel(s, end(s, "l2")), "Down to Ground floor");
    assert.equal(linkLabel(s, cut(end(s, "l1"), "up", false)), "Stairs up");
    const ladder = withStairs(tower(), { kind: "ladder" });
    assert.equal(linkLabel(ladder, cut(end(ladder, "l2"), "down", false)), "Ladder down");
    // A player's `to` of a floor their copy holds names it.
    assert.equal(linkLabel(s, cut(end(s, "l1"), "up", true)), "Up to Upper floor");
  });
});

describe("the DM's Not reached yet (10)", () => {
  test("marks an end whose far floor players have not reached, and not once a party member stands there or the DM opens it", () => {
    const s = withStairs(withStairs(tower(), { id: "l3", pairId: "l4", sceneId: UPPER, to: ATTIC, rect: { x: 8, y: 8, w: 1, h: 1 } }));
    assert.deepEqual(notReachedLinks(s, GROUND), ["l1"]);
    assert.deepEqual(notReachedLinks(s, UPPER), ["l3"], "Upper's stairs down to Ground lead where players are");
    const opened = run(s, { t: "floor.open", sceneId: UPPER, open: true });
    assert.deepEqual(notReachedLinks(opened, GROUND), []);
  });
});

describe("the name gives way to the turn's marker (6.4, picture 07)", () => {
  test("while the turn's creature stands where its moves on this floor began, on the end, and not once it walks off", () => {
    const s = onThornsTurn(withStairs());
    assert.deepEqual(quietLinks(s, GROUND, "dm"), [], "no moves yet: no marker");
    const climbed = run(s, { t: "token.climb", tokenId: "thorn", linkId: "l1" });
    assert.deepEqual(quietLinks(climbed, UPPER, "dm"), ["l2"]);
    assert.deepEqual(quietLinks(climbed, GROUND, "dm"), [], "the floor it left");
    const off = run(climbed, { t: "token.move", tokenId: "thorn", x: 8, y: 8 });
    assert.deepEqual(quietLinks(off, UPPER, "dm"), [], "walked off the stairs");
    // Off its turn there is no marker, so the name shows.
    const after = run(climbed, { t: "encounter.end" });
    assert.deepEqual(quietLinks(after, UPPER, "dm"), []);
  });
});

describe("an end's name beside the turn's marker (FL2-POLISH)", () => {
  const pill = { name: "Up to Upper floor", x: 10, y: 5, above: true, size: "map" as const, small: true, maxLines: 1 as const };
  const bottom = { x: 10, y: 6 };
  test("hangs under the end where the marker would meet it, and stays over it where they are apart", () => {
    // The marker's reading hangs over the same top edge, so the two boxes meet.
    const marker = { x: 10.5, y: 5, value: "Moved 20 ft\n10 ft left", size: "screen" as const, small: true, above: true };
    assert.deepEqual(clearOfMarkers(pill, bottom, [marker], 40, null), { ...pill, x: 10, y: 6, above: false, below: true });
    assert.equal(clearOfMarkers(pill, bottom, [{ ...marker, x: 30, y: 12 }], 40, null), pill);
    assert.equal(clearOfMarkers(pill, bottom, [], 40, null), pill);
  });
});

describe("an end's name and the turn's marker meet where they draw (B53-SOL-02)", () => {
  const SCALE = 40;
  // Stairs at (6,6) two squares wide: the name over the top edge's middle, or under the bottom edge's.
  const name = { name: "Up to Upper floor", x: 7, y: 6, above: true, size: "map" as const, small: true, maxLines: 1 as const, stack: true };
  const bottom = { x: 7, y: 7 };
  const under = { ...name, x: 7, y: 7, above: false, below: true };
  // A creature that moved from (6,3) to (9,3): its marker hangs under the ring where it began.
  const marker = { x: 6.5, y: 4, value: "Moved 15 ft\n15 ft left", size: "screen" as const, small: true, below: true };
  const flat = (turn: Turn) => ({ turn, ground: () => 0 });
  const TURNS: readonly Turn[] = [0, 1, 2, 3];
  const meet = (a: Box, b: Box) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);
  const onMap = (p: typeof name | typeof marker) => pillReach({ ...p, scale: SCALE, boardPx: null });

  test("apart on the map, the marker stands over the name in Isometric turn 0, so the name hangs under the stairs, and stays over them in Top-down", () => {
    assert.ok(!meet(onMap(name), onMap(marker)), "apart on the map");
    assert.equal(clearOfMarkers(name, bottom, [marker], SCALE, null), name);
    assert.deepEqual(clearOfMarkers(name, bottom, [marker], SCALE, null, flat(0)), under);
  });

  test("at every turn, a marker that stands over the name on screen but lies apart on the map moves the name, and a far one leaves it", () => {
    for (const turn of TURNS) {
      const view = isometric(turn);
      const at = toView(view, name);
      // The marker's point straight up the screen from the name's, as far as still meets: its reading hangs down over the name.
      let found = false;
      for (let d = 0.1; d < 4 && !found; d += 0.1) {
        const world = toWorld(view, { x: at.x, y: at.y - d } as ViewPoint);
        const m = { ...marker, ...world };
        const drawn = (p: typeof name | typeof marker) => pillReach({ ...p, ...viewPointOf(flat(turn), p), scale: SCALE, boardPx: null });
        if (meet(onMap(name), onMap(m)) || !meet(drawn(name), drawn(m)) || meet(drawn(under), drawn(m))) continue;
        found = true;
        assert.deepEqual(clearOfMarkers(name, bottom, [m], SCALE, null, flat(turn)), under, `turn ${turn}`);
      }
      assert.ok(found, `turn ${turn} has such a marker`);
      const far = { ...marker, ...toWorld(view, { x: at.x + 20, y: at.y + 20 } as ViewPoint) };
      assert.equal(clearOfMarkers(name, bottom, [far], SCALE, null, flat(turn)), name, `turn ${turn}, far`);
    }
  });

  test("a marker over the spot under the end too leaves the name over it", () => {
    // One marker over the top spot and one over the bottom spot: moving would only trade covers.
    const overTop = marker;
    const overBottom = { ...marker, y: marker.y + 1 };
    assert.deepEqual(clearOfMarkers(name, bottom, [overTop], SCALE, null, flat(0)), under, "one marker moves it");
    assert.equal(clearOfMarkers(name, bottom, [overTop, overBottom], SCALE, null, flat(0)), name);
  });

  test("drawn heights count: ground raising the marker's point lifts its reading off the name", () => {
    assert.deepEqual(clearOfMarkers(name, bottom, [marker], SCALE, null, flat(0)), under);
    const raised = { turn: 0 as const, ground: (x: number, y: number) => (Math.abs(x - marker.x) < 0.01 && Math.abs(y - marker.y) < 0.01 ? 3 : 0) };
    assert.equal(clearOfMarkers(name, bottom, [marker], SCALE, null, raised), name);
  });

  test("a name lying flat under the fog is judged by the box the ground plane turns it into", () => {
    // Flat, the name's box turns with the ground and reaches further up the screen than standing.
    const view = isometric(0);
    const reach = onMap(name);
    const corners = [toView(view, { x: reach.x0, y: reach.y0 }), toView(view, { x: reach.x1, y: reach.y0 })];
    const top = Math.min(...corners.map((c) => c.y));
    const standing = pillReach({ ...name, ...viewPointOf(flat(0), name), scale: SCALE, boardPx: null });
    assert.ok(top < standing.y0, "flat reaches higher up the screen");
    // A marker whose reading ends between the two tops meets only the flat name.
    const m = { ...marker, above: true, below: false, ...toWorld(view, { x: toView(view, name).x, y: (top + standing.y0) / 2 } as ViewPoint) };
    assert.equal(clearOfMarkers(name, bottom, [m], SCALE, null, flat(0), true), name, "standing, apart");
    assert.deepEqual(clearOfMarkers(name, bottom, [m], SCALE, null, flat(0), false), under, "flat, they meet");
  });
});

describe("a hole's pills keep off the other holes and their pills (LP47B-ISO-1)", () => {
  const SCALE = 40;
  const grid: Grid = { shape: "squares" } as Grid;
  const flat = (turn: Turn) => ({ turn, ground: () => 0 });
  const meet = (a: Box, b: Box) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);
  // A 2 by 2 hole and a 1 by 1 hole, each named and with its height chip.
  const hole = (id: string, rect: { x: number; y: number; w: number; h: number }, on: Grid = grid): EndPills => {
    const o = outlineOf(on, rect);
    return {
      id,
      o,
      hole: true,
      first: { name: "Down to Ground floor", x: o.x + o.w / 2, y: o.y + o.h, below: true, size: "map", small: true, maxLines: 1, stack: true },
      dropPill: { value: "10 ft down", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true },
    };
  };
  const pillBoxes = (iso: DrawSpace, placed: ReturnType<typeof placeEnds>, id: string, scale: number, view: Box | null = null) => [placed.get(id)!.pill!, placed.get(id)!.chip!].map((p) => drawnBox(p, scale, null, iso, true, true, view));
  /** A pill's body without its pointer, which always meets the rim it points at: what hides its own hole. */
  const bodies = (iso: DrawSpace, placed: ReturnType<typeof placeEnds>, id: string, scale: number, view: Box | null = null) =>
    [placed.get(id)!.pill!, placed.get(id)!.chip!].map((p) => {
      const b = drawnBox(p, scale, null, iso, true, true, view);
      const tip = iso ? pillGeometry({ ...p, scale, boardPx: null }).pointer / scale : 0;
      return p.above ? { ...b, y1: b.y1 - tip } : { ...b, y0: b.y0 + tip };
    });

  /** The covers among two ends' pills and squares, each pill against the other end's pills and squares as they draw, and against its own hole. */
  const coversOf = (ends: readonly EndPills[], placed: ReturnType<typeof placeEnds>, iso: DrawSpace, scale: number, view: Box | null = null): { others: number; own: number; pills: number; cost: number } => {
    const boxes = ends.map((e) => pillBoxes(iso, placed, e.id, scale, view));
    let pills = 0;
    let squares = 0;
    let own = 0;
    ends.forEach((e, i) => {
      for (const x of bodies(iso, placed, e.id, scale, view)) if (boxCoversOutline(x, cornersOf(e.o), iso)) own++;
      ends.forEach((__, j) => {
        if (j <= i) return;
        for (const x of boxes[i]!) for (const y of boxes[j]!) if (meet(x, y)) pills++;
        for (const x of boxes[i]!) if (boxCoversOutline(x, cornersOf(ends[j]!.o), iso)) squares++;
        for (const y of boxes[j]!) if (boxCoversOutline(y, cornersOf(e.o), iso)) squares++;
      });
    });
    // The search's order of costs (D-261122-112): a pill over a pill, then over its own hole, then over another end's squares.
    return { others: pills + squares, own, pills, cost: pills * 100 + own * 10 + squares };
  };
  const alone = (ends: readonly EndPills[], iso: DrawSpace, scale: number) => new Map(ends.flatMap((e) => [...placeEnds([e], [], scale, null, iso, () => true)]));

  test("where the pills can be placed clear, no pill meets another end's squares or pills or covers its own hole, at every turn", () => {
    const scale = 40;
    const ends = [hole("a", { x: 8, y: 4, w: 2, h: 2 }), hole("b", { x: 12, y: 8, w: 1, h: 1 })];
    for (const turn of [0, 1, 2, 3] as const) {
      const iso = flat(turn);
      assert.equal(coversOf(ends, placeEnds(ends, [], scale, null, iso, () => true), iso, scale).cost, 0, `turn ${turn}: a pill covers another end's squares or pills, or its own hole`);
    }
  });

  test("holes whose corners touch, and lp47's layout with a DM's two-line name, cover fewer pills than the default corners, at every turn, on a desk and a phone, on squares and both hex grids (LP48-ISO-1)", () => {
    const named = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Undercroft", value: "Not reached yet" } });
    const layouts = [grid, sceneGrid({ gridShape: "hexRows" }), sceneGrid({ gridShape: "hexColumns" })].flatMap((g) => [
      [hole("a", { x: 6, y: 4, w: 2, h: 2 }, g), hole("b", { x: 8, y: 6, w: 1, h: 1 }, g)],
      [named(hole("a", { x: 8, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 10, y: 7, w: 1, h: 1 }, g))],
      [named(hole("a", { x: 6, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 8, y: 6, w: 1, h: 1 }, g))],
    ]);
    for (const ends of layouts) {
      for (const scale of [40, 21.375]) {
        for (const turn of [0, 1, 2, 3] as const) {
          const iso = flat(turn);
          const together = coversOf(ends, placeEnds(ends, [], scale, null, iso, () => true), iso, scale);
          const apart = coversOf(ends, alone(ends, iso, scale), iso, scale);
          const at = `${ends[0]!.o.loop ? "hexes" : "squares"} ${ends[0]!.o.x.toFixed(2)},${ends[0]!.o.y.toFixed(2)} at ${scale}, turn ${turn}`;
          assert.ok(together.cost <= apart.cost, `${at}: ${JSON.stringify(together)} together, ${JSON.stringify(apart)} at the default corners`);
          assert.ok(apart.pills === 0 || together.pills < apart.pills, `${at}: ${together.pills} pill-on-pill covers together, ${apart.pills} at the default corners`);
          // Here every pill finds a spot off its own hole, the outward ones beside a side corner among them, whose pointer alone meets the rim.
          assert.equal(together.own, 0, `${at}: a pill's words over its own hole`);
        }
      }
    }
  });

  test("a standing pill's box at the foot of the screen flips over its point, but not on a player's fog, where its name keeps its side", () => {
    const name = { name: "Down to Undercroft", x: 15, y: 6, below: true, size: "map" as const, small: true, maxLines: 1 as const };
    for (const turn of [0, 2] as const) {
      const iso = flat(turn)!;
      const at = viewPointOf(iso, name);
      const view = { x0: at.x - 20, y0: at.y - 20, x1: at.x + 20, y1: at.y + 0.1 };
      const box = (all: boolean) => drawnBox(name, 30, null, { ...iso, fog: { all } }, true, true, view);
      assert.ok(box(true).y1 <= at.y, `turn ${turn}: over it`);
      assert.deepEqual(box(false), drawnBox(name, 30, null, iso, true, true), `turn ${turn}: under it still`);
    }
  });

  test("a standing pill's box past the screen's edge slides back inside it as Pill.tsx draws it, in Top-down and Isometric, and a flat one keeps its point (ISO-1-PHONE-EDGE)", () => {
    const name = { name: "Down to Undercroft", value: "Not reached yet", x: 15, y: 6, below: true, size: "map" as const, small: true, maxLines: 1 as const, stack: true, side: "right" as const };
    const scale = 21.375;
    for (const iso of [null, flat(0), flat(2)]) {
      const at = viewPointOf(iso, name);
      const view = { x0: at.x - 6, y0: at.y - 20, x1: at.x + 2, y1: at.y + 20 };
      const free = drawnBox(name, scale, null, iso, true, true);
      const slid = drawnBox(name, scale, null, iso, true, true, view);
      assert.ok(free.x1 > view.x1, `${iso ? `turn ${iso.turn}` : "Top-down"}: unslid it crosses the edge`);
      assert.ok(slid.x1 <= view.x1 && slid.x0 < free.x0, `${iso ? `turn ${iso.turn}` : "Top-down"}: slid back inside`);
      assert.deepEqual(slid, pillPlace({ ...name, ...at, scale, boardPx: null }, view).box);
      if (iso) assert.deepEqual(drawnBox(name, scale, null, iso, false, true, view), drawnBox(name, scale, null, iso, false, true), `turn ${iso.turn}: flat`);
    }
  });

  test("on a phone at fit, each pill is judged where the screen's edge slides it, so the pills cover no more than judged unslid and fewer somewhere, in both views on squares and both hex grids (ISO-1-PHONE-EDGE)", () => {
    const named = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Undercroft", value: "Not reached yet" } });
    // A 390 px phone's clear part round a 16 by 12 floor at fit, centered on the floor as it draws.
    const phone = (iso: DrawSpace, scale: number): Box => {
      const seen = [{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 0, y: 12 }, { x: 16, y: 12 }].map((c) => viewPointOf(iso, c));
      const mx = (Math.min(...seen.map((c) => c.x)) + Math.max(...seen.map((c) => c.x))) / 2;
      const my = (Math.min(...seen.map((c) => c.y)) + Math.max(...seen.map((c) => c.y))) / 2;
      return { x0: mx - 195 / scale, x1: mx + 195 / scale, y0: my - 330 / scale, y1: my + 330 / scale };
    };
    let fewer = 0;
    for (const g of [grid, sceneGrid({ gridShape: "hexRows" }), sceneGrid({ gridShape: "hexColumns" })]) {
      for (const ends of [
        [hole("a", { x: 6, y: 4, w: 2, h: 2 }, g), hole("b", { x: 8, y: 6, w: 1, h: 1 }, g)],
        [named(hole("a", { x: 8, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 10, y: 7, w: 1, h: 1 }, g))],
        [named(hole("a", { x: 12, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 14, y: 6, w: 1, h: 1 }, g))],
      ]) {
        for (const iso of [null, flat(0), flat(1), flat(2), flat(3)]) {
          const scale = 21.375;
          const view = phone(iso, scale);
          const stands = () => iso !== null;
          const slid = coversOf(ends, placeEnds(ends, [], scale, null, iso, stands, [], { view }), iso, scale, view);
          const unslid = coversOf(ends, placeEnds(ends, [], scale, null, iso, stands), iso, scale, view);
          const at = `${ends[0]!.o.loop ? "hexes" : "squares"} ${ends[0]!.o.x.toFixed(2)}, ${iso ? `turn ${iso.turn}` : "Top-down"}`;
          assert.ok(slid.cost <= unslid.cost, `${at}: ${JSON.stringify(slid)} judged slid, ${JSON.stringify(unslid)} judged unslid`);
          if (slid.cost < unslid.cost) fewer++;
        }
      }
    }
    assert.ok(fewer > 0, "somewhere the slide changes the choice");
  });

  test("on a phone at fit, a name with a value takes two lines where two one-line names side by side would meet, and a lone hole with room keeps one line (ISO-1-PHONE-EDGE)", () => {
    const crypt = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Crypt", value: "Not reached yet" } });
    const scale = 21.375;
    // At the fallback widths "Down to Crypt · Not reached yet" is over twice as wide as its two lines.
    assert.ok(pillGeometry({ ...crypt(hole("x", { x: 0, y: 0, w: 1, h: 1 })).first!, scale, boardPx: null }).width > 1.9 * pillGeometry({ ...crypt(hole("x", { x: 0, y: 0, w: 1, h: 1 })).first!, stacked: true, scale, boardPx: null }).width);
    let stacked = 0;
    for (const g of [grid, sceneGrid({ gridShape: "hexRows" }), sceneGrid({ gridShape: "hexColumns" })]) {
      for (const ends of [
        [crypt(hole("a", { x: 6, y: 4, w: 2, h: 2 }, g)), crypt(hole("b", { x: 8, y: 6, w: 1, h: 1 }, g))],
        [crypt(hole("a", { x: 8, y: 4, w: 2, h: 2 }, g)), crypt(hole("b", { x: 10, y: 7, w: 1, h: 1 }, g))],
      ]) {
        for (const iso of [null, flat(0), flat(1), flat(2), flat(3)]) {
          // A screen 320 px wide round the holes.
          const c = viewPointOf(iso, { x: (ends[0]!.o.x + ends[1]!.o.x) / 2 + 1, y: 6 });
          const view = { x0: c.x - 160 / scale, x1: c.x + 160 / scale, y0: c.y - 330 / scale, y1: c.y + 330 / scale };
          const placed = placeEnds(ends, [], scale, null, iso, () => iso !== null, [], { view });
          stacked += [...placed.values()].filter((p) => p.pill!.stacked).length;
          const [a, b] = ends.map((e) => pillBoxes(iso, placed, e.id, scale, view));
          for (const x of a!) for (const y of b!) assert.ok(!meet(x, y), `${ends[0]!.o.loop ? "hexes" : "squares"} ${ends[0]!.o.x.toFixed(2)}, ${iso ? `turn ${iso.turn}` : "Top-down"}: two pills meet`);
        }
      }
    }
    assert.ok(stacked > 0, "some name takes two lines");
    for (const iso of [null, flat(0)]) {
      const lone = crypt(hole("a", { x: 8, y: 6, w: 2, h: 2 }));
      assert.equal(placeEnds([lone], [], 40, null, iso, () => iso !== null).get("a")!.pill!.stacked, undefined, `${iso ? "Isometric" : "Top-down"}: a lone hole's name keeps one line`);
    }
  });

  test("on a desk a hole's name keeps one line beside a creature it covers anyway, though two lines would cover less of it, and takes two only to cover fewer things (D-261122-221)", () => {
    const crypt = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Crypt", value: "Not reached yet" } });
    const one = crypt(hole("a", { x: 8, y: 6, w: 1, h: 1 }));
    const scale = 40;
    const over = (p: PillSpec, r: FloorLink["rect"]) => {
      const b = drawnBox(p, scale, null, null, true, true);
      return Math.max(0, Math.min(b.x1, r.x + r.w) - Math.max(b.x0, r.x)) * Math.max(0, Math.min(b.y1, r.y + r.h) - Math.max(b.y0, r.y));
    };
    // A long, low creature under the hole, which every spot of the name meets, one line over more of it.
    const long = { x: 0, y: 7.2, w: 18, h: 0.3 };
    const name = placeEnds([one], [], scale, null, null, () => false, [long]).get("a")!.pill!;
    assert.equal(name.stacked, undefined, "one line");
    assert.ok(over({ ...name, stacked: true }, long) < over(name, long), "though two lines would cover less of it");
    // Two creatures beside the hole's bottom edge, which only a two-line name between them clears.
    const mid = one.first!.x;
    const width = drawnBox({ ...one.first!, stacked: true }, scale, null, null, true, true);
    const half = (width.x1 - width.x0) / 2 + 0.05;
    const sides = [{ x: mid - half - 3, y: 7, w: 3, h: 1 }, { x: mid + half, y: 7, w: 3, h: 1 }];
    const between = placeEnds([one], [], scale, null, null, () => false, sides).get("a")!.pill!;
    assert.equal(between.stacked, true, "two lines clear both creatures");
    assert.ok(sides.every((r) => over(between, r) === 0));
  });

  test("a stairs end's name near the screen's edge is judged slid, so a hole's chip keeps off where it draws, not where it would hang unslid (LPE-4)", () => {
    const scale = 40;
    // Stairs at 15,4, their name over the top edge's middle, by the screen's right edge at 16.
    const stairsO = outlineOf(grid, { x: 15, y: 4, w: 1, h: 1 });
    const stairsName: PillSpec = { name: "Up to Upper floor", value: "Not reached yet", x: 15.5, y: 4, above: true, size: "map", small: true, maxLines: 1, stack: true };
    const stairs: EndPills = { id: "s", o: stairsO, hole: false, first: stairsName, dropPill: null };
    const view = { x0: 0, y0: -10, x1: 16, y1: 30 };
    const unslid = drawnBox(stairsName, scale, null, null, true, true);
    const slid = drawnBox(stairsName, scale, null, null, true, true, view);
    assert.ok(slid.x0 < unslid.x0, "the name slides left");
    // A 1 by 1 hole whose chip, centered over its top edge, ends just inside the slid name and well clear of the unslid one.
    const chipW = (() => {
      const b = drawnBox({ value: "10 ft down", x: 0, y: 0, above: true, size: "map", small: true }, scale, null, null, true, true);
      return b.x1 - b.x0;
    })();
    const mid = slid.x0 + 0.1 - chipW / 2;
    assert.ok(mid + chipW / 2 < unslid.x0, "clear of the unslid name");
    const h = hole("a", { x: mid - 0.5, y: 4, w: 1, h: 1 });
    const ends = [h, stairs];
    const chipOf = (placed: ReturnType<typeof placeEnds>) => placed.get("a")!.chip!;
    assert.deepEqual(chipOf(placeEnds(ends, [], scale, null, null, () => false)), h.dropPill, "judged unslid, the chip keeps its edge's middle");
    const moved = chipOf(placeEnds(ends, [], scale, null, null, () => false, [], { view }));
    assert.notDeepEqual(moved, h.dropPill, "judged slid, it moves");
    assert.ok(!meet(drawnBox(moved, scale, null, null, true, true, view), slid), "off the name as it draws");
    assert.deepEqual(placeEnds(ends, [], scale, null, null, () => false, [], { view }).get("s"), { pill: stairsName, chip: null }, "the stairs keep their own edge");
  });

  test("a pill over its own hole beats one over another pill, and loses to one over another end's squares (D-261122-112)", () => {
    // Turn 0: a's lowest corner is 8,6, and its name hung there meets b's squares, and b's chip where b keeps one.
    const iso = flat(0);
    const a = hole("a", { x: 6, y: 4, w: 2, h: 2 });
    const b = hole("b", { x: 9, y: 7, w: 1, h: 1 });
    const spot = (p: PillSpec, x: number, y: number) => p.x === x && p.y === y && p.side === undefined;
    // a's name may hang only under its lowest corner (over b) or under its highest (over its own hole), and b's pills only at their own corners.
    const stands = (p: PillSpec) => (p.name !== undefined ? spot(p, 8, 6) || spot(p, 6, 4) || spot(p, 10, 8) : spot(p, 6, 4) || spot(p, 9, 7));
    const nameOf = (ends: EndPills[]) => placeEnds(ends, [], SCALE, null, iso, stands).get("a")!.pill!;
    const bare = { ...b, dropPill: null };
    assert.ok(spot(nameOf([a, bare]), 8, 6), "over another end's squares, not its own hole");
    assert.ok(spot(nameOf([a, b]), 6, 4), "over its own hole, not another pill");
  });

  test("a lone hole's name hangs under its lowest corner on the screen and its chip sits over its highest, at every turn, and the next corner serves where the first is no place a pill stands", () => {
    const one = hole("a", { x: 4, y: 4, w: 2, h: 2 });
    const screenY = (iso: ReturnType<typeof flat>, c: { x: number; y: number }) => viewPointOf(iso, c).y;
    for (const turn of [0, 1, 2, 3] as const) {
      const iso = flat(turn);
      const ys = cornersOf(one.o).map((c) => screenY(iso, c));
      const placed = placeEnds([one], [], 40, null, iso, () => true).get("a")!;
      assert.equal(placed.pill!.below, true);
      assert.equal(placed.chip!.above, true);
      assert.equal(screenY(iso, placed.pill!), Math.max(...ys), `turn ${turn}: the name's corner is the lowest`);
      assert.equal(screenY(iso, placed.chip!), Math.min(...ys), `turn ${turn}: the chip's corner is the highest`);
      const lowest = placed.pill!;
      const next = placeEnds([one], [], 40, null, iso, (p) => p.x !== lowest.x || p.y !== lowest.y).get("a")!;
      assert.ok(next.pill!.x !== lowest.x || next.pill!.y !== lowest.y, `turn ${turn}: the name moved off the first corner`);
    }
  });

  test("sixteen holes on a hex grid with the turn's marker up finish, and cover no more than each hole's own corners would", () => {
    const hex = sceneGrid({ gridShape: "hexRows" });
    const many = Array.from({ length: 16 }, (_, k) => {
      const o = outlineOf(hex, { x: 3 + (k % 4) * 3, y: 3 + Math.floor(k / 4) * 3, w: 1, h: 1 });
      return { ...hole(`h${String(k).padStart(2, "0")}`, { x: 0, y: 0, w: 1, h: 1 }), o, first: { name: "Down to Ground floor", x: o.x + o.w / 2, y: o.y + o.h, below: true, size: "map" as const, small: true, maxLines: 1 as const, stack: true }, dropPill: { value: "10 ft down", x: o.x + o.w / 2, y: o.y, above: true, size: "map" as const, small: true } };
    });
    const marker = { x: 8, y: 7, value: "Moved 15 ft\n15 ft left", size: "screen" as const, small: true, below: true };
    const scale = 30;
    for (const turn of [0, 1, 2, 3] as const) {
      const iso = flat(turn);
      const started = Date.now();
      const together = placeEnds(many, [marker], scale, null, iso, () => true);
      assert.ok(Date.now() - started < 2000, `turn ${turn}: the placement took ${Date.now() - started} ms`);
      const apart = new Map(many.flatMap((e) => [...placeEnds([e], [marker], scale, null, iso, () => true)]));
      const covers = (placed: ReturnType<typeof placeEnds>) => {
        let n = 0;
        const boxes = many.map((e) => pillBoxes(iso, placed, e.id, scale));
        many.forEach((e, i) => {
          for (const x of bodies(iso, placed, e.id, scale)) if (boxCoversOutline(x, cornersOf(e.o), iso)) n += 10;
          for (let j = i + 1; j < many.length; j++) {
            for (const x of boxes[i]!) for (const y of boxes[j]!) if (meet(x, y)) n += 100;
            for (const x of boxes[i]!) if (boxCoversOutline(x, cornersOf(many[j]!.o), iso)) n++;
            for (const y of boxes[j]!) if (boxCoversOutline(y, cornersOf(e.o), iso)) n++;
          }
        });
        return n;
      };
      assert.ok(covers(together) <= covers(apart), `turn ${turn}: ${covers(together)} covers together, ${covers(apart)} apart`);
    }
  });

  test("in Top-down the holes' pills are placed together too: a lone hole's hang from its edges' middles, and two holes' pills keep off each other (LP47-POLISH)", () => {
    const one = hole("a", { x: 4, y: 4, w: 2, h: 2 });
    assert.deepEqual(placeEnds([one], [], 21.375, null, null, () => false).get("a"), { pill: one.first, chip: one.dropPill }, "a lone hole keeps its edges' middles, standing or not");
    const named = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Undercroft", value: "Not reached yet" } });
    let fewer = 0;
    for (const ends of [
      [hole("a", { x: 6, y: 4, w: 2, h: 2 }), hole("b", { x: 8, y: 6, w: 1, h: 1 })],
      [named(hole("a", { x: 8, y: 4, w: 2, h: 2 })), named(hole("b", { x: 10, y: 7, w: 1, h: 1 }))],
      [named(hole("a", { x: 6, y: 4, w: 2, h: 2 })), named(hole("b", { x: 8, y: 6, w: 1, h: 1 }))],
    ]) {
      for (const scale of [40, 21.375]) {
        const together = coversOf(ends, placeEnds(ends, [], scale, null, null, () => false), null, scale);
        const apart = coversOf(ends, alone(ends, null, scale), null, scale);
        assert.ok(together.cost <= apart.cost, `${JSON.stringify(together)} together, ${JSON.stringify(apart)} at the edges' middles`);
        if (together.pills < apart.pills) fewer++;
      }
    }
    assert.ok(fewer > 0, "some layout covers fewer pills than at the edges' middles");
  });

  test("a hole's pills keep off a token beside the hole, in Top-down and in Isometric (LP47-POLISH)", () => {
    const small = hole("a", { x: 8, y: 6, w: 1, h: 1 });
    const name = (placed: ReturnType<typeof placeEnds>) => placed.get("a")!.pill!;
    const chip = (placed: ReturnType<typeof placeEnds>) => placed.get("a")!.chip!;
    // Top-down on a phone: a creature just under the hole, where its name hangs from the bottom edge's middle.
    const under = { x: 8, y: 7, w: 1, h: 1 };
    const scale = 21.375;
    assert.deepEqual(name(placeEnds([small], [], scale, null, null, () => false)), small.first);
    const moved = placeEnds([small], [], scale, null, null, () => false, [under]);
    assert.notDeepEqual(name(moved), small.first, "the name moves off the creature");
    assert.equal(coversOf([small], moved, null, scale).own, 0, "and not onto its own hole");
    // At most the sliver a pointer's end reaches past its corner, where every spot off the hole meets the creature.
    const box = drawnBox(name(moved), scale, null, null, true, true);
    const sliver = Math.max(0, Math.min(box.x1, 9) - Math.max(box.x0, 8)) * Math.max(0, Math.min(box.y1, 8) - Math.max(box.y0, 7));
    assert.ok(sliver <= theme.radius.sm / scale + 1e-9, `the name still covers ${sliver} of the creature's square`);
    // Isometric: a creature where the chip stands over the highest corner.
    const iso = flat(0);
    const lone = chip(placeEnds([small], [], 40, null, iso, () => true));
    const top = { x: 7, y: 5, w: 1, h: 1 };
    const off = chip(placeEnds([small], [], 40, null, iso, () => true, [top]));
    assert.ok(off.x !== lone.x || off.y !== lone.y || off.side !== lone.side, "the chip moves off the creature");
    const token = outlineBox(cornersOf({ ...top, loop: null }), iso);
    const over = (p: PillSpec) => {
      const b = drawnBox(p, 40, null, iso, true, true);
      return Math.max(0, Math.min(b.x1, token.x1) - Math.max(b.x0, token.x0)) * Math.max(0, Math.min(b.y1, token.y1) - Math.max(b.y0, token.y0));
    };
    assert.ok(over(off) < over(lone) / 4, `and covers ${over(off)} of it, against ${over(lone)} over the highest corner`);
  });

  test("on hex rows and hex columns too, a hole's name moves off a creature under it in Top-down and its chip off one over it in Isometric (LP48FIXA-R1)", () => {
    const over = (p: PillSpec, scale: number, iso: DrawSpace, rect: FloorLink["rect"]) => {
      const b = drawnBox(p, scale, null, iso, true, true);
      const t = outlineBox(cornersOf({ ...rect, loop: null }), iso);
      return Math.max(0, Math.min(b.x1, t.x1) - Math.max(b.x0, t.x0)) * Math.max(0, Math.min(b.y1, t.y1) - Math.max(b.y0, t.y0));
    };
    for (const shape of ["hexRows", "hexColumns"] as const) {
      const g = sceneGrid({ gridShape: shape });
      const small = hole("a", { x: 8, y: 6, w: 1, h: 1 }, g);
      // Top-down on a phone: a Medium creature's box just under the bottom edge's middle, where the name hangs.
      const scale = 21.375;
      const under = { x: small.first!.x - 0.5, y: small.o.y + small.o.h, w: 1, h: 1 };
      const lone = placeEnds([small], [], scale, null, null, () => false).get("a")!.pill!;
      const moved = placeEnds([small], [], scale, null, null, () => false, [under]).get("a")!.pill!;
      assert.ok(over(lone, scale, null, under) > 0, `${shape}: the name alone covers the creature`);
      // A hex's side corner lies inside the creature's width, so the name hung outward from it keeps a strip of the creature.
      assert.ok(over(moved, scale, null, under) < over(lone, scale, null, under) / 2, `${shape}: and moves off most of it, covering ${over(moved, scale, null, under)}`);
      // Isometric turn 0: a creature's box just up the screen from the highest corner, where the chip stands.
      const iso = flat(0);
      const chip = placeEnds([small], [], 40, null, iso, () => true).get("a")!.chip!;
      const top = { x: chip.x - 1, y: chip.y - 1, w: 1, h: 1 };
      const off = placeEnds([small], [], 40, null, iso, () => true, [top]).get("a")!.chip!;
      assert.ok(over(chip, 40, iso, top) > 0, `${shape}: the chip alone covers the creature`);
      assert.ok(over(off, 40, iso, top) < over(chip, 40, iso, top) / 4, `${shape}: and moves off it, covering ${over(off, 40, iso, top)} against ${over(chip, 40, iso, top)}`);
    }
  });

  test("the search's lower bound changes no placement on lp48's layouts, in either view, on squares and both hex grids (LP48FIXA-R1)", () => {
    const named = (e: EndPills): EndPills => ({ ...e, first: { ...e.first!, name: "Down to Undercroft", value: "Not reached yet" } });
    const creatures = [{ x: 7, y: 7, w: 1, h: 1 }, { x: 9, y: 3, w: 2, h: 2 }];
    let ran = 0;
    for (const g of [grid, sceneGrid({ gridShape: "hexRows" }), sceneGrid({ gridShape: "hexColumns" })]) {
      for (const ends of [
        [hole("a", { x: 6, y: 4, w: 2, h: 2 }, g), hole("b", { x: 8, y: 6, w: 1, h: 1 }, g)],
        [named(hole("a", { x: 8, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 10, y: 7, w: 1, h: 1 }, g))],
        [named(hole("a", { x: 6, y: 4, w: 2, h: 2 }, g)), named(hole("b", { x: 8, y: 6, w: 1, h: 1 }, g))],
      ]) {
        for (const scale of [40, 21.375]) {
          for (const iso of [null, flat(0), flat(1), flat(2), flat(3)]) {
            for (const tokens of [[], creatures]) {
              const stands = () => iso !== null;
              assert.deepEqual(placeEnds(ends, [], scale, null, iso, stands, tokens), placeEnds(ends, [], scale, null, iso, stands, tokens, { prune: false }), `${ends[0]!.o.loop ? "hexes" : "squares"} at ${scale}, ${iso ? `turn ${iso.turn}` : "Top-down"}`);
              ran++;
            }
          }
        }
      }
    }
    assert.equal(ran, 180);
  });

  test("in Isometric a hole's chip keeps off a creature's standee rising into it, where its squares lie clear of the chip, at every turn (LP48FIXA-R1)", () => {
    const small = hole("a", { x: 8, y: 6, w: 1, h: 1 });
    const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    for (const turn of [0, 1, 2, 3] as const) {
      const iso = flat(turn);
      const lone = placeEnds([small], [], 40, null, iso, () => true).get("a")!.chip!;
      const chipBox = drawnBox(lone, 40, null, iso, true, true);
      // A creature round the hole whose squares the chip clears but whose standee it covers.
      const spots = [-2, -1, 0, 1, 2].flatMap((dx) => [-2, -1, 0, 1, 2].map((dy) => ({ x: 8 + dx, y: 6 + dy, w: 1, h: 1 }))).filter((r) => !(r.x === 8 && r.y === 6));
      const behind = spots.find((r) => area(chipBox, outlineBox(cornersOf({ ...r, loop: null }), iso)) === 0 && area(chipBox, tokenBox(r, iso)) > 0);
      assert.ok(behind, `turn ${turn}: such a creature`);
      const moved = placeEnds([small], [], 40, null, iso, () => true, [behind]).get("a")!.chip!;
      assert.ok(area(drawnBox(moved, 40, null, iso, true, true), tokenBox(behind, iso)) < area(chipBox, tokenBox(behind, iso)), `turn ${turn}: the chip moves off the standee`);
    }
    // Top-down draws no standee: a creature covers its squares.
    assert.deepEqual(tokenBox({ x: 3, y: 4, w: 2, h: 2 }, null), { x0: 3, y0: 4, x1: 5, y1: 6 });
  });

  test("the tokens a hole's pills keep off are each token's squares on the floor shown, and only there", () => {
    const placed = tower({ tokens: { thorn: thornToken(), up: thornToken({ id: "up", sceneId: UPPER, x: 6, y: 2 }), at: thornToken({ id: "at", sceneId: ATTIC, x: 1, y: 1 }) } });
    // A hole in Upper floor and one in Attic, each floor with its creature.
    const s = withOpening(withOpening(placed), { id: "o3", pairId: "o4", upper: ATTIC, lower: UPPER, rect: { x: 2, y: 2, w: 1, h: 1 } });
    assert.deepEqual(spotsOf(tokenSpots(s, UPPER)), [{ x: 6, y: 2, w: 1, h: 1 }]);
    assert.deepEqual(spotsOf(tokenSpots(s, ATTIC)), [{ x: 1, y: 1, w: 1, h: 1 }]);
    assert.deepEqual(spotsOf(tokenSpots(s, "nowhere")), []);
    assert.deepEqual(spotsOf(tokenSpots(null, UPPER)), []);
  });

  test("a floor with no opening gives no tokens, so a move there walks none: its stairs keep their own edges (LP48FIXA-R1)", () => {
    const placed = tower({ tokens: { thorn: thornToken(), up: thornToken({ id: "up", sceneId: UPPER, x: 6, y: 2 }) } });
    assert.equal(tokenSpots(placed, GROUND), "", "no ends at all");
    assert.equal(tokenSpots(withStairs(placed), GROUND), "", "stairs up");
    assert.equal(tokenSpots(withStairs(placed), UPPER), "", "stairs down");
    assert.equal(tokenSpots(withOpening(placed), GROUND), "3,3,1,1", "an opening's lower end, whose name keeps off the creature there");
    assert.equal(tokenSpots(withOpening(placed), UPPER), "6,2,1,1", "the hole's floor");
  });

  test("a hole's lower end keeps its own edge, and its name leaves it only where a creature stands under it, in Top-down and at every turn of Isometric", () => {
    const o = outlineOf(grid, { x: 8, y: 4, w: 2, h: 1 });
    const lower: EndPills = { id: "l", o, hole: false, lower: true, first: { name: "Up to Nave", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true, maxLines: 1, stack: true }, dropPill: null };
    const rat = { x: 8, y: 3, w: 1, h: 1 };
    for (const iso of [null, flat(0), flat(1), flat(2), flat(3)] as const) {
      assert.deepEqual(placeEnds([lower], [], SCALE, null, iso, () => true).get("l"), { pill: lower.first, chip: null }, "no creature: its edge");
      const moved = placeEnds([lower], [], SCALE, null, iso, () => true, [rat]).get("l")!.pill!;
      const drawn = drawnBox(moved, SCALE, null, iso, true, true);
      assert.ok(!meet(drawn, tokenBox(rat, iso)), `the name at ${JSON.stringify(moved)} covers the creature`);
      // A creature clear of the name changes nothing.
      assert.deepEqual(placeEnds([lower], [], SCALE, null, iso, () => true, [{ x: 0, y: 0, w: 1, h: 1 }]).get("l"), { pill: lower.first, chip: null });
    }
  });

  test("an end whose pills fit no corner keeps its own edge, and Top-down keeps each end's own edge where nothing is covered", () => {
    const ends = [hole("a", { x: 8, y: 4, w: 2, h: 2 }), hole("b", { x: 12, y: 8, w: 1, h: 1 })];
    const blocked = placeEnds(ends, [], SCALE, null, flat(0), () => false);
    for (const e of ends) assert.deepEqual(blocked.get(e.id), { pill: e.first, chip: e.dropPill });
    assert.deepEqual(placeEnds(ends, [], SCALE, null, null, () => true).get("b"), { pill: ends[1]!.first, chip: ends[1]!.dropPill });
  });

  test("a trap's name on a hole's chip or name moves that pill clear of it, and a trap's name elsewhere leaves them (LP49-PILLS-1)", () => {
    const ends = [hole("a", { x: 8, y: 4, w: 2, h: 1 })];
    const trap = (at: { x: number; y: number }, below: boolean): PillSpec => ({ name: "Hidden Pit", value: "DC 15", ...at, ...(below ? { below: true } : { above: true }), size: "map", small: true });
    for (const iso of [null, flat(0)] as const) {
      const apart = placeEnds(ends, [trap({ x: 30, y: 30 }, false)], SCALE, null, iso, () => true);
      assert.deepEqual(apart.get("a"), placeEnds(ends, [], SCALE, null, iso, () => true).get("a"), "a far trap's name changes nothing");
      // A trap's name over the chip's default spot, and another under the name's.
      for (const [label, spot] of [["chip", ends[0]!.dropPill!], ["name", ends[0]!.first!]] as const) {
        const marker = trap(spot, spot.below === true);
        const placed = placeEnds(ends, [marker], SCALE, null, iso, () => true);
        const free = pillBoxes(iso, placed, "a", SCALE);
        const there = drawnBox(marker, SCALE, null, iso, true, true);
        assert.ok(free.every((b) => !meet(b, there)), `${iso ? "Isometric" : "Top-down"}: the hole's ${label} still meets the trap's name`);
      }
    }
  });
});

describe("in Isometric, where every pill must cover nothing, a pill that would cover something moves or hides (LP52-ISO-NAMES-PHONE)", () => {
  const grid: Grid = { shape: "squares" } as Grid;
  const flat = (turn: Turn) => ({ turn, ground: () => 0 });
  const meet = (a: Box, b: Box) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

  /** A seeded small floor: a hole, stairs and sometimes a second hole, two or three traps' squares with a marker (a trap's name) and a badge each, and a creature or two. */
  const floors = (count: number) => {
    let s = 7;
    const rand = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = (n: number) => Math.floor(rand() * n);
    return Array.from({ length: count }, (_, k) => {
      const hole = (id: string, r: ReturnType<typeof rect>): EndPills => {
        const o = outlineOf(grid, r);
        return { id, o, hole: true, first: { name: "Down to Undercroft", value: "Not reached yet", x: o.x + o.w / 2, y: o.y + o.h, below: true, size: "map", small: true, maxLines: 1, stack: true }, dropPill: { value: "10 ft down", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true } };
      };
      const stairs = (id: string, r: ReturnType<typeof rect>): EndPills => {
        const o = outlineOf(grid, r);
        return { id, o, hole: false, first: { name: "Up to Belfry", value: "Not reached yet", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true, maxLines: 1, stack: true }, dropPill: null };
      };
      const ends = [hole("a", rect(pick(6), pick(5), 2, 1)), stairs("b", rect(pick(6), pick(4), 2, 2)), ...(pick(2) ? [hole("c", rect(pick(7), pick(5), 1, 1))] : [])];
      const traps = Array.from({ length: 2 + pick(2) }, () => outlineOf(grid, rect(pick(8), pick(6), 1 + pick(2), 1)));
      const markers: PillSpec[] = traps.map((o) => ({ name: "Hidden Pit", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true, maxLines: 1 }));
      const tokens = Array.from({ length: 1 + pick(2) }, () => rect(pick(8), pick(6), 1, 1));
      return { k, ends, traps, markers, tokens };
    });
  };

  /** What each shown pill covers as it draws: another shown pill, a marker, a badge, a trap's squares, another end's squares, its own hole under its words, or a creature. */
  const coversOf = (f: ReturnType<typeof floors>[number], placed: ReturnType<typeof placeEnds>, iso: DrawSpace, scale: number, view: Box | null, badges: readonly Box[]): string[] => {
    const shown = f.ends.flatMap((e) => {
      const got = placed.get(e.id)!;
      return [got.pill, got.chip].flatMap((p) => (p ? [{ e, p, box: drawnBox(p, scale, null, iso, true, true, view) }] : []));
    });
    const out: string[] = [];
    shown.forEach((a, i) => {
      const tip = pillGeometry({ ...a.p, scale, boardPx: null }).pointer / scale;
      const body = a.p.above ? { ...a.box, y1: a.box.y1 - tip } : { ...a.box, y0: a.box.y0 + tip };
      for (const b of shown.slice(i + 1)) if (meet(a.box, b.box)) out.push(`${a.e.id} on ${b.e.id}'s pill`);
      if (f.markers.some((m) => meet(a.box, drawnBox(m, scale, null, iso, true, true, view)))) out.push(`${a.e.id} on a marker`);
      if (badges.some((b) => meet(a.box, b))) out.push(`${a.e.id} on a badge`);
      if (f.traps.some((o) => boxCoversOutline(a.box, cornersOf(o), iso))) out.push(`${a.e.id} on a trap's squares`);
      for (const e of f.ends) if (e !== a.e && boxCoversOutline(a.box, cornersOf(e.o), iso)) out.push(`${a.e.id} on ${e.id}'s squares`);
      if (a.e.hole && boxCoversOutline(body, cornersOf(a.e.o), iso)) out.push(`${a.e.id} on its own hole`);
      if (f.tokens.some((r) => meet(a.box, tokenBox(r, iso)))) out.push(`${a.e.id} on a creature`);
    });
    return out;
  };

  test("no shown pill covers anything at any turn, on a phone and a desk, and where the search's own placement covers nothing it is kept", () => {
    let hidden = 0;
    let other = 0;
    let kept = 0;
    for (const f of floors(80)) {
      for (const scale of [21.375, 40]) {
        for (const turn of [0, 1, 2, 3] as const) {
          const iso = flat(turn);
          const badges = f.traps.map((o) => {
            const at = viewPointOf(iso, { x: o.x + 0.3, y: o.y + 0.3 });
            return { x0: at.x - 10 / scale, y0: at.y - 10 / scale, x1: at.x + 10 / scale, y1: at.y + 10 / scale };
          });
          const c = viewPointOf(iso, { x: 4, y: 3 });
          const view = { x0: c.x - 187 / scale, x1: c.x + 187 / scale, y0: c.y - 300 / scale, y1: c.y + 300 / scale };
          const options = { view, traps: f.traps, badges };
          const searched = placeEnds(f.ends, f.markers, scale, null, iso, () => true, f.tokens, options);
          const placed = placeEnds(f.ends, f.markers, scale, null, iso, () => true, f.tokens, { ...options, clear: true });
          const at = `floor ${f.k} at ${scale}, turn ${turn}`;
          assert.deepEqual(coversOf(f, placed, iso, scale, view, badges), [], at);
          if (coversOf(f, searched, iso, scale, view, badges).length === 0) {
            assert.deepEqual(placed, searched, `${at}: a placement that covers nothing is kept`);
            kept++;
          }
          for (const e of f.ends) {
            const [was, now] = [searched.get(e.id)!, placed.get(e.id)!];
            for (const [p, q] of [[was.pill, now.pill], [was.chip, now.chip]] as const) {
              if (p && !q) hidden++;
              // A hole's pill turned the other way: a name over its corner or a chip under it.
              if (q && e.hole && (q === now.pill ? q.above : q.below)) other++;
            }
          }
        }
      }
    }
    assert.ok(hidden > 0 && other > 0 && kept > 0, `the floors exercise every step: ${kept} kept whole, ${other} pills hung the other way, ${hidden} hidden`);
  });

  test("Top-down keeps the search's placement, clear or not", () => {
    for (const f of floors(20)) {
      const badges = f.traps.map((o) => ({ x0: o.x, y0: o.y, x1: o.x + 0.5, y1: o.y + 0.5 }));
      const options = { traps: f.traps, badges };
      assert.deepEqual(placeEnds(f.ends, f.markers, 21.375, null, null, () => false, f.tokens, { ...options, clear: true }), placeEnds(f.ends, f.markers, 21.375, null, null, () => false, f.tokens, options), `floor ${f.k}`);
    }
  });
});

describe("in Isometric the pills of stairs keep off creatures on a floor with no opening (ISOLAB F1)", () => {
  test("Isometric reads the tokens on any floor with an end, and Top-down still only on one with an opening", () => {
    const placed = withStairs(tower({ tokens: { thorn: thornToken({ x: 2, y: 0 }) } }), { rect: { x: 2, y: 2, w: 2, h: 2 } });
    assert.equal(tokenSpots(placed, GROUND), "", "Top-down: stairs keep their own edge and walk no tokens");
    assert.equal(tokenSpots(placed, GROUND, true), "2,0,1,1", "Isometric: the creature by the stairs");
    assert.equal(tokenSpots(tower({ tokens: { thorn: thornToken() } }), GROUND, true), "", "Isometric: no end, no tokens");
  });

  test("turn 0 at 40 px a cell: the stairs' name at 2,2 keeps off the creature standing at 2,0, which it met by 48.64 x 13.66 px", () => {
    const state = withStairs(tower({ tokens: { thorn: thornToken({ x: 2, y: 0 }) } }), { rect: { x: 2, y: 2, w: 2, h: 2 } });
    const iso = { turn: 0 as const, ground: () => 0 };
    const o = outlineOf({ shape: "squares" } as Grid, { x: 2, y: 2, w: 2, h: 2 });
    const stairs: EndPills = { id: "l1", o, hole: false, first: { name: "Up to Upper floor", x: o.x + o.w / 2, y: o.y, above: true, size: "map", small: true, maxLines: 1, stack: true }, dropPill: null };
    const creature = tokenBox({ x: 2, y: 0, w: 1, h: 1 }, iso);
    const meets = (tokens: ReturnType<typeof spotsOf>) => {
      const p = placeEnds([stairs], [], 40, null, iso, () => true, tokens, { clear: true }).get("l1")!.pill;
      if (!p) return false;
      const b = drawnBox(p, 40, null, iso, true, true);
      return Math.min(b.x1, creature.x1) > Math.max(b.x0, creature.x0) && Math.min(b.y1, creature.y1) > Math.max(b.y0, creature.y0);
    };
    assert.equal(meets(spotsOf(tokenSpots(state, GROUND))), true, "read as Top-down reads, the name meets the creature");
    assert.equal(meets(spotsOf(tokenSpots(state, GROUND, true))), false, "read for Isometric, it keeps off it");
  });

  for (const gridShape of ["hexRows", "hexColumns"] as const) {
    test(`on ${gridShape} a creature's box holds its standee where it draws and its hexes, on its hex or where a squares map left it, at every turn (LP54-ISO-1)`, () => {
      const g = { shape: "hex", orient: gridShape === "hexRows" ? "rows" : "columns" } as const;
      const misses: string[] = [];
      for (const size of ["small", "medium", "large", "huge"] as const) {
        for (const snapped of [true, false]) {
          const loose = { size, x: 3, y: 2 };
          const at = snapped ? placedOnHex(g, loose, { col: 3, row: 2 }) : loose;
          const base = withStairs(tower({ tokens: { thorn: thornToken({ size, x: at.x, y: at.y }) } }), { rect: { x: 6, y: 6, w: 1, h: 1 } });
          const state = { ...base, scenes: { ...base.scenes, [GROUND]: { ...base.scenes[GROUND]!, gridShape } } };
          const thorn = state.tokens.thorn!;
          const [spot] = spotsOf(tokenSpots(state, GROUND, true));
          for (const turn of [0, 1, 2, 3] as const) {
            const iso = { turn, ground: () => 0 };
            const shape = standeeShape(turn, standeeFooting(g, thorn).box, 0, 0, 40, 900);
            const hexes = outlineBox(cornersOf({ x: 0, y: 0, w: 0, h: 0, loop: hexFootprintOutline(g, thorn) }), iso);
            const drawn = { x0: Math.min(shape.frame.x0, shape.ring.x0, hexes.x0), y0: Math.min(shape.frame.y0, hexes.y0), x1: Math.max(shape.frame.x1, shape.ring.x1, hexes.x1), y1: Math.max(shape.ring.y1, hexes.y1) };
            const box = tokenBox(spot!, iso);
            const e = 1e-9;
            if (drawn.x0 < box.x0 - e || drawn.y0 < box.y0 - e || drawn.x1 > box.x1 + e || drawn.y1 > box.y1 + e) misses.push(`${size} ${snapped ? "on its hex" : "off its hex"}, turn ${turn}`);
          }
        }
      }
      assert.deepEqual(misses, []);
    });
  }
});
