import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { creatureBonus, type SrdRolls } from "#shared/dice/bonus.ts";
import type { Actor, Character, PcStats, RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { loadSrdRolls } from "#shared/srd/rolls.ts";
import { DM, P1, P2, actor, character, room, token } from "#shared/testutil.ts";
import { vitals } from "./statSummary.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { QuickNumbers } = await import("./QuickNumbers.tsx");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { failSrdRollsForTests, holdSrdRollsForTests } = await import("../dice/useDiceView.ts");

/**
 * The quick numbers under a token's name (docs/design/design-v1-token-panel-groups.md 3),
 * from each viewer's own copy of the room, as the panel reads it: what
 * `vitals()` gives that viewer, initiative by the same rule, and each unit
 * named in full.
 */
function numbersFor(viewer: typeof DM, t: Token): { names: string[]; markup: string } {
  const state = room();
  state.tokens[t.id] = t;
  const view = projectState(state, viewer, { sceneId: "s1" });
  const seen = view.tokens[t.id] as Token;
  const a = ("inline" in seen.actor ? seen.actor.inline : undefined) as Partial<Actor> | undefined;
  const full = viewer.role === "dm" || (seen.ownerIds ?? []).includes(viewer.memberId);
  const items = vitals({ actor: a, token: seen, fullAccess: full, place: "panel" });
  const markup = renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(QuickNumbers, { items, actor: a, character: undefined, token: seen }) }));
  return { names: [...markup.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]!), markup };
}

describe("the quick numbers under a token's name", () => {
  test("the DM reads AC, speed, Passive Perception, initiative, the elevation and the sheet link, each named in full, PP and Init from the words they show", () => {
    const t = token("g", { elevation: 20, actor: { inline: actor({ ac: 15, speeds: { walk: 30, fly: 60 }, passivePerception: 14, initBonus: 2, sheetUrl: "https://www.dndbeyond.com/characters/12345" }) } });
    const { names, markup } = numbersFor(DM, t);
    assert.deepEqual(names, ["Armor Class 15", "Speed 30 ft, Fly 60 ft", "PP 14, Passive Perception", "Init +2, Initiative", "Elevation 20 ft", "Open the sheet"]);
    assert.match(markup, />PP<\/span> <strong>14<\/strong>/, "a short word beside the number, read at once on a phone");
    assert.match(markup, /<button type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="PP 14, Passive Perception"/, "and a press says what it means");
    assert.match(markup, /href="https:\/\/www\.dndbeyond\.com\/characters\/12345" target="_blank" rel="noopener noreferrer"/);
  });

  test("a player looking at a monster reads only what their copy holds: its elevation", () => {
    const t = token("g", { elevation: -10, actor: { inline: actor({ ac: 15, passivePerception: 14, initBonus: -1, sheetUrl: "https://www.dndbeyond.com/characters/12345" }) } });
    const { names } = numbersFor(P1, t);
    assert.deepEqual(names, ["Elevation -10 ft"]);
  });

  test("an owner reads their own creature's numbers, a negative initiative signed", () => {
    const t = token("w", { kind: "npc", ownerIds: ["p1"], actor: { inline: actor({ ac: 12, initBonus: -1 }) } });
    const { names } = numbersFor(P1, t);
    assert.ok(names.includes("Init −1, Initiative"));
    assert.ok(names.includes("Armor Class 12"));
  });

  test("AC and the speed make one part and the rest another, so no number wraps alone under the others", () => {
    const parts = (markup: string) =>
      [...markup.matchAll(/<span data-quick-part="(\w+)"[^>]*>(.*?)(?=<span data-quick-part=|<\/div>$)/g)].map((m) => [m[1]!, [...m[2]!.matchAll(/aria-label="([^"]+)"/g)].map((n) => n[1]!)] as const);
    const one = numbersFor(DM, token("g", { actor: { inline: actor({ ac: 15, speeds: { walk: 30 }, passivePerception: 11, initBonus: 1 }) } }));
    assert.deepEqual(parts(one.markup), [
      ["lead", ["Armor Class 15", "Speed 30 ft"]],
      ["rest", ["PP 11, Passive Perception", "Init +1, Initiative"]],
    ]);
    // A speed of two modes stays whole with AC (D-261026-15), each mode its own unbroken piece for the part to wrap between.
    const two = numbersFor(DM, token("g", { elevation: 20, actor: { inline: actor({ ac: 15, speeds: { walk: 30, fly: 60 }, passivePerception: 14, initBonus: 2 }) } }));
    assert.deepEqual(parts(two.markup), [
      ["lead", ["Armor Class 15", "Speed 30 ft, Fly 60 ft"]],
      ["rest", ["PP 14, Passive Perception", "Init +2, Initiative", "Elevation 20 ft"]],
    ]);
    const lead = /<span data-quick-part="lead"[^>]*>(.*?)<span data-quick-part="rest"/.exec(two.markup)?.[1] ?? "";
    assert.match(lead, /<strong data-unit="speed" style="white-space:nowrap">30 ft,<\/strong><strong data-unit="speed" style="white-space:nowrap">Fly 60 ft<\/strong>/);
    assert.doesNotMatch(two.markup, /data-speed-pp/, "no mode of the speed goes with Passive Perception");
    // Only the rest: a player's view of a monster.
    const rest = numbersFor(P1, token("g", { elevation: -10, actor: { inline: actor({ ac: 15 }) } }));
    assert.deepEqual(parts(rest.markup), [["rest", ["Elevation -10 ft"]]]);
  });

  test("an object has no speed, Passive Perception or initiative, and nothing draws when there is nothing to say", () => {
    const chest = token("o", { kind: "object", actor: { inline: actor({ ac: 0, passivePerception: undefined, initBonus: 3 }) } });
    const { names, markup } = numbersFor(DM, chest);
    assert.equal(names.some((n) => /Speed|Passive|Initiative/.test(n)), false);
    if (names.length === 0) assert.equal(markup, "");
  });
});

describe("a character's Init in a shape (OPUS-TERMS-7)", () => {
  /** Dexterity 16, so the druid's own Initiative is +3. */
  const stats: PcStats = { ...structuredClone(EMPTY_PC_STATS as PcStats), abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 15, cha: 8 } };
  const BEAR = { srdId: "brown-bear" } as const;
  const druid = (own: Partial<Actor>, block: boolean): Character => character("bree", { level: 5, ...(block ? { stats } : {}), actor: actor({ initBonus: 3, ...own }) });

  /** What the viewer's quick numbers name, from their own copy of the room. */
  function names(state: RoomState, viewer: typeof DM): string[] {
    const view = projectState(state, viewer, { sceneId: "s1" });
    const seen = view.characters.bree as Character;
    const store = createStore(() => ({ view, you: { memberId: viewer.memberId, role: viewer.role }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
    const markup = renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: {} as never,
        assets: {} as never,
        children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(QuickNumbers, { items: [], actor: seen.actor, character: seen, token: { kind: "pc", elevation: 0 } }) }),
      }),
    );
    return [...markup.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]!);
  }
  const roomOf = (bree: Character) => room({ characters: { bree } });
  const rolled = (state: RoomState, srd: SrdRolls) => creatureBonus({ ...state, srd }, { characterId: "bree" }, { kind: "initiative" });

  test("it is the bonus the roll adds: with no shape, in Wild Shape with and without a stat block, and under Polymorph", async (t) => {
    const srd = await loadSrdRolls();
    t.after(holdSrdRollsForTests(srd));
    for (const [what, bree, bonus] of [
      ["no shape", druid({}, true), 3],
      ["Wild Shape with a stat block", druid({ ...BEAR, wildShape: true }, true), 1],
      ["Wild Shape with no stat block", druid({ ...BEAR, wildShape: true }, false), 3],
      ["Polymorph", druid({ ...BEAR }, true), 3],
    ] as const) {
      const state = roomOf(bree);
      assert.equal(rolled(state, srd), bonus, `${what}: the roll`);
      for (const viewer of [DM, P1]) assert.deepEqual(names(state, viewer), [`Init +${bonus}, Initiative`], `${what}, for ${viewer.memberId}`);
      assert.deepEqual(names(state, P2), [], `${what}: a player who does not play the character reads none`);
    }
  });

  test("in Wild Shape with a stat block it waits for the beast's numbers, and shows no other bonus while they load or after they failed", (t) => {
    const wild = roomOf(druid({ ...BEAR, wildShape: true }, true));
    assert.deepEqual(names(wild, DM), [], "loading");
    assert.deepEqual(names(roomOf(druid({ ...BEAR }, true)), DM), ["Init +3, Initiative"], "Polymorph waits for nothing");
    t.after(failSrdRollsForTests());
    assert.deepEqual(names(wild, DM), [], "failed");
  });
});
