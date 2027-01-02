import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, describe, mock, test } from "node:test";
import { createElement, type FunctionComponent, type ReactNode } from "react";
import { createStore } from "zustand";
import { CHUNK_CELLS, type Character, type RoomState } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { occupiedCells, occupiedHexes } from "#shared/rules/footprint.ts";
import { gridOfShape, isHex, sceneGrid } from "#shared/rules/grid.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { hexAt, hexCenter, type HexGrid } from "#shared/rules/hex.ts";
import type { SrdMonster } from "#shared/srd/monsters.ts";
import { character, rng, room, scene, token } from "#shared/testutil.ts";
import { cellName, cellNameAt, cellWords } from "../../lib/cellWords.ts";
import { TOP_DOWN } from "../../lib/view.ts";
import { RoomScope, RoomScopeProvider } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { toolVoiceSlot } from "../../state/toolbar.ts";
import { pinSlot } from "../pins/store.ts";
import { beginPlacing, keysAside, placementSlot, placingNow, placingTool, setPending, stopPlacing, type Pending } from "../tokens/placement.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";
import { createPlaceHost, restingVoice } from "./host.ts";
import { placersSlot } from "./placers.ts";

const { placeTool, placeAt } = await import("../tokens/placeTool.tsx");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");

/** A 16 by 16 scene with a 10 ft platform over cells 8 to 11 each way. */
function platform(over: Parameters<typeof scene>[1] = {}): RoomState {
  const state = room();
  state.scenes.s1 = scene("s1", { bounds: { w: 16, h: 16 }, ...over });
  const feet = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) feet[y * CHUNK_CELLS + x] = 10;
  state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(feet) };
  return state;
}

const ARROWS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

type Sent = { t: string; token: TokenInput };

function setUp(state = platform(), dispatches = true) {
  const scope = new RoomScope();
  const local = { tool: "add-token", selectedId: null as string | null };
  const log = { sent: [] as Sent[], notes: [] as string[], selected: [] as [string, unknown][], focused: 0, loose: false };
  let n = 0;
  const ctx = {
    actions: { dispatch: (op: Sent) => (dispatches ? (log.sent.push(op), 1) : null), newId: () => `t${n++}` },
    ui: {
      select: (id: string, how: unknown) => log.selected.push([id, how]),
      setTool: (id: string) => {
        local.tool = id;
      },
      notify: (text: string) => log.notes.push(text),
    },
    getState: () => ({ view: state, local }),
    scene: state.scenes.s1!,
    role: "dm",
    camera: () => ({ x: 0, y: 0, scale: 40 }),
    scope,
  } as unknown as ToolContext;
  const slot = scope.get(placementSlot);
  slot.tool = "add-token";
  scope.get(stageKeysSlot).middle = () => ({ x: 7.3, y: 9.8 });
  placeTool.activate!(ctx);
  const host = createPlaceHost(scope, () => ({ ctx, tool: local.tool, scene: state.scenes.s1!, view: TOP_DOWN }), restingVoice(scope), { take: () => void log.focused++, loose: () => log.loose });
  slot.host = host;
  return { state, scope, ctx, slot, host, log, local, said: () => scope.get(toolVoiceSlot).getState().text, marker: () => slot.store.getState().marker };
}

describe("the marker's keys", () => {
  beforeEach(() => mock.timers.reset());

  test("the first arrow shows it in the middle of the map in view, and the next ones move it and say where it stands", () => {
    const { host, marker, said, log } = setUp();
    host.step([1, 0], 1);
    assert.deepEqual(marker()?.at, { x: 7.5, y: 9.5 }, "the first press shows it and moves nothing");
    assert.equal(log.focused, 1);
    assert.equal(said(), "In the middle of the view, at H10.");
    host.step([1, 0], 1);
    assert.deepEqual(marker()?.at, { x: 8.5, y: 9.5 });
    assert.equal(said(), "1 square right from where it started, at I10. On ground 10 ft up.");
    host.step([0, -1], 5);
    assert.deepEqual(marker()?.at, { x: 8.5, y: 4.5 });
    assert.equal(said(), "1 square right and 5 up from where it started, at I5.");
  });

  test("an arrow gives the marker focus back once it fell to the page or the map, and takes it from no control", () => {
    const { host, log } = setUp();
    host.show();
    host.step([1, 0], 1);
    assert.equal(log.focused, 1, "as it shows, and no more while the marker or a control has it");
    log.loose = true;
    host.step([1, 0], 1);
    assert.equal(log.focused, 2, "after a drag of the map");
  });

  test("a held arrow is heard once, half a second after the last repeat", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { host, said } = setUp();
    host.show();
    host.step([0, -1], 1);
    for (let i = 0; i < 3; i++) {
      host.step([0, -1], 1, true);
      mock.timers.tick(100);
    }
    assert.equal(said(), "1 square up from where it started, at H9.", "the repeats are not said as they come");
    mock.timers.tick(400);
    assert.equal(said(), "4 squares up from where it started, at H6.");
    mock.timers.reset();
  });

  test("a fresh press after a held one says its own words at once, and the held one's never come after them", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { host, said } = setUp();
    host.show();
    host.step([0, -1], 1, true);
    host.step([0, 1], 1);
    assert.equal(said(), "Back where it started, at H10.");
    mock.timers.tick(1000);
    assert.equal(said(), "Back where it started, at H10.");
    mock.timers.reset();
  });

  test("a resting line about a marker that has gone is never said, however it went", () => {
    const ways: Record<string, (t: ReturnType<typeof setUp>) => void> = {
      "Escape or Cancel": ({ scope, ctx }) => stopPlacing(scope, ctx.ui, { restore: true }),
      "Enter": ({ host }) => host.commit(),
      // As PlaceMarkerHost ends it for another tool, a click that placed, another scene or floor, or a pin's pane.
      "the map's own end": ({ slot }) => slot.store.setState({ marker: null, opener: null }),
    };
    for (const [how, end] of Object.entries(ways)) {
      mock.timers.enable({ apis: ["setTimeout"] });
      const t = setUp();
      t.host.show();
      t.host.step([0, -1], 1, true);
      end(t);
      const after = t.said();
      mock.timers.tick(1000);
      assert.equal(t.marker(), null, how);
      assert.equal(t.said(), after, how);
      mock.timers.reset();
    }
  });

  test("300 random runs of steps, stops, placements and time: a line about the marker's place is only said while it stands there, and a held arrow is heard at rest", () => {
    const random = rng(23);
    const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
    const PLACE = /where it started|In the middle of the view|The map ends here/;
    for (let run = 0; run < 300; run++) {
      mock.timers.enable({ apis: ["setTimeout"] });
      const t = setUp();
      const did: string[] = [];
      const why = () => `run ${run}: ${did.join(", ")}`;
      const here = () => {
        const m = t.marker();
        return m && cellNameAt(sceneGrid(t.state.scenes.s1!), t.state.scenes.s1!.bounds, m.at);
      };
      t.scope.get(toolVoiceSlot).subscribe(({ text }) => {
        if (!PLACE.test(text)) return;
        assert.ok(t.marker(), `"${text}" with no marker, ${why()}`);
        const cell = /, at ([A-Z]+\d+)\./.exec(text)?.[1];
        if (cell) assert.equal(cell, here(), `"${text}", ${why()}`);
      });
      const actions: Record<string, () => void> = {
        step: () => t.host.step(ARROWS[int(0, 3)]!, random() < 0.2 ? 5 : 1),
        held: () => t.host.step(ARROWS[int(0, 3)]!, 1, true),
        time: () => mock.timers.tick(int(1, 900)),
        stop: () => stopPlacing(t.scope, t.ctx.ui, { restore: true }),
        place: () => t.host.commit(),
        // The two ways PlaceMarkerHost ends it, with another tool in use and with this one still in use.
        tool: () => {
          t.local.tool = "ruler";
          t.slot.store.setState({ marker: null, opener: null });
        },
        scene: () => t.slot.store.setState({ marker: null, opener: null }),
        // Another device shrank the scene, and the marker is drawn back inside it (PlaceMarker).
        inside: () => {
          const m = t.marker();
          if (m) t.slot.store.setState({ marker: { ...m, at: { x: 0.5, y: 0.5 } } });
        },
        start: () => {
          t.local.tool = "add-token";
          t.slot.tool = "add-token";
          t.host.show();
        },
      };
      const names = Object.keys(actions);
      for (let i = int(3, 14); i > 0; i--) {
        // Mostly held arrows and time passing, so the marker often goes or moves while a line waits.
        const dice = random();
        const name = dice < 0.4 ? "held" : dice < 0.65 ? "time" : names[int(0, names.length - 1)]!;
        did.push(name);
        actions[name]!();
      }
      if (!t.marker()) actions.start!();
      did.push("held", "rest");
      actions.held!();
      t.scope.get(toolVoiceSlot).setState({ text: "" });
      mock.timers.tick(500);
      assert.match(t.said(), PLACE, why());
      mock.timers.reset();
    }
  });

  test("on a hex scene it stands on hexes and counts them", () => {
    const { host, marker, said, state } = setUp(platform({ gridShape: "hexRows" }));
    host.show();
    host.step([1, 0], 1);
    const g = gridOfShape("hexRows") as HexGrid;
    assert.equal(state.scenes.s1!.gridShape, "hexRows");
    assert.deepEqual(marker()?.at, hexCenter(g, hexAt(g, marker()!.at)));
    assert.match(said(), /^1 hex right from where it started, at [A-Z]\d+\./);
  });
});

describe("placing at the marker", () => {
  const SRD = JSON.parse(readFileSync(new URL("../../../shared/srd/monsters.json", import.meta.url), "utf8")) as SrdMonster[];
  const GOBLINS: Extract<Pending, { kind: "monster" }> = { kind: "monster", monster: SRD.find((m) => m.srdId === "goblin-warrior")!, count: 4, hp: null, hidden: false, inLair: false };
  const CASES: readonly (readonly [string, Pending])[] = [
    ["a blank monster", { kind: "blank", tokenKind: "monster" }],
    ["4 × Goblin Warrior", GOBLINS],
  ];
  /** A token without its id, which a preview makes up. */
  const bare = ({ id: _id, ...rest }: TokenInput) => rest;

  for (const [what, pending] of CASES) {
    test(`${what}: Enter sends just what the ghosts showed and what a tap there sends, selects it and goes back to Select`, () => {
      const { host, scope, ctx, log, local, marker, said, slot } = setUp();
      setPending(scope, pending);
      host.show();
      host.step([1, 0], 1);
      const at = marker()!.at;
      const ghosts = scope.get(placersSlot).get("add-token")!.ghosts(at, ctx);
      host.commit();
      const sent = log.sent.map((op) => op.token);
      assert.deepEqual(ghosts.map((g) => (g.kind === "token" ? bare(g.token) : g)), sent.map(bare));
      assert.ok(sent.every((t) => (t.elevation ?? 0) === (Math.floor(t.x) >= 8 ? 10 : 0)), "each on the ground under it");
      assert.deepEqual(log.selected, [[sent.at(-1)!.id, { opens: true }]]);
      assert.equal(local.tool, "select");
      assert.equal(marker(), null);
      assert.equal(slot.keyed, sent.at(-1)!.id);
      assert.equal(said(), `Placed ${what}.`);

      const tap = setUp();
      setPending(tap.scope, pending);
      placeAt(at, tap.ctx);
      assert.deepEqual(tap.log.sent, log.sent, "a tap at the same point");
    });
  }

  test("a character left out for want of room is named, by Enter and by a tap, and the rest count as placed", () => {
    const pending = { kind: "batch", what: "Thistle and Bree", preview: () => [], place: () => ({ placed: "t1", leftOut: "No room here for Bree." }) } as unknown as Pending;
    const { host, scope, log, local, said } = setUp();
    setPending(scope, pending);
    host.show();
    host.step([1, 0], 1);
    host.commit();
    assert.deepEqual(log.notes, ["No room here for Bree."]);
    assert.equal(said(), "Placed the others.");
    assert.equal(local.tool, "select");

    const tap = setUp();
    setPending(tap.scope, pending);
    const at = { screen: { x: 40, y: 40 }, world: { x: 1, y: 1 } } as unknown as ToolPointer;
    placeTool.pointer!.down!(at, tap.ctx);
    placeTool.pointer!.up!(at, tap.ctx);
    assert.deepEqual(tap.log.notes, ["No room here for Bree."]);
    assert.equal(tap.local.tool, "select");
  });

  test("a tap whose finger rests on the map as another DM changes the party places the token hidden, if the options said so as it began or as it ended", () => {
    const at = { screen: { x: 40, y: 40 }, world: { x: 1, y: 1 } } as unknown as ToolPointer;
    const placed = (before: boolean, after: boolean, hidden?: boolean) => {
      const state = platform();
      const varo = (party: boolean) => void (state.characters.varo = character("varo", { name: "Varo", ownerIds: [], ...(party ? { party: true } : {}) }));
      varo(before);
      const { ctx, scope, log } = setUp(state);
      setPending(scope, { kind: "character", characterId: "varo", name: "Varo", ...(hidden === undefined ? {} : { hidden }) });
      placeTool.pointer!.down!(at, ctx);
      varo(after);
      placeTool.pointer!.up!(at, ctx);
      assert.equal(log.sent.length, 1);
      return log.sent[0]!.token.visibility;
    };
    assert.deepEqual([placed(false, true), placed(true, false), placed(false, false), placed(true, true)], ["dm", "dm", "dm", undefined]);
    assert.deepEqual([placed(false, true, false), placed(true, false, false)], ["all", "all"], "turned off");
  });

  test("the options row's button, held as another DM changes the party, places the token hidden if the row said so as the press began or as it ended", () => {
    const placed = (press: "pointer" | "Space" | "Shift" | "the click alone", marker: boolean, before: boolean, after: boolean, hidden?: boolean) => {
      const state = platform();
      const varo = (party: boolean) => void (state.characters.varo = character("varo", { name: "Varo", ownerIds: [], ...(party ? { party: true } : {}) }));
      varo(before);
      const { scope, log, host } = setUp(state);
      setPending(scope, { kind: "character", characterId: "varo", name: "Varo", ...(hidden === undefined ? {} : { hidden }) });
      if (marker) host.show();
      const store = createStore(() => ({ view: state, sceneId: "s1", you: { memberId: "dm1", role: "dm" }, local: { tool: "add-token" } }));
      // The strip measures its row before it draws a slot there, so the button is drawn from the slot itself.
      const Here = () => {
        const strip = (placeTool.Options as FunctionComponent)({}) as unknown as { props: { slots: (false | { id: string; control: ReactNode })[] } };
        return strip.props.slots.flatMap((s) => (s && s.id === "here" ? [s.control] : []))[0];
      };
      const page = live(createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(Here) }) }));
      const button = () => page.page.body.all().find((n) => n.type === "button")!;
      if (press === "pointer") page.fire(button(), "onPointerDown", { button: 0, pointerId: 1, pointerType: "touch" });
      if (press === "Space") page.fire(button(), "onKeyDown", { key: " ", repeat: false });
      // A key that presses nothing, such as one held for a screen reader's own command, starts no press.
      if (press === "Shift") page.fire(button(), "onKeyDown", { key: "Shift", repeat: false });
      page.settled(() => {
        varo(after);
        store.setState({ view: { ...state } });
      });
      if (press === "Space") page.fire(button(), "onKeyDown", { key: " ", repeat: true });
      page.click(button(), 1);
      assert.equal(log.sent.length, 1);
      page.unmount();
      return log.sent[0]!.token.visibility;
    };
    for (const press of ["pointer", "Space"] as const)
      for (const marker of [false, true]) {
        assert.deepEqual([placed(press, marker, false, true), placed(press, marker, true, false), placed(press, marker, false, false), placed(press, marker, true, true)], ["dm", "dm", "dm", undefined], press);
        assert.deepEqual([placed(press, marker, false, true, false), placed(press, marker, true, false, false)], ["all", "all"], `${press}, turned off`);
      }
    for (const none of ["Shift", "the click alone"] as const) assert.equal(placed(none, false, false, true), undefined, `${none}: a click with no press goes by the row as it stands`);
  });

  test("a character with no room there is not placed, still waits for a tap, and the line says why", () => {
    const state = platform();
    state.buildChunks["s1:0,0"] = { ...state.buildChunks["s1:0,0"]!, edges: Object.fromEntries(Array.from({ length: 16 }, (_, y) => [`1,${y},w`, { kind: "wall" as const }])) };
    state.characters.bree = character("bree", { name: "Bree", size: "huge" });
    const { ctx, scope, log, local } = setUp(state);
    setPending(scope, { kind: "character", characterId: "bree", name: "Bree" });
    assert.deepEqual(placeAt({ x: 0.5, y: 6.5 }, ctx), { placed: null, why: "No room here for Bree." });
    assert.equal(log.sent.length, 0);
    assert.equal(local.tool, "add-token");
  });

  test("200 random spots, crowds and choices: the ghosts are always just what Enter then sends, and the words name a cell one of them stands on", () => {
    const random = rng(11);
    const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
    for (let i = 0; i < 200; i++) {
      const state = platform(random() < 0.5 ? {} : { gridShape: random() < 0.5 ? "hexRows" : "hexColumns" });
      for (let k = int(0, 12); k > 0; k--) state.tokens[`c${k}`] = token(`c${k}`, { x: int(0, 15), y: int(0, 15), size: random() < 0.3 ? "large" : "medium" });
      const { host, scope, ctx, log, marker, said } = setUp(state);
      scope.get(stageKeysSlot).middle = () => ({ x: random() * 16, y: random() * 16 });
      setPending(scope, random() < 0.3 ? { kind: "blank", tokenKind: "object" } : { ...GOBLINS, count: int(1, 20) });
      host.show();
      for (let k = int(0, 6); k > 0; k--) host.step(([[0, -1], [1, 0], [0, 1], [-1, 0]] as const)[int(0, 3)]!, random() < 0.2 ? 5 : 1);
      const ghosts = scope.get(placersSlot).get("add-token")!.ghosts(marker()!.at, ctx);
      const words = said();
      host.commit();
      assert.ok(log.sent.length > 0, `run ${i}`);
      const named = /, at ([A-Z]+)(\d+)/.exec(words);
      const grid = sceneGrid(state.scenes.s1!);
      const cells = log.sent.flatMap(({ token: t }) => (isHex(grid) ? occupiedHexes(grid, t).map((h) => cellName(h.col, h.row)) : occupiedCells(grid, t).map((c) => cellName(c.x, c.y))));
      // A press the edge stopped says only that.
      if (named) assert.ok(cells.includes(`${named[1]}${named[2]}`), `run ${i}: "${words}" with tokens on ${cells.join()}`);
      else assert.equal(words, "The map ends here.", `run ${i}`);
      assert.deepEqual(ghosts.map((g) => (g.kind === "token" ? bare(g.token) : g)), log.sent.map((op) => bare(op.token)), `run ${i}`);
    }
  });

  test("from a taken cell the words name the free one what waits goes to, as the ghost shows it, and the ground there", () => {
    const { state, host, scope, ctx, said, marker } = setUp();
    const ghost = () => {
      const g = scope.get(placersSlot).get("add-token")!.ghosts(marker()!.at, ctx)[0]!;
      assert.ok(g.kind === "token");
      return cellWords(sceneGrid(state.scenes.s1!), state.scenes.s1!.bounds, g.token);
    };
    /** The marker's words, once they are checked to name the cells its first ghost is on. */
    const heard = () => {
      assert.ok(said().includes(`, at ${ghost()}`), `"${said()}" with the ghost on ${ghost()}`);
      return said();
    };
    state.tokens.orc = token("orc", { x: 7, y: 9 });
    host.show();
    assert.deepEqual(marker()!.at, { x: 7.5, y: 9.5 });
    assert.equal(heard(), "In the middle of the view, at I10, the nearest free square.");
    for (let i = 0; i < 4; i++) host.step([1, 0], 1);
    assert.equal(heard(), "4 squares right from where it started, at L10. On ground 10 ft up.", "a free cell is named alone");
    state.tokens.wolf = token("wolf", { x: 11, y: 8 });
    host.step([0, -1], 1);
    assert.equal(heard(), "4 squares right and 1 up from where it started, at M9, the nearest free square.", "past the platform's edge, on level ground");
    setPending(scope, { ...GOBLINS, monster: SRD.find((m) => m.srdId === "ogre")!, count: 1 });
    host.step([0, -1], 1);
    host.step([0, 1], 1);
    assert.equal(heard(), "4 squares right and 1 up from where it started, at M9 through N10, the nearest free squares.");
  });

  test("a tool's first marker, shown before the canvas activates the tool, names the free cell too", async () => {
    const { state, host, scope, ctx, said } = setUp();
    state.tokens.orc = token("orc", { x: 7, y: 9 });
    scope.get(placersSlot).clear();
    host.show();
    placeTool.activate!(ctx);
    await Promise.resolve();
    assert.equal(said(), "In the middle of the view, at I10, the nearest free square.");
  });

  test("with no marker the button places in the middle of the map in view, and marks nothing as placed by keys", () => {
    const { host, log, slot } = setUp();
    slot.keyed = "older";
    host.commit();
    assert.deepEqual([log.sent[0]!.token.x, log.sent[0]!.token.y], [7, 9]);
    assert.equal(slot.keyed, null);
  });

  test("a character deleted meanwhile places nothing, says why, and the marker stays for another try", () => {
    const { host, scope, state, log, local, marker, said } = setUp();
    state.characters.c1 = { id: "c1", name: "Mira", size: "medium" } as Character;
    setPending(scope, { kind: "character", characterId: "c1", name: "Mira" });
    host.show();
    delete state.characters.c1;
    host.commit();
    assert.deepEqual([log.sent, log.notes, log.selected], [[], ["Mira was deleted, so nothing was placed."], []]);
    assert.equal(local.tool, "add-token");
    assert.ok(marker());
    assert.equal(said(), "In the middle of the view, at H10.", "nothing says it was placed");
  });

  test("a refused create places nothing and adds no second message to the refusal's own", () => {
    const { host, log, local, marker } = setUp(platform(), false);
    host.show();
    host.commit();
    assert.deepEqual([log.notes, log.selected, local.tool], [[], [], "add-token"]);
    assert.ok(marker());
  });
});

describe("a journal page's pin, started with the Pin tool already in use on an open pane", () => {
  test("waits at once, whatever the pane, and Cancel stops it", () => {
    const { scope, ctx, local, slot, marker, log } = setUp();
    local.tool = "pin";
    slot.tool = placingTool("pin");
    const pins = scope.get(pinSlot).store;
    pins.setState({ paneId: "p1" });
    assert.equal(placingNow(scope, "pin"), false);
    pins.setState({ placing: { pageId: "g1", title: "Shrine" } });
    beginPlacing(scope, ctx.ui, "pin", { keyless: false, opener: null });
    assert.equal(slot.asked, null, "nothing is left asked for the next tool");
    assert.deepEqual([marker(), log.focused], [null, 0], "a tap's start shows none");
    slot.host!.show();
    assert.ok(marker());
    stopPlacing(scope, ctx.ui, { restore: true });
    assert.deepEqual([local.tool, marker()], ["select", null]);
  });

  test("no other tool places", () => {
    assert.deepEqual(["add-token", "pin", "select", "trap", ""].map(placingTool), ["add-token", "pin", null, null, null]);
  });
});

describe("stopping", () => {
  test("Add token goes back to Select and lets the marker go", () => {
    const { host, scope, ctx, local, marker, said } = setUp();
    host.show();
    assert.ok(keysAside(scope, "add-token"));
    stopPlacing(scope, ctx.ui, { restore: true });
    assert.deepEqual([local.tool, marker(), said()], ["select", null, "Stopped placing."]);
  });

  test("with no map, where no canvas takes the tool up or lets go of anything, Cancel lets go of what waits and gives Select", () => {
    const { scope, ctx, local, slot } = setUp();
    const pins = scope.get(pinSlot).store;
    // The tool that was in use as the map went stays in the slot.
    for (const left of [null, "pin", "add-token"]) {
      Object.assign(slot, { tool: left, host: null });
      local.tool = "add-token";
      setPending(scope, { kind: "character", characterId: "c1", name: "Bree" });
      stopPlacing(scope, ctx.ui, { restore: true });
      assert.deepEqual([local.tool, slot.store.getState().pending.kind], ["select", "blank"], `${left} left`);
      local.tool = "pin";
      pins.setState({ placing: { pageId: "g1", title: "Shrine" } });
      stopPlacing(scope, ctx.ui, { restore: true });
      assert.deepEqual([local.tool, pins.getState().placing], ["select", null], `${left} left`);
    }
    slot.tool = null;
    local.tool = "ruler";
    stopPlacing(scope, ctx.ui, { restore: true });
    assert.equal(local.tool, "ruler", "nothing waits");
  });

  test("the plain Pin tool stays in use and only its marker goes, and with none it does nothing", () => {
    const { scope, ctx, local, slot, host, marker, said } = setUp();
    local.tool = "pin";
    slot.tool = "pin";
    assert.ok(placingNow(scope, "pin"));
    assert.equal(keysAside(scope, "pin"), false, "a selected token keeps its keys until the marker shows");
    host.show();
    assert.ok(keysAside(scope, "pin"));
    stopPlacing(scope, ctx.ui, { restore: true });
    assert.deepEqual([local.tool, marker(), said()], ["pin", null, "Stopped placing."]);
    scope.get(toolVoiceSlot).setState({ text: "" });
    stopPlacing(scope, ctx.ui, { restore: true });
    assert.equal(said(), "", "Escape with no marker is not its own");
    scope.get(pinSlot).store.setState({ paneId: "p1" });
    assert.equal(placingNow(scope, "pin"), false, "a pin's open pane ends the wait");
  });
});
