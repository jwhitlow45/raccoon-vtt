import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { FOG_SUBCELLS, type FogTile, type RoomState, type Viewer } from "#shared/model.ts";
import { perPlayerState, playersOf } from "#shared/perPlayerTestutil.ts";
import { projectState } from "#shared/project.ts";
import { TILE_SUB } from "#shared/rules/fog.ts";
import { DM, member, randomState, rng, room, scene } from "#shared/testutil.ts";
import { createStore } from "zustand/vanilla";
import { withExplored } from "../features/vision/exploredFog.ts";
import { encodeTileFrom, FogRaster, revealedMask } from "../lib/fogTiles.ts";
import { namesUnder } from "../../scripts/source-paths.ts";

/*
 * The stripes over the DM's hidden ground (FogStripes.tsx): the same width
 * and spacing on screen at every zoom, moving with the ground in a pan,
 * over nothing but fully hidden ground, and in no tree but the DM's. The
 * pixels themselves are read by e2e/fe-fogwords.e2e.ts.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { RoomProvider } = await import("../state/view.ts");
const { IsoGroundContext } = await import("./relief/context.ts");
const { FogStripes, paintStripes, STRIPE, stripeStart, stripeTilePx } = await import("./FogStripes.tsx");

const CLIENT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(CLIENT, path), "utf8");

describe("where the stripes lie", () => {
  test("a tile is 14 CSS px on every board canvas, in whole device pixels", () => {
    assert.equal(STRIPE.spacing, 14);
    assert.equal(STRIPE.width, 1.5);
    assert.deepEqual([1, 1.5, 2].map(stripeTilePx), [14, 21, 28]);
    for (const ratio of [0.75, 1.1, 1.25, 4 / 3, 1.75]) {
      const px = stripeTilePx(ratio);
      assert.equal(px, Math.round(px), "whole");
      assert.ok(Math.abs(px - 14 * ratio) <= 0.5 + 1e-9, `${ratio}: ${px / ratio} CSS px apart`);
    }
  });

  test("the tiles start at the scene's corner on a whole pixel, within one tile, wherever the scene lies", () => {
    assert.deepEqual(stripeStart({ e: 0, f: 0 }, 28), { x: 0, y: 0 });
    assert.deepEqual(stripeStart({ e: 100.4, f: 57.6 }, 28), { x: 100 % 28, y: 58 % 28 });
    assert.deepEqual(stripeStart({ e: -1, f: -29 }, 28), { x: 27, y: 27 });
    for (let e = -90.3; e < 90; e += 7.7) {
      const { x, y } = stripeStart({ e, f: -e }, 21);
      for (const v of [x, y]) assert.ok(Number.isInteger(v) && v >= 0 && v < 21, `${e}: ${v}`);
    }
  });

  test("a pan by whole pixels moves the pattern by the same pixels", () => {
    const at = stripeStart({ e: 12, f: 9 }, 14);
    for (const [dx, dy] of [[1, 0], [0, 5], [-9, 3], [140, -28]] as const) {
      const next = stripeStart({ e: 12 + dx, f: 9 + dy }, 14);
      const mod = (v: number) => ((v % 14) + 14) % 14;
      assert.deepEqual(next, { x: mod(at.x + dx), y: mod(at.y + dy) });
    }
  });
});

describe("how the stripes draw", () => {
  /** A canvas context that writes down what is asked of it, in order. */
  function recorder(transform: { a: number; b: number; c: number; d: number; e: number; f: number }) {
    const calls: unknown[][] = [];
    const g = new Proxy({} as Record<string, unknown>, {
      get(_, key: string) {
        if (key === "canvas") return { width: 780, height: 1688 };
        if (key === "getTransform") return () => transform;
        return (...args: unknown[]) => void calls.push([key, ...args]);
      },
      set(_, key: string, value: unknown) {
        calls.push(["set", key, value]);
        return true;
      },
    });
    return { g: g as unknown as CanvasRenderingContext2D, calls };
  }

  test("the mask goes down first, unsmoothed and over the whole scene, then the pattern fills the whole canvas only where it lies", () => {
    const { g, calls } = recorder({ a: 80, b: 0, c: 0, d: 80, e: -1000.2, f: 33 });
    const mask = {} as CanvasImageSource;
    const pattern = {} as CanvasPattern;
    paintStripes(g, mask, 40, 30, pattern, 2);
    const start = stripeStart({ e: -1000.2, f: 33 }, 28);
    assert.deepEqual(calls, [
      ["save"],
      ["set", "imageSmoothingEnabled", false],
      ["drawImage", mask, 0, 0, 40, 30],
      ["setTransform", 1, 0, 0, 1, start.x, start.y],
      ["set", "globalCompositeOperation", "source-in"],
      ["set", "fillStyle", pattern],
      ["fillRect", -start.x, -start.y, 780, 1688],
      ["restore"],
    ]);
  });

  test("in pixels and not in cells: the zoom and Isometric's turn change nothing but the start", () => {
    const fills = [
      { a: 23, b: 0, c: 0, d: 23, e: 40, f: 20 },
      { a: 92, b: 0, c: 0, d: 92, e: 40, f: 20 },
      { a: 30, b: 15, c: -30, d: 15, e: 40, f: 20 },
    ].map((t) => {
      const { g, calls } = recorder(t);
      paintStripes(g, {} as CanvasImageSource, 40, 30, {} as CanvasPattern, 1);
      return calls.filter((c) => c[0] === "setTransform" || c[0] === "fillRect");
    });
    assert.deepEqual(fills[1], fills[0]);
    assert.deepEqual(fills[2], fills[0]);
  });
});

describe("the stripes' mask", () => {
  test("has ink on fully hidden ground alone: none on the tint's soft edge beside it, nor on shown ground", () => {
    const bounds = { w: 16, h: 16 };
    // The left half revealed.
    const tiles: Record<string, FogTile> = { "s1:0,0": { sceneId: "s1", tx: 0, ty: 0, rev: 1, bits: encodeTileFrom((sx) => sx < TILE_SUB / 2) } };
    const mask = new FogRaster(bounds, [255, 255, 255], 0);
    const fog = new FogRaster(bounds, [13, 13, 18]);
    mask.update(tiles, "s1");
    fog.update(tiles, "s1");
    const alphas = { hidden: 0, edge: 0, shown: 0 };
    for (let i = 0; i < bounds.w * bounds.h * FOG_SUBCELLS * FOG_SUBCELLS; i++) {
      const fogged = fog.rgba[i * 4 + 3]!;
      const ink = mask.rgba[i * 4 + 3]!;
      assert.equal(ink, fogged === 255 ? 255 : 0, `sub-cell ${i} with ${fogged} of fog`);
      alphas[fogged === 255 ? "hidden" : fogged === 0 ? "shown" : "edge"]++;
    }
    assert.ok(alphas.hidden > 0 && alphas.edge > 0 && alphas.shown > 0, "all three kinds of ground were read");
  });

  test("the component's own mask is that raster, white with nothing on the soft edge", () => {
    assert.match(read("canvas/FogStripes.tsx"), /new FogRaster\(bounds, \[255, 255, 255\], 0\)/);
  });
});

describe("who draws stripes", () => {
  let saved: PropertyDescriptor | undefined;
  /** The pixels last copied to a mask's canvas. */
  let copied: Uint8ClampedArray | null = null;
  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, "document");
    copied = null;
    const ctx = { putImageData: (image: { data: Uint8ClampedArray }) => void (copied = image.data) };
    const canvas = () => ({ width: 0, height: 0, getContext: () => ctx });
    Object.defineProperty(globalThis, "document", { value: { createElement: canvas }, configurable: true });
    (globalThis as { ImageData?: unknown }).ImageData = class {
      readonly data: Uint8ClampedArray;
      constructor(data: Uint8ClampedArray) {
        this.data = data;
      }
    };
  });
  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, "document", saved);
    else delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { ImageData?: unknown }).ImageData;
  });

  /** The stripes a DM's board draws of a view, with the fog tiles that board hands them (stageHooks.ts useDrawnFogTiles). */
  function drawn(tool: string, iso: boolean, view: RoomState = room(), sceneId = "s1"): string {
    const store = createStore(() => ({ view, floorView: view, sceneId, you: { memberId: "dm1", role: "dm" }, local: { tool } }));
    const { bounds } = view.scenes[sceneId]!;
    const stripes = createElement(FogStripes, { sceneId, bounds, tiles: withExplored(view.fogTiles, view.exploredTiles) as RoomState["fogTiles"] });
    const error = console.error;
    // React's server render warns that a Konva node's name and functions are no HTML.
    console.error = () => {};
    try {
      return renderToStaticMarkup(
        createElement(RoomProvider, {
          store: store as never,
          actions: {} as never,
          ui: {} as never,
          children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: iso ? createElement(IsoGroundContext.Provider, { value: {} as never }, stripes) : stripes }),
        }),
      );
    } finally {
      console.error = error;
    }
  }

  test("Line up grid draws none, and every other tool does", () => {
    assert.equal(drawn("grid", false), "");
    assert.equal(drawn("grid", true), "");
    for (const tool of ["select", "fog", "builder"]) assert.notEqual(drawn(tool, false), "", tool);
  });

  /** Where the stripes have ink, one byte a sub-cell. */
  function inked(state: RoomState, sceneId: string): Uint8Array {
    drawn("select", false, projectState(state, DM, { sceneId }) as RoomState, sceneId);
    assert.ok(copied);
    return Uint8Array.from({ length: copied.length / 4 }, (_, i) => (copied![i * 4 + 3] === 255 ? 1 : 0));
  }
  const shownTo = (state: RoomState, viewer: Viewer, id: string) => revealedMask(state.scenes[id]!.bounds, id, projectState(state, viewer, { sceneId: id }).fogTiles).revealed;

  test("on a per-player scene they leave clear what one player explored alone, which the tint still covers", () => {
    const west = encodeTileFrom((sx) => sx < TILE_SUB / 2);
    const state = room({
      scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 16, h: 16 }, vision: { on: true, light: "dark", perPlayer: true } }) },
      members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
      holders: { s1: { sceneId: "s1", rev: 1, entries: [{ memberId: "p1", on: true }] } },
      exploredBy: { "s1:p1:0,0": { sceneId: "s1", tx: 0, ty: 0, rev: 1, bits: west, memberId: "p1" } },
    });
    const ink = inked(state, "s1");
    const { width } = revealedMask({ w: 16, h: 16 }, "s1", {});
    for (let x = 0; x < width; x++) assert.equal(ink[5 * width + x], x < TILE_SUB / 2 ? 0 : 1, `sub-cell ${x}`);
    const dm = projectState(state, DM, { sceneId: "s1" });
    assert.ok(revealedMask({ w: 16, h: 16 }, "s1", withExplored(dm.fogTiles, dm.exploredTiles)).revealed.every((b) => b === 0), "the DM's fog image draws it all fogged");
  });

  test("they lie on exactly the ground no player's page shows, whatever each player explored", () => {
    const r = rng(973);
    const seen = { inked: 0, clear: 0, alone: 0 };
    for (let i = 0; i < 300; i++) {
      const state = i % 3 === 0 ? randomState(r) : perPlayerState(r);
      const id = state.meta.playerSceneId!;
      state.scenes[id]!.fogEnabled = true;
      state.meta.view = { follow: false, blackout: false };
      const players = playersOf(state);
      const pages = players.map((p) => shownTo(state, p, id));
      const ink = inked(state, id);
      for (let k = 0; k < ink.length; k++) {
        const have = pages.filter((page) => page[k] === 1).length;
        if (ink[k] !== (have === 0 ? 1 : 0)) assert.fail(`${i}: sub-cell ${k} is on ${have} pages, with ink ${ink[k]}`);
        seen[have === 0 ? "inked" : "clear"]++;
        if (have > 0 && have < players.length) seen.alone++;
      }
    }
    for (const [kind, n] of Object.entries(seen)) assert.ok(n > 1000, `${kind}: ${n}`);
  });

  test("only a DM's fog mounts them, on both boards, and nothing else in the app does", () => {
    const uses: string[] = [];
    for (const file of namesUnder(CLIENT)) {
      if (!file.endsWith(".tsx")) continue;
      for (const m of read(file).matchAll(/^.*<FogStripes .*$/gm)) uses.push(`${file}: ${m[0].trim()}`);
    }
    assert.deepEqual(uses.sort(), [
      "canvas/Stage.tsx: {fog && role === \"dm\" ? <FogStripes sceneId={scene.id} bounds={scene.bounds} tiles={drawnFogTiles} /> : null}",
      "canvas/relief/IsoBoard.tsx: {props.fog && props.role === \"dm\" ? <FogStripes sceneId={scene.id} bounds={scene.bounds} tiles={props.drawnFogTiles} /> : null}",
    ]);
    // The TV and a preview are boards given a player's role.
    assert.match(read("features/display/DisplayRoom.tsx"), /<MapStage[^>]*\brole="player"/);
    assert.match(read("features/dm/PlayerPreview.tsx"), /you: \{ memberId, role: "player" \}/);
  });

  test("they come first in the tokens' own layer, which is empty then, and in Isometric between the map and the creatures lying flat", () => {
    const stage = read("canvas/Stage.tsx").replace(/\s+/g, " ");
    assert.match(stage, /<Layer> \{fog && role === "dm" \? <FogStripes [^>]*\/> : null\} \{below\.map\(/);
    const iso = read("canvas/relief/IsoBoard.tsx");
    const at = ["{GROUND_LAYERS.map(", "<FogStripes ", "{flat.map((t) => props.renderToken(t, null))}", "<SightOverlay ", "<FogShape "].map((s) => iso.indexOf(s));
    assert.ok(at.every((i) => i >= 0));
    assert.deepEqual([...at].sort((a, b) => a - b), at);
  });

  test("in Isometric they draw apart first, since the ground's canvas already holds the map", () => {
    assert.match(read("canvas/FogStripes.tsx"), /const isometric = useIsoGround\(\) !== null;/);
    assert.match(read("canvas/FogStripes.tsx"), /<Group listening=\{false\} isolated=\{isometric\}>/);
  });
});
