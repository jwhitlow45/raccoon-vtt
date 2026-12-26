import assert from "node:assert/strict";
import { findDoor } from "../doors/doors.ts";
import { describe, test } from "node:test";
import { lift } from "#shared/discoveryTestutil.ts";
import type { BuildChunk, Drawing, Light, Pin, RoomState, Scene, Stamp } from "#shared/model.ts";
import { withCellVision } from "#shared/perPlayerTestutil.ts";
import { projectState } from "#shared/project.ts";
import { character, DM, member, reveal, room, scene, template, token, trap } from "#shared/testutil.ts";
import { floorViewOf } from "../../state/floorView.ts";
import { ATTIC, GROUND, UPPER, thornToken, tower } from "#shared/floorLinksTestutil.ts";
import { filterRows, frameRect, listItems, openlyListed, outlineRows, playerRows, ROW_PX, rowRect, windowRange, type OutlineRow } from "./rows.ts";

const stamp = (id: string, o: Partial<Stamp> = {}): Stamp => ({ id, rev: 0, sceneId: "s1", art: { key: "chest" }, x: 20, y: 20, w: 1, h: 1, rotation: 0, z: 0, visibility: "all", ...o });
const pin = (id: string, o: Partial<Pin> = {}): Pin => ({ id, rev: 0, sceneId: "s1", x: 4.5, y: 4.5, color: "#ff0000", visibility: "all", ...o });
const light = (id: string): Light => ({ id, rev: 0, sceneId: "s1", x: 6, y: 6, bright: 20, dim: 20, on: true, label: "Brazier" }) as Light;
const drawing = (id: string, o: Partial<Drawing> = {}): Drawing => ({
  id,
  rev: 0,
  sceneId: "s1",
  kind: "line",
  points: [1, 1, 6, 3],
  style: { stroke: "#fff", width: 2, opacity: 1 },
  ownerId: "p1",
  visibility: "all",
  ...o,
});
const chunk = (edges: BuildChunk["edges"], walls?: BuildChunk["walls"]): BuildChunk => ({ sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges, ...(walls ? { walls } : {}) });

function byKey(rows: OutlineRow[]): Map<string, OutlineRow> {
  return new Map(rows.map((r) => [r.key, r]));
}

describe("the scene outliner's rows", () => {
  test("traps (docs/design/design-v1-traps.md 4.6): each with its state, Found or Hidden as players get it, and a door trap whose door is gone", () => {
    const state = room({
      scenes: { s1: scene("s1", { fogEnabled: true }) },
      traps: {
        pit: trap("pit"),
        net: trap("net", { name: "Falling Net", state: "sprung", found: true, zone: { wire: { a: [1, 1], b: [3, 1] } } }),
        far: trap("far", { name: "Far Pit", state: "disarmed", found: true, zone: { cells: [{ x: 30, y: 30, w: 1, h: 1 }] } }),
        needle: trap("needle", { name: "Poisoned Needle", zone: { door: { edge: "9,9,w" } } }),
        other: trap("other", { sceneId: "s2" }),
      },
    });
    reveal(state, "s1", { x: 0, y: 0, w: 10, h: 10 });
    const r = byKey(outlineRows(state, "s1", new Map()));
    assert.equal(r.get("trap:other"), undefined);
    assert.deepEqual([r.get("trap:pit")?.detail, r.get("trap:pit")?.mark, r.get("trap:pit")?.group], ["Armed", "Hidden", "traps"]);
    assert.deepEqual([r.get("trap:net")?.detail, r.get("trap:net")?.mark], ["Sprung", "Found"]);
    assert.deepEqual([r.get("trap:far")?.detail, r.get("trap:far")?.mark], ["Disarmed", "Found, under fog"]);
    assert.equal(r.get("trap:needle")?.detail, "Armed. Its door is gone");
    assert.deepEqual(r.get("trap:pit")?.rect, { x: 4, y: 4, width: 2, height: 2 });
    assert.deepEqual(
      filterRows([...r.values()], "", "traps").map((x) => x.name),
      ["Falling Net", "Far Pit", "Hidden Pit", "Poisoned Needle"],
    );
  });

  test("every kind is listed in its group with what players get of it, read through the projection", () => {
    const state = room({
      scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2") },
      tokens: {
        seen: token("seen", { name: "Goblin", number: 1, x: 2, y: 2 }),
        dark: token("dark", { name: "Ogre", x: 30, y: 20 }),
        hid: token("hid", { name: "Assassin", x: 2, y: 3, visibility: "dm" }),
        hero: token("hero", { name: "Thorn", kind: "pc", x: 31, y: 21, ownerIds: ["p1"] }),
        other: token("other", { sceneId: "s2" }),
      },
      labels: { l1: { id: "l1", rev: 0, sceneId: "s1", x: 3, y: 3, text: "Trap", size: 1 }, l2: { id: "l2", rev: 0, sceneId: "s1", x: 30, y: 25, text: "Lair", size: 1 } },
      stamps: { st1: stamp("st1", { x: 3, y: 2 }), st2: stamp("st2", { x: 3, y: 2, visibility: "dm" }), st3: stamp("st3") },
      lights: { li1: light("li1") },
      templates: { a1: template("a1", { visibility: "dm", label: "Darkness" }), a2: template("a2", { ownerId: "p1", spell: "Fireball" }) },
      drawings: { d1: drawing("d1"), d2: drawing("d2", { kind: "text", text: "Here be dragons", visibility: "dm", ownerId: "dm1" }) },
      buildChunks: {
        "s1:0,0": chunk(
          { "4,4,n": { kind: "door", state: "locked", secret: true, discovered: false }, "5,4,n": { kind: "door", state: "open", secret: false, discovered: false }, "6,4,w": { kind: "window" }, "7,4,n": { kind: "wall" } },
          [{ id: "fw1", a: [8, 8], b: [9.5, 8], f: { kind: "door", state: "closed", secret: true, discovered: true } }],
        ),
      },
    });
    state.meta.settings.playersSeeAoeOfOthers = false;
    reveal(state, "s1", { x: 0, y: 0, w: 10, h: 10 });
    const rows = outlineRows(state, "s1", new Map());
    const r = byKey(rows);
    assert.equal(r.get("token:other"), undefined, "only the scene in view");
    assert.equal(r.get("token:seen")?.name, "Goblin 1");
    assert.equal(r.get("token:seen")?.mark, null);
    assert.equal(r.get("token:dark")?.mark, "Under fog");
    assert.equal(r.get("token:hid")?.mark, "Hidden");
    assert.equal(r.get("token:hero")?.mark, null, "the party is never under the fog");
    assert.equal(r.get("label:l1")?.mark, null);
    assert.equal(r.get("label:l2")?.mark, "Under fog");
    assert.equal(r.get("stamp:st1")?.name, "Chest");
    assert.equal(r.get("stamp:st1")?.mark, null);
    assert.equal(r.get("stamp:st2")?.mark, "DM only");
    assert.equal(r.get("stamp:st3")?.mark, "Under fog");
    assert.equal(r.get("light:li1")?.mark, "DM only");
    assert.equal(r.get("light:li1")?.name, "Brazier");
    assert.equal(r.get("area:a1")?.mark, "DM only");
    assert.equal(r.get("area:a2")?.mark, "Only p1", "a player's area other players may not see");
    assert.equal(r.get("area:a2")?.name, "Fireball");
    assert.equal(r.get("drawing:d1")?.mark, null);
    assert.equal(r.get("drawing:d2")?.name, "Here be dragons");
    assert.equal(r.get("drawing:d2")?.mark, "DM only");
    const doors = rows.filter((x) => x.group === "doors");
    assert.deepEqual(
      doors.map((d) => [d.name, d.mark]),
      [
        ["Secret door", "Secret door, hidden"],
        ["Secret door", "Secret door, found"],
        ["Door", null],
        ["Window", null],
      ],
      "secret doors first, hidden before found, free ones included, plain walls left out",
    );
    assert.deepEqual(doors[0]?.segment, { a: { x: 4, y: 4 }, b: { x: 5, y: 4 } });
    for (const d of doors.filter((x) => x.kind === "door")) assert.equal(findDoor(state.buildChunks, "s1", d.door!)?.a.x, d.segment?.a.x, `${d.id} names its own door, edge and free alike`);
    assert.deepEqual(
      [...new Set(rows.map((x) => x.group))],
      ["tokens", "map", "areas", "drawings", "doors"],
    );
  });

  test("a companion reads whose it is, away from its character when none of its tokens stands here, and searching companion finds it (docs/design/design-v1-combat-flow.md 3.6.10)", () => {
    const state = room({ characters: { bree: character("bree", { name: "Bree" }) } });
    state.tokens.bt = token("bt", { kind: "pc", actor: { ref: "bree" }, sceneId: "s1" });
    state.tokens.ws = token("ws", { kind: "npc", name: "Wildfire Spirit", sceneId: "s1", ownerIds: ["p1"], companion: { of: "bree", turn: "shared" } });
    state.tokens.left = token("left", { kind: "npc", name: "Owl", sceneId: "s2", ownerIds: ["p1"], companion: { of: "bree", turn: "own" } });
    const here = byKey(outlineRows(state, "s1", new Map())).get("token:ws")!;
    assert.equal(here.detail, "Companion of Bree, D4");
    assert.equal(here.mark, null);
    const away = byKey(outlineRows(state, "s2", new Map())).get("token:left")!;
    assert.equal(away.detail, "Companion of Bree, D4");
    assert.equal(away.mark, "Away from Bree");
    assert.deepEqual(filterRows(outlineRows(state, "s1", new Map()), "companion", null).map((r) => r.id), ["ws"]);
  });

  test("a mark agrees with what a player is sent, token by token", () => {
    const state = room({ scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2") } });
    for (let i = 0; i < 30; i++) state.tokens[`t${i}`] = token(`t${i}`, { x: (i * 7) % 38, y: (i * 5) % 28, visibility: i % 7 === 0 ? "dm" : "all" });
    reveal(state, "s1", { x: 5, y: 5, w: 12, h: 9 });
    const sent = projectState(state, { memberId: "p2", role: "player" }, { sceneId: null }).tokens;
    for (const row of outlineRows(state, "s1", new Map()).filter((x) => x.kind === "token")) {
      assert.equal(row.mark === null, sent[row.id] !== undefined, row.id);
    }
  });

  test("a scene not shown to players reads as it will once they are moved to it", () => {
    const state = room({ scenes: { s1: scene("s1"), s2: scene("s2", { fogEnabled: true }) }, tokens: { t: token("t", { sceneId: "s2", x: 30, y: 20 }) } });
    reveal(state, "s2", { x: 0, y: 0, w: 4, h: 4 });
    assert.equal(outlineRows(state, "s2", new Map())[0]?.mark, "Under fog");
    state.meta.view = { follow: false, blackout: true };
    assert.equal(outlineRows(state, "s2", new Map())[0]?.mark, "Under fog", "a blackout is not what the scene holds");
  });

  test("on a party vision scene a creature outside the party's sight says so", () => {
    const state = room({ scenes: { s1: scene("s1", { vision: { on: true, light: "dark" } }), s2: scene("s2") }, tokens: { m: token("m", { x: 30, y: 20 }) } });
    assert.equal(outlineRows(state, "s1", new Map())[0]?.mark, "Out of the party's sight");
  });

  test("a pin answers for its page: DM only, one player's, or anyone's under the fog rule", () => {
    const state = room({
      scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2") },
      journal: {
        all: { id: "all", rev: 0, title: "Old map", access: "all", blocks: [] },
        dm: { id: "dm", rev: 0, title: "Secrets", access: "dm", blocks: [] },
        thorn: { id: "thorn", rev: 0, title: "Letter", access: { member: "p1" }, blocks: [] },
      },
      pins: { p1: pin("p1", { pageId: "all" }), p2: pin("p2", { pageId: "dm" }), p3: pin("p3", { pageId: "thorn" }), p4: pin("p4", { visibility: "dm" }), p5: pin("p5", { x: 30.5, y: 20.5, pageId: "thorn" }) },
    });
    reveal(state, "s1", { x: 0, y: 0, w: 10, h: 10 });
    const r = byKey(outlineRows(state, "s1", new Map()));
    assert.equal(r.get("pin:p1")?.mark, null);
    assert.equal(r.get("pin:p1")?.name, "Old map", "a pin with no label shows its page's title");
    assert.equal(r.get("pin:p2")?.mark, "DM only");
    assert.equal(r.get("pin:p3")?.mark, "Only p1");
    assert.equal(r.get("pin:p4")?.mark, "DM only");
    assert.equal(r.get("pin:p5")?.mark, "Under fog", "the page's reader is under the fog too");
  });

  describe("whether a press takes the players' maps along (openlyListed)", () => {
    /** One of each kind on the scene players are on, revealed but for its far corner, as the DM's device holds it. */
    const held = (over: Partial<Scene> = {}, change: (state: RoomState) => void = () => {}): RoomState => {
      const state = room({
        scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 32, h: 32 }, ...over }), s2: scene("s2") },
        members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
        characters: { bree: character("bree", { ownerIds: ["p1"] }) },
        tokens: { bree: token("bree", { x: 2, y: 2, kind: "pc", actor: { ref: "bree" } }), gob: token("gob", { x: 4, y: 3 }), far: token("far", { x: 25, y: 25 }) },
        stamps: { s: stamp("s", { x: 3, y: 3 }), hidden: stamp("hidden", { x: 3, y: 3, visibility: "dm" }), away: stamp("away", { x: 25, y: 25 }) },
        labels: { l: { id: "l", rev: 0, sceneId: "s1", x: 3, y: 3, text: "Hall", size: 1 }, away: { id: "away", rev: 0, sceneId: "s1", x: 25, y: 25, text: "Vault", size: 1 } },
        pins: { p: pin("p"), away: pin("away", { x: 25.5, y: 25.5 }), hidden: pin("hidden", { visibility: "dm" }) },
        lights: { li: light("li") },
        templates: { onGob: template("onGob", { ownerId: "dm1", attachedTo: "gob" }), onFar: template("onFar", { ownerId: "dm1", attachedTo: "far" }), hidden: template("hidden", { ownerId: "dm1", visibility: "dm" }) },
        drawings: { d: drawing("d"), hidden: drawing("hidden", { visibility: "dm" }), ruler: drawing("ruler", { anchors: ["gob", null, null] } as Partial<Drawing>) },
        traps: { found: trap("found", { found: true }), unfound: trap("unfound") },
        buildChunks: {
          "s1:0,0": chunk(
            { "3,3,n": { kind: "door", state: "closed", secret: false, discovered: false }, "5,3,n": { kind: "door", state: "closed", secret: true, discovered: false }, "6,3,n": { kind: "door", state: "closed", secret: true, discovered: true }, "4,4,w": { kind: "window" } },
            [{ id: "door", a: [2.2, 5.3], b: [2.8, 5.9], f: { kind: "door", state: "locked", secret: false, discovered: false } }, { id: "pane", a: [4, 5.5], b: [7, 5.5], f: { kind: "window" } }],
          ),
          "s1:1,1": { ...chunk({ "25,25,n": { kind: "door", state: "closed", secret: false, discovered: false } }), cx: 1, cy: 1 },
        },
      });
      state.meta = { ...state.meta, playerSceneId: "s1", view: { follow: true, blackout: false } };
      reveal(state, "s1", { x: 0, y: 0, w: 12, h: 12 });
      change(state);
      return withCellVision(() => projectState(state, DM, { sceneId: "s1" }) as unknown as RoomState);
    };
    const along = (state: RoomState): string[] => {
      const rows = outlineRows(state, "s1", new Map());
      assert.equal(rows.length, 27, "every row is asked");
      return rows.filter((r) => openlyListed(state, "s1", r)).map((r) => r.key).sort();
    };
    const OPEN = ["area:onGob", "door:0,0:3,3,n", "door:0,0:6,3,n", "door:0,0:door", "drawing:d", "label:l", "pin:p", "stamp:s", "token:bree", "token:gob", "trap:found", "window:0,0:4,4,w", "window:0,0:pane"];

    test("what every player has takes them along, and what the DM hid, lies under fog or nobody has found does not, nor a light or a ruler kept on a creature", () => {
      assert.deepEqual(along(held()), OPEN);
    });

    test("nothing does behind a blackout, or on a scene the players are not on", () => {
      assert.deepEqual(along(held({}, (s) => void (s.meta.view = { follow: true, blackout: true }))), []);
      assert.deepEqual(along(held({}, (s) => void (s.meta.playerSceneId = "s2"))), []);
    });

    test("on ground players only remember, what they may remember otherwise does not", () => {
      // The party explored it all and walked on: only what Bree sees from the corner is as it stands now.
      const explored = (state: RoomState) => {
        state.fogTiles = {};
        lift(state, "party", { x: 0, y: 0, w: 12, h: 12 });
        Object.assign(state.tokens.bree!, { x: 11, y: 11 });
        state.tokens.gob!.fogExempt = true;
      };
      const vision = { on: true, light: "bright" } as const;
      assert.deepEqual(along(held({ vision }, explored)), ["area:onGob", "drawing:d", "pin:p", "token:bree", "token:gob", "trap:found"]);
      const back = (state: RoomState) => (explored(state), void Object.assign(state.tokens.bree!, { x: 2, y: 2 }));
      assert.deepEqual(along(held({ vision }, back)), OPEN.filter((key) => key !== "window:0,0:pane" && key !== "door:0,0:6,3,n"), "a window is held where one of its squares is only remembered");
      // On a scene where each player sees for themselves, what one of them sees is not what everyone does.
      const alone = (state: RoomState) => (back(state), (state.tokens.gob!.fogExempt = false), void (state.holders.s1 = { sceneId: "s1", rev: 0, entries: [{ memberId: "p1", on: true }] }));
      assert.deepEqual(along(held({ vision: { ...vision, perPlayer: true } }, alone)), ["drawing:d", "pin:p", "token:bree", "trap:found"]);
    });
  });

  test("search narrows every group by name and detail, and a chip to one group", () => {
    const state = room({
      tokens: { a: token("a", { name: "Goblin" }), b: token("b", { name: "Goblin boss" }), c: token("c", { name: "Owlbear" }) },
      drawings: { d: drawing("d", { kind: "text", text: "Goblin camp" }) },
    });
    const rows = outlineRows(state, "s1", new Map());
    assert.deepEqual(filterRows(rows, "gob", null).map((r) => r.id), ["a", "b", "d"]);
    assert.deepEqual(filterRows(rows, "GOBLIN boss", null).map((r) => r.id), ["b"]);
    assert.deepEqual(filterRows(rows, "goblin", "drawings").map((r) => r.id), ["d"]);
    assert.deepEqual(filterRows(rows, "monster", null).map((r) => r.id), ["a", "b", "c"], "the detail line counts too");
    assert.deepEqual(filterRows(rows, "", "tokens").length, 3);
  });

  test("groups fold to their header, with their count", () => {
    const state = room({ tokens: { a: token("a"), b: token("b") }, drawings: { d: drawing("d") } });
    const rows = outlineRows(state, "s1", new Map());
    const open = listItems(rows, new Set());
    assert.deepEqual(open.map((i) => (i.kind === "header" ? `${i.title} (${i.count})` : i.row.id)), ["Creatures and objects (2)", "a", "b", "Drawings (1)", "d"]);
    const folded = listItems(rows, new Set(["tokens"]));
    assert.deepEqual(folded.map((i) => (i.kind === "header" ? `${i.title}${i.folded ? " folded" : ""}` : i.row.id)), ["Creatures and objects folded", "Drawings", "d"]);
  });

  test("a tap frames the item's rectangle with room around it", () => {
    const state = room({ tokens: { big: token("big", { x: 10, y: 10, size: "large" }) }, lights: { li: light("li") } });
    const r = byKey(outlineRows(state, "s1", new Map()));
    assert.deepEqual(r.get("token:big")?.rect, { x: 10, y: 10, width: 2, height: 2 });
    assert.deepEqual(frameRect({ x: 10, y: 10, width: 2, height: 2 }), { x: 7, y: 7, width: 8, height: 8 });
    // A point grows to a few cells, so a light is framed with what is around it.
    assert.deepEqual(frameRect(r.get("light:li")!.rect), { x: 2, y: 2, width: 8, height: 8 });
    assert.deepEqual(frameRect({ x: 0, y: 0, width: 20, height: 4 }), { x: -3, y: -3, width: 26, height: 10 });
  });

  test("a row's box is read again from the room as it is, for every kind, and there is none for a thing that has gone or is on another scene", () => {
    const at = (x: number, y: number, sceneId = "s1") =>
      room({
        tokens: { t: token("t", { sceneId, x, y }) },
        stamps: { st: stamp("st", { sceneId, x, y }) },
        labels: { la: { id: "la", rev: 0, sceneId, x, y, text: "Well", size: "m", rotation: 0 } as unknown as RoomState["labels"][string] },
        pins: { p: pin("p", { sceneId, x, y }) },
        lights: { li: { ...light("li"), sceneId, x, y } },
        templates: { a: template("a", { sceneId, origin: { x, y, z: 0 } }) },
        drawings: { d: drawing("d", { sceneId, points: [x, y, x + 2, y + 1] }) },
        traps: { tr: trap("tr", { sceneId, zone: { cells: [{ x, y, w: 1, h: 1 }] } }) },
        buildChunks: { "s1:0,0": { ...chunk({ [`${x},${y},n`]: { kind: "door", state: "closed" } as BuildChunk["edges"][string] }, [{ id: "w1", a: [x, y], b: [x + 1, y + 1], f: { kind: "window" } }] as unknown as BuildChunk["walls"]), sceneId } },
      });
    const [here, moved] = [at(3, 4), at(9, 8)];
    const rows = outlineRows(here, "s1", new Map());
    assert.deepEqual(new Set(rows.map((r) => r.kind)), new Set(["token", "stamp", "label", "pin", "light", "area", "drawing", "trap", "door", "window"]));
    for (const row of rows) {
      assert.deepEqual(rowRect(here, "s1", row), row.rect, row.key);
      const now = rowRect(moved, "s1", row);
      // A door's id is the edge it is on, so one on another edge is another door.
      if (row.kind === "door") assert.equal(now, null);
      else assert.deepEqual(now, { ...row.rect, x: row.rect.x + 6, y: row.rect.y + 4 }, row.key);
      assert.equal(rowRect(room(), "s1", row), null, `${row.key}, gone`);
      assert.equal(rowRect(at(3, 4, "s2"), "s1", row), null, `${row.key}, on another scene`);
    }
  });

  test("the window renders the rows in view and a few past each edge", () => {
    // In lines, so the cases hold whatever height a line is.
    assert.deepEqual(windowRange({ listTop: 0, viewHeight: ROW_PX * 10, count: 5000, overscan: 0 }), { start: 0, end: 10 });
    assert.deepEqual(windowRange({ listTop: -ROW_PX * 100, viewHeight: ROW_PX * 10, count: 5000, overscan: 5 }), { start: 95, end: 115 });
    assert.deepEqual(windowRange({ listTop: ROW_PX * 4.5, viewHeight: ROW_PX * 10, count: 5000, overscan: 0 }), { start: 0, end: 6 }, "a list lower in the panel");
    assert.deepEqual(windowRange({ listTop: -ROW_PX * 4990, viewHeight: ROW_PX * 20, count: 5000, overscan: 8 }), { start: 4982, end: 5000 });
    assert.deepEqual(windowRange({ listTop: ROW_PX * 20, viewHeight: ROW_PX * 10, count: 5000, overscan: 0 }), { start: 0, end: 0 }, "a list below the view");
  });
  test("Other floors (design-v1-floors.md 9.6): a row for each creature and object on another floor of the scene, its cell and the floor's name its detail, lowest floor first, none on a scene of one floor", () => {
    const state = tower({
      tokens: {
        thorn: thornToken(),
        imp: token("imp", { name: "Imp", sceneId: UPPER, x: 4, y: 4 }),
        bat: token("bat", { name: "Bat", sceneId: ATTIC, x: 2, y: 2 }),
        urn: token("urn", { name: "Urn", kind: "object", sceneId: UPPER, x: 8, y: 9, visibility: "dm" }),
        away: token("away", { name: "Elsewhere", sceneId: "s2" }),
      },
    });
    const cut = floorViewOf(state, GROUND) as typeof state;
    const rows = outlineRows(cut, GROUND, new Map(), state);
    const other = rows.filter((r) => r.group === "other");
    assert.deepEqual(
      other.map((r) => [r.id, r.name, r.detail, r.mark, r.floor]),
      [
        ["imp", "Imp", "E5 on Upper floor", null, UPPER],
        ["urn", "Urn", "I10 on Upper floor", "Hidden", UPPER],
        ["bat", "Bat", "C3 on Attic", null, ATTIC],
      ],
      "bottom floor first, then by name, the scene's own floor and other scenes left out",
    );
    assert.deepEqual(rows.filter((r) => r.group === "tokens").map((r) => r.id), ["thorn"], "the floor shown keeps its own group");
    assert.deepEqual(filterRows(rows, "attic", null).map((r) => r.id), ["bat"], "searchable by the floor's name");
    assert.deepEqual(filterRows(rows, "", "other").map((r) => r.id), ["imp", "urn", "bat"]);
    assert.deepEqual(other[0]?.rect, { x: 4, y: 4, width: 1, height: 1 });
    const headers = listItems(rows, new Set()).flatMap((i) => (i.kind === "header" ? [i.title] : []));
    assert.equal(headers.at(-1), "Other floors", "the last group");
    const up = outlineRows(floorViewOf(state, UPPER) as typeof state, UPPER, new Map(), state);
    assert.deepEqual(up.filter((r) => r.group === "other").map((r) => r.id), ["thorn", "bat"], "from Upper, Ground's Thorn then the Attic's Bat");
    const one = room({ tokens: { a: token("a"), b: token("b", { sceneId: "s2" }) } });
    assert.deepEqual(outlineRows(one, "s1", new Map()).filter((r) => r.group === "other"), [], "a scene of one floor has no group");
  });

  test("a companion one floor from its character is not away from them (FLR4-SEEN-1)", () => {
    const state = tower({
      characters: { bree: character("bree", { name: "Bree" }) },
      tokens: {
        bt: token("bt", { kind: "pc", actor: { ref: "bree" }, sceneId: UPPER }),
        ws: token("ws", { kind: "npc", name: "Wildfire Spirit", sceneId: GROUND, ownerIds: ["p1"], companion: { of: "bree", turn: "shared" } }),
        owl: token("owl", { kind: "npc", name: "Owl", sceneId: "s2", ownerIds: ["p1"], companion: { of: "bree", turn: "own" } }),
      },
    });
    const here = outlineRows(floorViewOf(state, GROUND) as typeof state, GROUND, new Map(), state).find((r) => r.id === "ws")!;
    assert.deepEqual([here.detail, here.mark], ["Companion of Bree, D4", null]);
    const own = outlineRows(state, "s2", new Map()).find((r) => r.id === "owl")!;
    assert.equal(own.mark, "Away from Bree", "another scene's character is still away");
  });

  test("a creature's second line names its kind and cell, and its height and edge", () => {
    const state = room({
      tokens: {
        a: token("a", { name: "Goblin", x: 3, y: 4 }),
        b: token("b", { name: "Bat", x: 3, y: 4, elevation: 10 }),
        c: token("c", { name: "Ogre", size: "large", x: 3, y: 4 }),
        d: token("d", { name: "Lost", x: -2, y: 4 }),
        e: token("e", { name: "Statue", kind: "object", x: 23, y: 5 }),
      },
    });
    state.scenes.s1!.bounds = { w: 24, h: 16 };
    const r = byKey(outlineRows(state, "s1", new Map()));
    assert.equal(r.get("token:a")?.detail, "Monster, D5");
    assert.equal(r.get("token:b")?.detail, "Monster, D5, 10 ft up");
    assert.equal(r.get("token:c")?.detail, "Monster, D5 through E6");
    assert.equal(r.get("token:d")?.detail, "Monster, off the map");
    assert.equal(r.get("token:e")?.detail, "Object, X6");
    assert.deepEqual(filterRows([...r.values()], "d5", null).map((x) => x.id).sort(), ["a", "b", "c"], "searchable by cell");
  });

  test("a door or window reads the cells it lies between, at the edge of, or at (D-175)", () => {
    const state = room({
      scenes: { s1: scene("s1", { bounds: { w: 24, h: 16 } }) },
      buildChunks: {
        "s1:0,0": chunk(
          { "3,7,n": { kind: "door", state: "closed", secret: false, discovered: false }, "3,0,n": { kind: "door", state: "open", secret: false, discovered: false }, "6,4,w": { kind: "window" } },
          [{ id: "fw1", a: [3.2, 6.3], b: [3.8, 6.9], f: { kind: "door", state: "locked", secret: false, discovered: false } }],
        ),
      },
    });
    const doors = outlineRows(state, "s1", new Map()).filter((x) => x.group === "doors");
    assert.deepEqual(
      doors.map((d) => d.detail).sort(),
      ["Between F5 and G5", "Closed, between D7 and D8", "Locked, at D7", "Open, at the edge of D1"],
    );
  });

  test("a player's rows are the creatures and objects of the floor shown, each with kind and cell, no marks and no other group", () => {
    const state = room({
      scenes: { s1: scene("s1", { bounds: { w: 24, h: 16 } }) },
      tokens: {
        thorn: token("thorn", { name: "Thorn", kind: "pc", x: 2, y: 3, ownerIds: ["p1"] }),
        gob: token("gob", { name: "Goblin", x: 3, y: 4, hpVisibility: "label" }),
        far: token("far", { name: "Elsewhere", sceneId: "s2" }),
      },
    });
    const rows = playerRows(state, "s1", new Map());
    assert.deepEqual(
      rows.map((r) => [r.name, r.detail, r.mark, r.group]),
      [
        ["Goblin", "Monster, D5", null, "tokens"],
        ["Thorn", "Character, C4", null, "tokens"],
      ],
    );
    assert.deepEqual(listItems(rows, new Set()).map((i) => (i.kind === "header" ? i.title : i.row.id)), ["Creatures and objects", "gob", "thorn"]);
  });
});
