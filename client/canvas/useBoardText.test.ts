import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { useState, type ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { Token, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, chance, character, DM, int, member, numbered, P1, P2, pick, rng, room, token as makeToken } from "#shared/testutil.ts";
import { boardSizes, holdBoardScale, setBoardInterfaceScale } from "../lib/boardScale.ts";
import { holds, labelStyle, overlaps, placeLabels, type Box, type LabelInput } from "../lib/boardText.ts";
import { labelsFor, labelText } from "../lib/labels.ts";
import { displayName, type ViewToken } from "../lib/scene.ts";
import type { PillSpec } from "./boardView.ts";
import { plateBounds } from "./textBoxes.ts";
import type { BoardTextInput, TokenText } from "./useBoardText.ts";

const { pillObstacles, useBoardText } = await import("./useBoardText.ts");
const { hookPage } = await import("../components/testing/hooks.ts");
const { RoomProvider } = await import("../state/view.ts");
const { pillPlace } = await import("../features/measure/Pill.tsx");
const { measureLabel } = await import("./measureText.ts");

/*
 * The label pass keeps token labels off other layers' pills by zoom alone,
 * never by pan, while a pointed pill slides along the view's edge as it is
 * drawn (docs/design/design-v1-polish.md R4). So what it keeps off is every place
 * the pill can slide to: a label never lands on a trap's name slid in from
 * the screen's edge.
 */

const scale = 40;
const trap = { x: 10, y: 5, name: "Poisoned Needle Gauntlet", size: "map" as const, small: true, maxLines: 1 as const, above: true };
const px = (b: Box): Box => ({ x0: b.x0 * scale, y0: b.y0 * scale, x1: b.x1 * scale, y1: b.y1 * scale });

/** The name drawn as far as the view can slide it each way: the view's edge just past its point on the other side. */
function slid(way: "left" | "right"): Box {
  const view = way === "left" ? { x0: -100, y0: -100, x1: trap.x + 0.1, y1: 100 } : { x0: trap.x - 0.1, y0: -100, x1: 100, y1: 100 };
  return px(pillPlace({ ...trap, scale, boardPx: null }, view).box);
}

/** A token one cell wide at `cell`, its name below it, as useBoardText.ts hands it to the label pass. */
function token(id: string, cell: { x: number; y: number }): LabelInput {
  const sizes = boardSizes(scale);
  const box = { x0: cell.x * scale, y0: cell.y * scale, x1: (cell.x + 1) * scale, y1: (cell.y + 1) * scale };
  return { id, box, belowY: box.y1 + sizes.gapPx, aboveY: box.y0 - sizes.gapPx, name: "Goblin", hp: null, alert: false, rank: 0, sides: false, nameOnly: false, style: labelStyle(sizes, scale, scale) };
}

describe("a pointed pill in the label pass (docs/design/design-v1-polish.md R4)", () => {
  test("keeps the room of every place the view can slide it to, the drawn pill inside it at either end", () => {
    const [reach] = pillObstacles([trap], scale, null);
    assert.ok(reach);
    const centered = px(pillPlace({ ...trap, scale, boardPx: null }, null).box);
    for (const box of [centered, slid("left"), slid("right")]) {
      assert.ok(box.x0 >= reach.box.x0 - 1e-9 && box.x1 <= reach.box.x1 + 1e-9 && box.y0 >= reach.box.y0 - 1e-9 && box.y1 <= reach.box.y1 + 1e-9, `${JSON.stringify(box)} leaves ${JSON.stringify(reach.box)}`);
    }
    assert.ok(slid("left").x0 < centered.x0 - 20 && slid("right").x1 > centered.x1 + 20, "the name slides well past its centered place each way");
  });

  for (const way of ["left", "right"] as const) {
    test(`a label that would land on the name slid ${way} keeps off it`, () => {
      const pill = slid(way);
      // A goblin just over the slid name's far end, clear of the name where it stands centered, whose name below would cover the slid one.
      const cell = { x: Math.floor((way === "left" ? pill.x0 : pill.x1 - scale) / scale), y: Math.floor(pill.y0 / scale) - 1 };
      const goblin = token("goblin", cell);
      const below = placeLabels([goblin], [{ box: goblin.box, owner: "goblin", kind: "body" }], measureLabel).get("goblin");
      assert.ok(below && overlaps(below.box, pill), `with nothing to keep off, the label (${JSON.stringify(below?.box)}) does not reach the slid name, so this case tests nothing`);
      const placed = placeLabels([goblin], [{ box: goblin.box, owner: "goblin", kind: "body" }, ...pillObstacles([trap], scale, null)], measureLabel).get("goblin");
      assert.ok(placed && placed.lines.length > 0, "the goblin's name still shows");
      assert.ok(!overlaps(placed.box, pill), `the label ${JSON.stringify(placed.box)} lands on the name slid ${way}, ${JSON.stringify(pill)}`);
    });
  }
});

describe("a label beside the screen's edge (LP36-B polish)", () => {
  const long = { ...token("bree", { x: 1, y: 8 }), name: "Bree the Extraordinarily Long Named Wanderer" };
  const body = [{ box: long.box, owner: "bree", kind: "body" as const }];
  // The screen's left lies half a cell left of the token, as on a phone with the map panned until the token stands near the edge.
  const within = { x0: long.box.x0 - scale / 2, y0: 0, x1: long.box.x0 + 280, y1: 1000 };

  test("a name wider than the room is cut inside the screen instead of running past its edge", () => {
    const loose = placeLabels([long], body, measureLabel).get("bree")!;
    assert.ok(loose.box.x0 < within.x0, "with no screen the label runs past its left edge, so this case tests nothing");
    const kept = placeLabels([long], body, measureLabel, undefined, within).get("bree")!;
    assert.ok(kept.lines.length > 0, "the name still shows");
    assert.ok(kept.box.x0 >= within.x0 && kept.box.x1 <= within.x1, `${JSON.stringify(kept.box)} leaves ${JSON.stringify(within)}`);
    assert.ok(kept.cut, "cut with an ellipsis");
  });

  test("a name that fits the screen is placed as it is without one", () => {
    const short = { ...token("goblin", { x: 3, y: 8 }) };
    const obstacles = [{ box: short.box, owner: "goblin", kind: "body" as const }];
    assert.deepEqual(placeLabels([short], obstacles, measureLabel, undefined, { x0: 0, y0: 0, x1: 1000, y1: 1000 }), placeLabels([short], obstacles, measureLabel));
  });
});

describe("a label beside the screen's edge as the screen moves (LP36-SOL-01, LP36F-SONNET-2)", () => {
  test("handed its own last result while the bound moves, a name never leaves the screen", () => {
    const long = { ...token("bree", { x: 3, y: 8 }), name: "Bree the Extraordinarily Long Named Wanderer", sides: true, rank: 2 };
    const body = [{ box: long.box, owner: "bree", kind: "body" as const }];
    let kept: ReturnType<typeof placeLabels> | undefined;
    for (let f = 0; f < 120; f++) {
      const x0 = long.box.x0 - 60 + (f % 2 === 0 ? 0 : 7) + f;
      const within = { x0, y0: 0, x1: x0 + 300, y1: 1000 };
      kept = placeLabels([long], body, measureLabel, kept, within);
      const label = kept.get("bree")!;
      if (label.lines.length === 0) continue;
      assert.ok(label.box.x0 >= within.x0 - 1e-9 && label.box.x1 <= within.x1 + 1e-9, `frame ${f}: ${JSON.stringify(label.box)} leaves ${JSON.stringify(within)}`);
    }
  });
});

/** The hook on a page of its own, over tokens at 40 px a cell unless told otherwise. */
function board(tokens: ViewToken[], more: Partial<BoardTextInput> = {}) {
  let input: BoardTextInput = {
    tokens, scale, characters: undefined, role: "dm", ownsToken: NOBODY, activeTokenId: null, selectedId: null, plateIds: new Set(), pills: [], boardPx: 390, boardHeightPx: 732, mapLabels: [], lockShown: NOBODY, fontEpoch: 0, ...more,
  };
  const store = createStore(() => ({ view: null, you: null }));
  const page = hookPage(RoomProvider({ store: store as never, actions: {} as never, ui: {} as never, children: null }) as ReactElement);
  let again = () => {};
  const mounted = page.mount(() => {
    const [, set] = useState(0);
    again = () => set((n) => n + 1);
    return useBoardText(input);
  });
  return {
    get text() { return mounted.now; },
    set(next: Partial<BoardTextInput>) {
      input = { ...input, ...next };
      again();
      page.settle();
      return mounted.now;
    },
  };
}
const NOBODY = () => false;

const goblin = (id: string, x: number, y: number, more: Partial<ViewToken> = {}) => makeToken(id, { x, y, name: "Goblin Warrior", ...more }) as ViewToken;
/** What a token's words cover, in the layout's pixels. */
function words(text: ReadonlyMap<string, TokenText>, t: ViewToken, z = scale): Box | null {
  const { plate, label } = text.get(t.id)!;
  const b = plate ? plateBounds(plate) : label && { x0: label.x, y0: label.y, x1: label.x + label.width, y1: label.y + label.height };
  return b && { x0: b.x0 + t.x * z, y0: b.y0 + t.y * z, x1: b.x1 + t.x * z, y1: b.y1 + t.y * z };
}
const sideOf = (box: Box, t: ViewToken) => (box.y0 >= (t.y + 1) * scale ? "below" : box.y1 <= t.y * scale ? "above" : box.x0 >= (t.x + 1) * scale ? "right" : "left");

describe("whose name the board writes", () => {
  const far = (id: string, x: number, more: Partial<Token>) => makeToken(id, { x, y: 5, kind: "npc", ...more });
  // Thorn is p1's, and Korvath the DM's own, out as a harbor master.
  const state = numbered(room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"], party: true }), korvath: character("korvath", { name: "Korvath the Spy", ownerIds: [] }) },
    tokens: Object.fromEntries([
      far("hooded", 3, { name: "Thorn", nameHidden: true, publicName: "Hooded figure", ownerIds: ["p1"], actor: { ref: "thorn" } }),
      far("stranger", 12, { name: "Mirela", nameHidden: true, publicName: "Old woman", number: 2 }),
      far("harbor", 21, { name: "Harbor master", actor: { ref: "korvath" } }),
    ].map((t) => [t.id, t])),
  }));
  const read = { hooded: "Hooded figure", stranger: "Old woman 2", harbor: "Harbor master" };
  const real = { hooded: "Thorn", stranger: "Mirela (as Old woman 2)", harbor: "Harbor master" };
  const viewers: [string, Viewer, Record<string, string>][] = [
    ["the DM", DM, real],
    ["the player it belongs to", P1, { ...read, hooded: real.hooded }],
    ["another player", P2, read],
    ["a table display", { memberId: "display:abcdefghijkl", role: "player" }, read],
  ];

  for (const [who, viewer, expected] of viewers) {
    test(`${who} reads each creature as every other screen names it, by its label and by its plate on any side`, () => {
      const view = projectState(state, viewer, { sceneId: "s1" });
      const tokens = Object.values(view.tokens) as unknown as ViewToken[];
      const labels = labelsFor(view as never, viewer.role);
      const ids = tokens.map((t) => t.id);
      assert.deepEqual(ids.toSorted(), Object.keys(read).toSorted());
      const written = (text: ReadonlyMap<string, TokenText>, t: ViewToken) => {
        const { plate, label } = text.get(t.id)!;
        return (plate ?? label)!.lines.filter((l) => l.kind === "name").map((l) => l.text).join(" ");
      };
      const b = board(tokens, { role: viewer.role, characters: view.characters as never, labels });
      for (const t of tokens) {
        assert.equal(displayName(t, labels), expected[t.id]);
        assert.equal(labelText(labels.get(t.id)!), expected[t.id]);
        assert.equal(written(b.set({ plateIds: new Set(), selectedId: null }), t), expected[t.id], "its label");
        assert.equal(written(b.set({ plateIds: new Set([t.id]) }), t), expected[t.id], "its plate under the mouse");
        assert.equal(written(b.set({ plateIds: new Set([t.id]), selectedId: t.id }), t), expected[t.id], "its plate selected");
        const x = t.x * scale;
        assert.equal(written(b.set({ within: { x0: x - 170, y0: 0, x1: x + 210, y1: 250 } }), t), expected[t.id], "its plate on another side");
        b.set({ within: undefined });
      }
    });
  }
});

describe("words at the edge of the clear board", () => {
  const t = goblin("g", 5, 5);
  /** The clear board with its bottom at `y1`, or its top at `y0`. */
  const clear = (more: Partial<Box> = {}): Box => ({ x0: 0, y0: 0, x1: 390, y1: 732, ...more });

  test("a name a bar crosses, or lies wholly over though its token shows, goes to the token's other side", () => {
    const b = board([t]);
    assert.equal(sideOf(words(b.text, t)!, t), "below");
    for (const y1 of [250, 241, 236, 215]) {
      const box = words(b.set({ within: clear({ y1 }) }), t)!;
      assert.equal(sideOf(box, t), "above", `a toolbar at ${y1} px`);
      assert.ok(holds(clear({ y1 }), box));
    }
    const boxed = b.set({ within: clear({ y0: 195, y1: 245 }) }).get("g")!;
    assert.equal(boxed.label, null, "no room on either side");
    assert.equal(sideOf(words(b.set({ within: clear() }), t)!, t), "below", "and back with room again");
  });

  test("a name that a bar turned goes back once the bar has left it, while another still meets an edge", () => {
    const b = board([t, goblin("b", 7, 12)], { within: clear() });
    const home = b.text.get("g");
    assert.equal(sideOf(words(b.set({ within: clear({ y1: 250 }) }), t)!, t), "above");
    const on = b.set({ within: clear({ y1: 530 }) });
    assert.equal(sideOf(words(on, goblin("b", 7, 12))!, goblin("b", 7, 12)), "above", "the set-up: the other one meets it now");
    assert.equal(on.get("g"), home);
  });

  test("a pan lays nothing out while no name meets an edge, and draws again only what it changes while one does", () => {
    const others = [goblin("a", 2, 10), goblin("b", 7, 12)];
    const b = board([t, ...others], { within: clear() });
    const before = b.text;
    assert.equal(b.set({ within: clear({ y0: 60 }) }), before, "the very same layout");
    const crossed = b.set({ within: clear({ y1: 530 }) });
    assert.notEqual(crossed, before);
    assert.notEqual(crossed.get("b"), before.get("b"));
    for (const id of ["g", "a"]) assert.equal(crossed.get(id), before.get(id), `${id} is the same object`);
    const next = b.set({ within: clear({ y1: 528 }) });
    assert.equal(next.get("b"), crossed.get("b"), "nor is a name that keeps its new place drawn again");
  });

  test("the selected token's plate stays inside the clear board, and goes once its token leaves it", () => {
    const b = board([t], { selectedId: "g", plateIds: new Set(["g"]), within: clear() });
    assert.equal(sideOf(words(b.text, t)!, t), "below");
    assert.equal(sideOf(words(b.set({ within: clear({ y1: 250 }) }), t)!, t), "above");
    const small = clear({ x0: 190, y0: 190, x1: 350, y1: 252 });
    const slid = words(b.set({ within: small }), t)!;
    assert.ok(holds(small, slid), JSON.stringify(slid));
    // Under a bar: its body lies past the edge, first with its plate still over the board, then far off.
    for (const y0 of [240, 245, 600]) {
      const text = b.set({ within: clear({ y0 }) }).get("g")!;
      assert.equal(text.plate, null, `the bar at ${y0} px`);
    }
    assert.ok(b.set({ within: clear() }).get("g")!.plate);
  });

  test("a hovered token's plate finds a clear side and moves no other word", () => {
    const pal = goblin("pal", 5, 6.2);
    const b = board([t, pal, goblin("far", 1, 14)], { within: clear() });
    const before = b.text;
    const over = b.set({ plateIds: new Set(["g"]) });
    for (const id of ["pal", "far"]) assert.equal(over.get(id), before.get(id));
    const box = words(over, t)!;
    assert.ok(!overlaps(box, { x0: 200, y0: 248, x1: 240, y1: 288 }) && !overlaps(box, words(before, pal)!));
    assert.equal(sideOf(box, t), "above");
    // The selected token's plate hangs where this one would go, so it goes beside.
    const up = goblin("up", 5, 2.5);
    const both = board([t, pal, up], { selectedId: "up", plateIds: new Set(["up", "g"]), within: clear() });
    assert.equal(sideOf(words(both.text, up)!, up), "below");
    assert.equal(sideOf(words(both.text, t)!, t), "right");
    assert.equal(b.set({ plateIds: new Set(["far"]), within: clear({ y1: 555 }) }).get("far")!.plate, null, "none for a body under the bar");
  });

  test("a trap's name that a bar turns over its point is kept off there: by names, by the picked token's plate and by a hovered one's", () => {
    const pit = { x: 5.5, y: 6, name: "Pit", size: "map" as const, small: true, maxLines: 1 as const, above: true, offsetPx: 16 };
    const under = clear({ y0: 199 });
    const drawn = (within: Box) => px(pillPlace({ ...pit, scale, boardPx: 390 }, { x0: within.x0 / scale, y0: within.y0 / scale, x1: within.x1 / scale, y1: within.y1 / scale }).box);
    assert.ok(drawn(clear()).y1 <= 240 && drawn(under).y0 >= 240, "it turns");
    const free = words(board([t], { within: under }).text, t)!;
    assert.ok(overlaps(free, drawn(under)), "and lands where the name goes with no trap");
    const plain = board([t], { pills: [pit], within: clear() });
    const before = plain.text;
    assert.equal(sideOf(words(before, t)!, t), "below");
    assert.equal(words(plain.set({ within: under }), t), null, "a name has no other side here");
    assert.equal(plain.set({ within: clear() }).get("g")!.label!.y, before.get("g")!.label!.y, "and comes back with the trap's");
    for (const selectedId of ["g", null]) {
      const b = board([t], { pills: [pit], selectedId, plateIds: new Set(["g"]), within: clear() });
      assert.equal(sideOf(words(b.text, t)!, t), "below");
      const box = words(b.set({ within: under }), t)!;
      assert.equal(sideOf(box, t), "right", selectedId ? "picked" : "hovered");
      assert.ok(!overlaps(box, drawn(under)));
    }
  });

  test("a board whose canvas has no size yet knows no edges: it places a plate by the same sides and slides none", () => {
    const pal = goblin("pal", 5, 6.2);
    assert.equal(sideOf(words(board([t, pal], { selectedId: "g", plateIds: new Set(["g"]) }).text, t)!, t), "above");
  });

  test("among creatures shoulder to shoulder the picked one's plate takes a side that is free, and a pinch does not throw it about", () => {
    const pack = (spots: [number, number][]) => spots.map(([x, y], i) => goblin(`t${i}`, x, y));
    const row = [3, 4, 6, 7].map((x): [number, number] => [x, 5]);
    for (const [what, spots, side] of [
      ["a line of them", [[5, 5], ...row], "below"],
      ["two lines, the upper picked", [[5, 5], ...row, [3, 6], [4, 6], [5, 6], [6, 6], [7, 6]], "above"],
      ["two lines, the lower picked", [[5, 5], ...row, [3, 4], [4, 4], [5, 4], [6, 4], [7, 4]], "below"],
      ["a column's middle", [[5, 5], [5, 4], [5, 6], [6, 4], [6, 5], [6, 6]], "left"],
    ] as [string, [number, number][], string][]) {
      const tokens = pack(spots);
      const picked = { selectedId: "t0", plateIds: new Set(["t0"]) };
      const free = (text: ReadonlyMap<string, TokenText>, z: number) => {
        const box = words(text, tokens[0]!, z)!;
        return tokens.slice(1).every((t) => !overlaps(box, { x0: t.x * z, y0: t.y * z, x1: (t.x + 1) * z, y1: (t.y + 1) * z }));
      };
      try {
        for (const ui of [1, 1.3, 2]) {
          setBoardInterfaceScale(ui);
          // Under this a creature's own marks run past its body, onto the sides of its neighbors.
          for (const z of [28, 33, 40, 66]) {
            const { text } = board(tokens, { ...picked, scale: z });
            assert.ok(free(text, z), `${what}, ${z} px, ${ui}`);
            if (z === 40 && ui === 1) assert.equal(sideOf(words(text, tokens[0]!)!, tokens[0]!), side, what);
          }
          // Zoomed step by step, from a zoom at which it was covering too.
          const all = [...tokens, ...pack([[4, 3], [5, 3], [6, 3], [4, 7], [5, 7], [6, 7], [3, 4], [7, 4], [3, 6], [7, 6], [4, 4], [5, 4], [6, 4], [4, 6], [5, 6], [6, 6]]).map((t, i) => ({ ...t, id: `u${i}` }))];
          for (const from of [33, 40]) {
            const b = board(all, { ...picked, scale: from });
            assert.ok(free(b.set({ tokens }), from), `${what}, the others gone at ${from} px, ${ui}`);
            for (let z = 30; z <= 60; z += 0.5) assert.ok(free(b.set({ scale: z }), z), `${what}, zoomed to ${z} px, ${ui}`);
          }
        }
      } finally {
        setBoardInterfaceScale(1);
      }
    }
  });

  test("a hovered plate with no side free of both lies over names and not over creatures, on the side it takes as they click", () => {
    const tokens = [3, 4, 5, 6, 7].flatMap((x) => [goblin(`up${x}`, x, 5), goblin(`low${x}`, x, 6)]);
    const t = tokens.find((x) => x.id === "up5")!;
    const b = board(tokens, { within: clear() });
    const before = b.text;
    assert.ok(tokens.some((x) => x.id.startsWith("up") && x !== t && before.get(x.id)!.label), "names stand over the row");
    const over = b.set({ plateIds: new Set([t.id]) });
    const box = words(over, t)!;
    assert.equal(sideOf(box, t), "above");
    for (const x of tokens) {
      if (x === t) continue;
      assert.ok(!overlaps(box, { x0: x.x * scale, y0: x.y * scale, x1: (x.x + 1) * scale, y1: (x.y + 1) * scale }), x.id);
      assert.equal(over.get(x.id), before.get(x.id), "no other word moves");
    }
    assert.ok(tokens.some((x) => x !== t && words(before, x) && overlaps(box, words(before, x)!)), "it has to cover something here");
    assert.equal(sideOf(words(b.set({ selectedId: t.id }), t)!, t), "above");
  });

  test("a plate wider than a phone wraps to it, at 200% too", () => {
    try {
      for (const ui of [1, 2]) {
        setBoardInterfaceScale(ui);
        const name = "Bartholomew the Extraordinarily Patient Keeper of the Lower Gatehouse";
        const b = board([goblin("g", 5, 5, { name })], { selectedId: "g", plateIds: new Set(["g"]), boardPx: 200, within: clear({ x0: 120, x1: 320 }) });
        const box = words(b.text, t)!;
        assert.ok(box.x1 - box.x0 <= 192.001, `${ui}: ${box.x1 - box.x0}`);
        assert.ok(holds(clear({ x0: 120, x1: 320 }), box));
      }
    } finally {
      setBoardInterfaceScale(1);
    }
  });

  test("a new interface size lays the names out as a board opened at it does", () => {
    try {
      for (let seed = 1; seed <= 60; seed++) {
        const r = rng(seed);
        const tokens = Array.from({ length: 10 }, (_, i) => goblin(`t${i}`, int(r, 0, 24) / 4, int(r, 0, 24) / 4));
        setBoardInterfaceScale(1);
        const b = board(tokens);
        setBoardInterfaceScale(1.3);
        assert.deepEqual(b.set({ mapLabels: [] }), board(tokens).text, `seed ${seed}`);
      }
    } finally {
      setBoardInterfaceScale(1);
    }
  });

  test("another floor lays its names out as a board opened on it does, creatures that stand on both included", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const floor = (sceneId: string) => Array.from({ length: 10 }, (_, i) => goblin(`t${i}`, int(r, 0, 24) / 4, int(r, 0, 24) / 4, { sceneId }));
      const [ground, upper] = [floor("ground"), floor("upper")];
      const b = board(ground, { sceneId: "ground" });
      const opened = b.text;
      assert.deepEqual(b.set({ tokens: upper, sceneId: "upper" }), board(upper).text, `seed ${seed}`);
      assert.deepEqual(b.set({ tokens: ground, sceneId: "ground" }), opened, `seed ${seed}, back again`);
    }
  });

  test("back on a floor, the names do not hold what the other floor's pills left them, which are there until this one's come", () => {
    const at = (id: string, x: number, name: string) => goblin(id, x, 10, { name, kind: "pc", actor: { inline: actor({ hp: { cur: 44, max: 44, temp: 0 } }) } });
    const ground = [at("b", 5, "Brakka"), at("s", 6, "Sylvie")];
    // The stairs stand at one place on both.
    const [up, down] = ["Up to Upper floor", "Down to Ground floor"].map((name) => [{ ...trap, x: 2.5, y: 12, name }]) as [PillSpec[], PillSpec[]];
    const opened = board(ground, { sceneId: "ground", pills: up }).text;
    const b = board(ground, { sceneId: "ground", pills: up });
    b.set({ tokens: [], sceneId: "upper", pills: up });
    b.set({ pills: down });
    const crossed = b.set({ tokens: ground, sceneId: "ground" });
    assert.deepEqual([opened, crossed].map((text) => text.get("s")!.label !== null), [true, false], "the other floor's pill takes a name's room, or this case tests nothing");
    assert.deepEqual(b.set({ pills: up }), opened);
    // From then on a name holds its side.
    b.set({ pills: down });
    assert.equal(b.set({ pills: up }).get("s")!.label, null);
  });

  /** The crowd as each board lays it out: at Top-down's own places, at Isometric's, and with a bar across it. */
  const boards: Record<string, Partial<BoardTextInput>> = {
    "Top-down": {},
    Isometric: { place: (t) => ({ x: t.x - t.y, y: (t.x + t.y) / 2, ring: { x0: t.x - t.y, y0: (t.x + t.y) / 2 + 0.8, x1: t.x - t.y + 1, y1: (t.x + t.y) / 2 + 1.2 } }) },
    "Top-down under a bar": { within: { x0: 5.4 * scale, y0: 0, x1: 7.4 * scale, y1: 732 } },
  };
  for (const [name, more] of Object.entries(boards)) {
    test(`${name}: a board covered at another size while a token moved is laid out at its own as if it had just opened (docs/design/design-v1-audience-previews.md 6)`, () => {
      const crowd = (moved: number) => ([[5, 5], [6, 6], [7, 7], [5, 7], [7, 5], [6, 8], [8, 6]] as const).map(([x, y], i) => goblin(`g${i}`, i === 0 ? x + moved : x, y));
      setBoardInterfaceScale(1.3);
      try {
        const b = board(crowd(0), more);
        const own = b.text;
        const hold = holdBoardScale(1);
        // Nothing but the size in force has changed, here and after the release.
        assert.notDeepEqual(b.set({}), own, "the held size lays the same tokens out again");
        b.set({ tokens: crowd(1) });
        hold.release();
        const back = b.set({});
        assert.deepEqual(back, board(crowd(1), more).text);
        assert.ok([...back.values()].some((t) => t.label?.lines.some((l) => l.px === boardSizes(scale, 1.3).namePx)), "names at 130%, or this case tests nothing");
      } finally {
        setBoardInterfaceScale(1);
      }
    });
  }

  test("in random crowds under a moving board, no word meets an edge or another token, and a plate stands only by a body that shows", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const z = pick(r, [16, 33, 40, 66]);
      const tokens = Array.from({ length: int(r, 2, 16) }, (_, i) =>
        goblin(`t${i}`, int(r, 0, 11), int(r, 0, 11), { name: pick(r, ["Goblin", "Kobold Scale Sorcerer", "Thorn", "Owlbear Matriarch of the Thornwood"]), elevation: chance(r, 0.2) ? 30 : 0, actor: { inline: actor({ hp: { max: 10, cur: int(r, 1, 10), temp: 0 } }) }, hpVisibility: "exact" } as Partial<ViewToken>));
      const selectedId = chance(r, 0.6) ? "t0" : null;
      const pills = Array.from({ length: int(r, 0, 3) }, () => ({ x: int(r, 0, 11) + 0.5, y: int(r, 0, 11), name: "Poisoned Needle", size: "map" as const, small: true, maxLines: 1 as const, ...(chance(r, 0.5) ? { above: true } : { below: true }) }));
      const b = board(tokens, { scale: z, selectedId, plateIds: new Set(selectedId ? [selectedId] : []), boardPx: 360, boardHeightPx: 500, pills });
      let x = int(r, -100, 300);
      let y = int(r, -100, 300);
      for (let f = 0; f < 25; f++) {
        x += int(r, -12, 12);
        y += int(r, -12, 12);
        const within = { x0: x, y0: y, x1: x + 360, y1: y + 500 };
        const text = b.set({ within });
        const label = `seed ${seed}, frame ${f}`;
        const seen: { id: string; box: Box }[] = [];
        for (const t of tokens) {
          const body = { x0: t.x * z, y0: t.y * z, x1: (t.x + 1) * z, y1: (t.y + 1) * z };
          const { plate } = text.get(t.id)!;
          assert.equal(plate !== null, t.id === selectedId && overlaps(body, within), `${label}: ${t.id}'s plate`);
          const box = words(text, t, z);
          if (!box || !overlaps(box, within)) continue;
          assert.ok(box.x0 >= x - 1e-6 && box.y0 >= y - 1e-6 && box.x1 <= x + 360 + 1e-6 && box.y1 <= y + 500 + 1e-6, `${label}: ${t.id}'s words cross an edge`);
          if (plate) {
            // The one thing that may cover another, where it must.
            seen.unshift({ id: t.id, box });
            continue;
          }
          for (const o of tokens) if (o.id !== t.id) assert.ok(!overlaps(box, { x0: o.x * z, y0: o.y * z, x1: (o.x + 1) * z, y1: (o.y + 1) * z }), `${label}: ${t.id}'s name on ${o.id}`);
          seen.push({ id: t.id, box });
        }
        for (const [i, one] of seen.entries()) for (const two of seen.slice(i + 1)) assert.ok(!overlaps(one.box, two.box), `${label}: ${one.id}'s words on ${two.id}'s`);
      }
    }
  });
});
