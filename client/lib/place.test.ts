import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { JournalPage, RoomState } from "#shared/model.ts";
import { character, scene, token } from "#shared/testutil.ts";
import { subpageKey } from "../features/panels.ts";
import { recordPage } from "../features/search/route.ts";
import { INITIAL_LOCAL } from "../state/panels.ts";
import type { You } from "../state/types.ts";
import { dropPlace, KEPT_FOR_MS, openingLocal, pageKept, parsePlace, readPlace, standing, standingLocal, writePlace, type KeptMap, type Place, type RoomNow } from "./place.ts";

/* What a page keeps over a reload (docs/design/design-v1-reload-keeps.md 1 and 6): reading a record, and what of it still stands. */

const NOW = 1_800_000_000_000;
const DM: You = { memberId: "dana", role: "dm" };
const PAT: You = { memberId: "pat", role: "player" };

const MAP: KeptMap = { floor: "crypt", alone: false, own: { x: 12.5, y: 8, zoom: 60 }, screen: null, selected: ["rat"], bar: true, multi: false, tool: { id: "fog", choices: { shape: "brush" } } };
function dms(over: Partial<Place> = {}): Place {
  return {
    v: 1,
    at: NOW - 1000,
    reads: 0,
    member: "dana",
    role: "dm",
    panels: { tab: "token", panel: "token", sheetHidden: false },
    pages: { journal: "page1", character: "thorn" },
    scroll: [{ panel: "token", at: { top: 300, left: 0, end: false, page: null, subject: "rat" } }],
    scene: "crypt",
    pick: null,
    map: MAP,
    ...over,
  };
}
const pats = (over: Partial<Place> = {}): Place => dms({ member: "pat", role: "player", scene: null, pick: { sceneId: "crypt", followed: "mat", turn: { row: "e1", round: 2 } }, ...over });
const read = (raw: unknown, you: You = DM, now = NOW) => parsePlace(typeof raw === "string" ? raw : JSON.stringify(raw), you, now);

/** A tab's storage. */
function tab(stored: Record<string, string> = {}) {
  const items = new Map(Object.entries(stored));
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
}
const KEY = "rvtt.place.R1";

const view = (over: Partial<RoomState> = {}): NonNullable<RoomNow["view"]> => ({
  scenes: { mat: scene("mat"), crypt: scene("crypt") },
  tokens: { rat: token("rat", { sceneId: "crypt" }), goblin: token("goblin", { sceneId: "mat" }) },
  journal: { page1: { id: "page1" } as JournalPage },
  characters: { thorn: character("thorn") },
  ...over,
});
const room = (over: Partial<RoomNow> = {}): RoomNow => ({ you: DM, view: view(), sceneId: "crypt", projectedSceneId: "crypt", ...over });

describe("reading a record", () => {
  test("one as it was written comes back whole, the DM's and a player's, and the same from its stored text", () => {
    assert.deepEqual(read(dms()), dms());
    assert.deepEqual(read(pats(), PAT), pats());
    // As this build stores it, so a later build that reads another shape finds out here.
    const stored = '{"v":1,"at":1799999999000,"reads":1,"member":"pat","role":"player","panels":{"tab":"journal","panel":null,"sheetHidden":false},"pages":{"journal":"page1"},"scroll":[],"scene":null,"pick":null,"map":{"floor":"mat","alone":false,"own":"fit","screen":{"x":3,"y":4,"zoom":50},"selected":[],"bar":false,"multi":true,"tool":null}}';
    assert.deepEqual(read(stored, PAT), pats({ reads: 1, panels: { tab: "journal", panel: null, sheetHidden: false }, pages: { journal: "page1" }, scroll: [], pick: null, map: { floor: "mat", alone: false, own: "fit", screen: { x: 3, y: 4, zoom: 50 }, selected: [], bar: false, multi: true, tool: null } }));
  });

  const none: [string, unknown, You?][] = [
    ["text", "hello"],
    ["an empty object", {}],
    ["a list", []],
    ["null", "null"],
    ["of a version to come", { ...dms(), v: 2 }],
    ["of another member", dms({ member: "eve" })],
    ["of another role", dms(), { memberId: "dana", role: "player" }],
    ["two hours old", dms({ at: NOW - 2 * 3_600_000 })],
    ["a moment past the hour", dms({ at: NOW - KEPT_FOR_MS - 1 })],
    ["from tomorrow", dms({ at: NOW + 86_400_000 })],
    ["with no time", { ...dms(), at: null }],
    ["read by two pages in a row", dms({ reads: 2 })],
    ["with a count that is none", { ...dms(), reads: -1 }],
  ];
  for (const [what, raw, you] of none) test(`${what} counts as none`, () => assert.equal(read(raw, you), null));
  test("at the hour and after one reading it still counts", () => assert.ok(read(dms({ at: NOW - KEPT_FOR_MS, reads: 1 }))));

  const MAPS: [string, Partial<Record<keyof KeptMap, unknown>>, Partial<KeptMap>][] = [
    ["a place with no number", { own: { x: null, y: 1, zoom: 50 } }, { own: null }],
    ["a zoom of 1e9", { own: { x: 1, y: 1, zoom: 1e9 } }, { own: null }],
    ["a zoom of 0", { screen: { x: 1, y: 1, zoom: 0 } }, { screen: null }],
    ["a place past every scene", { own: { x: 1e300, y: 1, zoom: 50 } }, { own: null }],
    ["a selection that is none", { selected: "rat" }, { selected: [] }],
    ["a selection with others in it", { selected: ["rat", 4, null, "rat", ""] }, { selected: ["rat"] }],
    ["no word whether the app took the DM there, which tells the others nothing", { alone: undefined }, { alone: true }],
    ["a tool with no name", { tool: { choices: {} } }, { tool: null }],
  ];
  for (const [what, broken, left] of MAPS) test(`${what} costs that part of the map alone`, () => assert.deepEqual(read(dms({ map: { ...MAP, ...broken } as KeptMap })), dms({ map: { ...MAP, ...left } })));

  test("a player's record never names a scene, and a DM's no pick", () => {
    assert.equal(read(pats({ scene: "crypt" }), PAT)?.scene, null);
    assert.equal(read(dms({ pick: pats().pick }))?.pick, null);
  });

  test("a character page never picked is not the list", () => {
    assert.equal("character" in read(dms({ pages: { journal: null } }))!.pages!, false);
    assert.equal(read(dms({ pages: { journal: null, character: null } }))!.pages!.character, null);
  });
});

describe("the tab's storage", () => {
  test("a reading leaves the record there and counts, two reloads in a row read one place, and a third after two deaths reads none", () => {
    const at = tab();
    writePlace("R1", dms(), at);
    for (const reads of [1, 2]) {
      assert.deepEqual(readPlace("R1", DM, NOW, at), { place: dms({ reads: reads - 1 }), reads });
      // What the timer of a page that dies writes.
      writePlace("R1", dms({ reads }), at);
    }
    assert.deepEqual(readPlace("R1", DM, NOW, at), { place: null, reads: 0 });
    assert.equal(at.items.size, 0, "and it is gone");
  });

  test("a room's record is its own, and dropping it ends it", () => {
    const at = tab();
    writePlace("R1", dms(), at);
    assert.equal(readPlace("R2", DM, NOW, at).place, null);
    dropPlace("R1", at);
    assert.equal(at.items.size, 0);
  });

  test("another member's record goes as this one opens", () => {
    const at = tab({ [KEY]: JSON.stringify(dms({ member: "eve" })) });
    assert.equal(readPlace("R1", DM, NOW, at).place, null);
    assert.equal(at.items.size, 0);
  });

  test("blocked storage opens the page as today, with nothing thrown", () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    const blocked = { getItem: refuse, setItem: refuse, removeItem: refuse };
    assert.deepEqual(readPlace("R1", DM, NOW, blocked), { place: null, reads: 0 });
    writePlace("R1", dms(), blocked);
    dropPlace("R1", blocked);
  });
});

describe("what of a record stands in the room", () => {
  test("all of it where the room holds it all", () => {
    const { pages, scroll, scene: on, map } = dms();
    assert.deepEqual(standing(dms(), room()), { pages, scroll, scene: on, map });
  });

  test("a creature gone or on another floor is not selected, the bar goes with the last, and so does the scroll about it", () => {
    for (const tokens of [{}, { rat: token("rat", { sceneId: "mat" }) }] as RoomState["tokens"][]) {
      const now = standing(dms(), room({ view: view({ tokens }) }));
      assert.deepEqual([now.map?.selected, now.map?.bar, now.scroll], [[], false, []]);
      assert.deepEqual(now.map?.own, MAP.own, "the map stays");
    }
  });

  test("with another floor on screen the map's part goes whole, and the pages stay", () => {
    const now = standing(dms(), room({ sceneId: "mat", projectedSceneId: "mat" }));
    assert.deepEqual([now.map, now.scene, now.scroll, now.pages], [null, null, [], dms().pages]);
  });

  test("a page taken from its readers and a character gone give the lists, and the scroll of such a page goes", () => {
    const at = { top: 90, left: 0, end: false, page: "Journal\npage:page1", subject: null };
    const place = dms({ scroll: [{ panel: "journal", at }] });
    assert.equal(standing(place, room()).scroll.length, 1);
    const now = standing(place, room({ view: view({ journal: {}, characters: {} }) }));
    assert.deepEqual([now.pages, now.scroll], [{ journal: null, character: null }, []]);
  });

  test("a room that answers in another role, or is not there, has none of it", () => {
    for (const now of [room({ you: { memberId: "dana", role: "player" } }), room({ you: PAT }), room({ view: null })]) assert.deepEqual(standing(dms(), now), { pages: { journal: null }, scroll: [], scene: null, map: null });
  });

  test("the pages whose scroll is kept are first pages, views of them and the two that come back, by the keys their panels publish", () => {
    const pages = { journal: "page1", character: "thorn" };
    const journal = (id: string) => subpageKey({ parent: "Journal", title: "The traitor", id: recordPage("page", id) });
    const sheet = (id: string) => subpageKey({ parent: "Characters", title: "Thorn", id: recordPage("character", id) });
    for (const page of [null, "library", journal("page1"), sheet("thorn")]) assert.equal(pageKept(page, pages), true, String(page));
    for (const page of [journal("page2"), sheet("bree"), subpageKey({ parent: "Encounters", title: "The traitor's den" })]) assert.equal(pageKept(page, pages), false, page);
    assert.equal(pageKept(journal("page1"), { journal: null }), false);
  });
});

describe("the page's own state from a record", () => {
  const offered = (id: string) => (id === "gone" ? null : id);

  test("starts on the panel, the selection and the tool, with no move of the map for the bar", () => {
    assert.deepEqual(openingLocal(dms({ map: { ...MAP, selected: ["goblin", "rat"], multi: true } }), offered), { ...INITIAL_LOCAL, tab: "token", panel: "token", selectedIds: ["goblin", "rat"], selectedId: "rat", multi: true, actionBar: true, tool: "fog" });
  });

  test("a panel no longer offered gives the first one and no sheet, and a bar with nothing selected none", () => {
    assert.deepEqual(openingLocal(dms({ panels: { tab: "gone", panel: "gone", sheetHidden: true }, map: { ...MAP, selected: [], tool: null } }), offered), INITIAL_LOCAL);
    assert.deepEqual(openingLocal(dms({ panels: null, map: null }), offered), INITIAL_LOCAL);
  });

  test("the map's part that went takes the selection and the tool along, but not a tool opened since", () => {
    const local = openingLocal(dms(), offered);
    assert.deepEqual(standingLocal(local, MAP, null), { ...INITIAL_LOCAL, tab: "token", panel: "token" });
    assert.equal(standingLocal({ ...local, tool: "grid" }, MAP, null).tool, "grid");
    assert.equal(standingLocal({ ...local, multi: true }, { ...MAP, multi: true }, null).multi, false);
    assert.deepEqual(standingLocal(local, MAP, MAP), local);
    assert.equal(standingLocal(INITIAL_LOCAL, null, null), INITIAL_LOCAL);
  });
});

describe("any record", () => {
  const IDS = ["crypt", "mat", "rat", "goblin", "thorn", "page1", "gone", "__proto__", "toString"];
  const id = fc.constantFrom(...IDS);
  const junk = fc.oneof(fc.constant(null), fc.constant(undefined), fc.constant(NaN), fc.constant(1e9), fc.constant(-1), fc.boolean(), fc.string(), id, fc.constant([]), fc.constant({}), fc.object({ maxDepth: 2 }));
  const spot = fc.record({ x: fc.integer({ min: 0, max: 40 }), y: fc.integer({ min: 0, max: 40 }), zoom: fc.integer({ min: 10, max: 200 }) });
  const place: fc.Arbitrary<Place> = fc.record({
    v: fc.constant(1 as const),
    at: fc.integer({ min: NOW - KEPT_FOR_MS, max: NOW }),
    reads: fc.integer({ min: 0, max: 1 }),
    member: fc.constant("dana"),
    role: fc.constant("dm" as const),
    panels: fc.record({ tab: id, panel: fc.option(id), sheetHidden: fc.boolean() }),
    pages: fc.record({ journal: fc.option(id), character: fc.option(id) }),
    scroll: fc.array(fc.record({ panel: id, at: fc.record({ top: fc.nat(), left: fc.nat(), end: fc.boolean(), page: fc.option(id.map((x) => `Journal\npage:${x}`)), subject: fc.option(id) }) }), { maxLength: 2 }),
    scene: fc.option(id),
    pick: fc.option(fc.record({ sceneId: id, followed: fc.option(id), turn: fc.option(fc.record({ row: id, round: fc.nat() })) })),
    map: fc.option(fc.record({ floor: id, alone: fc.boolean(), own: fc.option(fc.oneof(spot, fc.constant("fit" as const))), screen: fc.option(spot), selected: fc.uniqueArray(id), bar: fc.boolean(), multi: fc.boolean(), tool: fc.option(fc.record({ id, choices: fc.jsonValue() })) })),
  });
  const PARTS = ["panels", "pages", "scroll", "scene", "pick", "map"] as const;

  test("names nothing the room does not hold, never a scene for a player, and no broken part costs another", () => {
    fc.assert(
      fc.property(place, fc.constantFrom("dm" as const, "player" as const), fc.constantFrom(...PARTS), junk, fc.constantFrom("crypt", "mat", null), fc.subarray(["rat", "goblin", "thorn", "page1", "crypt"]), (made, role, part, broken, shown, held) => {
        const you: You = { memberId: "dana", role };
        const whole = parsePlace(JSON.stringify({ ...made, role }), you, NOW);
        const hurt = parsePlace(JSON.stringify({ ...made, role, [part]: broken }), you, NOW);
        assert.ok(whole && hurt);
        for (const other of PARTS) if (other !== part) assert.deepEqual(hurt[other], whole[other], `${part} cost ${other}`);
        const has = (x: string) => held.includes(x);
        const full = view();
        const pick = <T,>(from: Record<string, T>) => Object.fromEntries(Object.entries(from).filter(([k]) => k === "mat" || has(k)));
        const now: RoomNow = { you, view: { scenes: pick(full.scenes), tokens: pick(full.tokens), journal: pick(full.journal), characters: pick(full.characters) }, sceneId: shown === "crypt" && !has("crypt") ? "mat" : shown, projectedSceneId: shown };
        for (const one of [whole, hurt]) {
          const { pages, scroll, scene: on, map } = standing(one, now);
          for (const token of map?.selected ?? []) assert.equal(now.view!.tokens[token]?.sceneId, now.sceneId);
          if (map) assert.equal(map.floor, now.sceneId);
          if (pages.journal !== null) assert.ok(Object.hasOwn(now.view!.journal, pages.journal));
          if (pages.character) assert.ok(Object.hasOwn(now.view!.characters, pages.character));
          assert.ok(on === null || (role === "dm" && on === now.projectedSceneId));
          for (const { at } of scroll) {
            assert.ok(at.subject === null || at.subject === map?.selected.at(-1));
            assert.ok(at.page === null || at.page.endsWith(`:${pages.journal}`));
          }
        }
        if (role === "player") assert.equal(whole.scene, null);
      }),
      { numRuns: 1000 },
    );
  });
});
