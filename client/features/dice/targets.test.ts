import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { DiceRoll, LogEntry, RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, diceLine, numbered, P1, room, token } from "#shared/testutil.ts";
import { hpChips } from "./options.ts";
import { appliedWords, applyTargets, chipName, chipWords, holderOf, MAX_APPLY_CHIPS, moreWords, nextFrom, offersChips, onView, rollChip, rollOrigin, stableTargets, tagKey, type ApplyInput, type ApplyYou, type ChipOrder, type KeptChips } from "./targets.ts";

/*
 * Who a damage roll's "Apply to" chips name (QOL audit Q2, D-261106-102
 * and 116): the roller's enemies nearest first, then everyone else, four
 * at most, one chip a creature, never the roller, and the selection for a
 * roll for no creature here.
 */

const dm: ApplyYou = { role: "dm", memberId: "dm1" };
const pat: ApplyYou = { role: "player", memberId: "p1" };

/** A table on s1: a goblin at 5,5 with a second one beside it, the party to its east, a hidden bugbear north of Thorn, and a dead one. The goblins hold the numbers the table gave them. */
function table(overrides: Partial<RoomState> = {}): RoomState {
  const pc = (id: string, name: string, x: number): Token => token(id, { kind: "pc", name, x, y: 5, disposition: "ally", ownerIds: [], actor: { ref: `c-${id}` } });
  return numbered(room({
    characters: {
      "c-thorn": character("c-thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor() }),
      "c-bree": character("c-bree", { name: "Bree", ownerIds: ["p2"], actor: actor() }),
      "c-wren": character("c-wren", { name: "Wren", ownerIds: [], actor: actor() }),
      "c-ash": character("c-ash", { name: "Ash", ownerIds: [], actor: actor() }),
      "c-lee": character("c-lee", { name: "Lee", ownerIds: [], actor: actor() }),
    },
    tokens: {
      g1: token("g1", { name: "Goblin Warrior", number: 1, x: 5, y: 5 }),
      g2: token("g2", { name: "Goblin Warrior", number: 2, x: 5, y: 6 }),
      thorn: pc("thorn", "Thorn", 6),
      bree: pc("bree", "Bree", 8),
      wren: pc("wren", "Wren", 10),
      ash: pc("ash", "Ash", 12),
      lee: pc("lee", "Lee", 14),
      bugbear: token("bugbear", { name: "Bugbear Warrior", x: 6, y: 4, visibility: "dm" }),
      dead: token("dead", { name: "Skeleton", x: 5, y: 4, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 13, temp: 0 } }) } }),
      crate: token("crate", { kind: "object", name: "Crate", x: 6, y: 6 }),
      far: token("far", { name: "Goblin Boss", sceneId: "s2", x: 6, y: 5 }),
    },
    ...overrides,
  }));
}

const names = (list: readonly { name: string }[]) => list.map((t) => t.name);

describe("applyTargets", () => {
  test("a goblin's damage names its enemies nearest first, four at most, never the goblin itself", () => {
    const got = applyTargets({ labels: new Map(), view: table(), you: dm, sceneId: "s1", origin: { tokenId: "g1" }, selected: [] });
    assert.deepEqual(names(got), ["Thorn", "Bree", "Wren", "Ash"], "the fifth ally nearest, Lee, gets no chip: no range is read");
    assert.equal(got.length, MAX_APPLY_CHIPS);
  });

  test("enemies come first however near the rest stand, then the others by distance, the dead and objects never", () => {
    const view = table();
    // Thorn's hit: the hostiles first, the hidden bugbear included on the DM's map, then the party.
    const got = applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: { characterId: "c-thorn" }, selected: [] });
    assert.deepEqual(names(got), ["Bugbear Warrior", "Goblin Warrior 1", "Goblin Warrior 2", "Bree"]);
    // A neutral roller has no enemies: everyone by distance.
    const neutral = table({ tokens: { ...view.tokens, g1: { ...view.tokens.g1!, disposition: "neutral" } } });
    // The three beside it stand 5 ft off, so their names order them.
    assert.deepEqual(names(applyTargets({ labels: new Map(), view: neutral, you: dm, sceneId: "s1", origin: { tokenId: "g1" }, selected: [] })), ["Bugbear Warrior", "Goblin Warrior 2", "Thorn", "Bree"]);
  });

  test("a typed roll for no creature offers the selected tokens in selection order, and nothing with none selected", () => {
    const view = table();
    assert.deepEqual(names(applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: {}, selected: ["thorn"] })), ["Thorn"]);
    assert.deepEqual(applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: {}, selected: [] }), []);
    // Unranked: the order picked, the dead and those on another scene left out.
    assert.deepEqual(names(applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: {}, selected: ["lee", "dead", "far", "g2", "thorn"] })), ["Lee", "Goblin Warrior 2", "Thorn"]);
  });

  test("a roller on another scene offers the selection, else nothing", () => {
    const view = table();
    assert.deepEqual(names(applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: { tokenId: "far" }, selected: ["g2"] })), ["Goblin Warrior 2"]);
    assert.deepEqual(applyTargets({ labels: new Map(), view, you: dm, sceneId: "s1", origin: { tokenId: "far" }, selected: [] }), []);
    // This device shows no scene: no chips.
    assert.deepEqual(applyTargets({ labels: new Map(), view, you: dm, sceneId: null, origin: { tokenId: "g1" }, selected: ["g2"] }), []);
  });

  test("Thorn with two tokens: as the roller, the nearer one counts and neither is offered. As a target, one chip at the nearer", () => {
    const view = table();
    const two = table({ tokens: { ...view.tokens, thorn2: { ...view.tokens.thorn!, id: "thorn2", x: 2, y: 5 } } });
    const asRoller = applyTargets({ labels: new Map(), view: two, you: dm, sceneId: "s1", origin: { characterId: "c-thorn" }, selected: [] });
    assert.ok(!asRoller.some((t) => t.holder === "character:c-thorn"));
    assert.deepEqual(names(asRoller).slice(0, 1), ["Bugbear Warrior"]);
    // Thorn's far token stands by nobody: the goblins are nearest the near one, whatever the far one sees.
    const asTarget = applyTargets({ labels: new Map(), view: two, you: dm, sceneId: "s1", origin: { tokenId: "g1" }, selected: [] });
    assert.deepEqual(asTarget.filter((t) => t.holder === "character:c-thorn").map((t) => t.tokenId), ["thorn"]);
    // From the roll's token alone, when it is here: a roll for thorn2 measures from thorn2.
    const fromFar = applyTargets({ labels: new Map(), view: two, you: dm, sceneId: "s1", origin: { tokenId: "thorn2" }, selected: [] });
    assert.ok(!fromFar.some((t) => t.holder === "character:c-thorn"), "the roller's other token is the roller too");
  });

  test("leave takes out creatures the roll already landed on", () => {
    const got = applyTargets({ labels: new Map(), view: table(), you: dm, sceneId: "s1", origin: { tokenId: "g1" }, selected: [], leave: new Set(["character:c-thorn"]) });
    assert.deepEqual(names(got), ["Bree", "Wren", "Ash", "Lee"]);
  });

  test("a hidden creature beside the roller is on the DM's chips, never on a player's, whose map is their projection", () => {
    const state = table({ meta: { ...table().meta, settings: { ...table().meta.settings, playersApplyDamage: true } } });
    const dmChips = applyTargets({ labels: new Map(), view: state, you: dm, sceneId: "s1", origin: { characterId: "c-thorn" }, selected: [] });
    assert.ok(dmChips.some((t) => t.tokenId === "bugbear"));
    const view = projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState;
    assert.equal(view.tokens.bugbear, undefined, "the projection holds no hidden token");
    const patChips = applyTargets({ labels: new Map(), view, you: pat, sceneId: "s1", origin: { characterId: "c-thorn" }, selected: ["bugbear"] });
    assert.deepEqual(names(patChips), ["Goblin Warrior 1", "Goblin Warrior 2", "Bree", "Wren"]);
    // Without the setting a player may hurt only their own, and Thorn is the roller.
    const off = projectState(table(), P1, { sceneId: "s1" }) as unknown as RoomState;
    assert.deepEqual(applyTargets({ labels: new Map(), view: off, you: pat, sceneId: "s1", origin: { characterId: "c-thorn" }, selected: [] }), []);
  });

  test("any room: never the roller, the dead, one without HP access or off the map, one chip a creature, enemies first, and the same order however the room was built (property)", () => {
    const dispositions = ["ally", "neutral", "hostile"] as const;
    const tokenArb = fc.record({
      x: fc.integer({ min: 0, max: 20 }),
      y: fc.integer({ min: 0, max: 20 }),
      disposition: fc.constantFrom(...dispositions),
      scene: fc.constantFrom("s1", "s1", "s1", "s2"),
      of: fc.constantFrom(null, null, "c-a", "c-b", "c-c"),
      dead: fc.boolean(),
      object: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
      hidden: fc.boolean(),
      owned: fc.boolean(),
      name: fc.constantFrom("Goblin", "Orc", "Ash", "Bree"),
    });
    fc.assert(
      fc.property(fc.array(tokenArb, { minLength: 1, maxLength: 12 }), fc.nat(), fc.boolean(), fc.boolean(), fc.array(fc.nat(), { maxLength: 6 }), fc.integer({ min: 0, max: 1 }), (specs, pick, asPlayer, applyOn, picked, seed) => {
        const tokens: Record<string, Token> = {};
        specs.forEach((s, i) => {
          const id = `t${i}`;
          tokens[id] = token(id, {
            name: s.name,
            number: i,
            x: s.x,
            y: s.y,
            sceneId: s.scene,
            disposition: s.disposition,
            kind: s.object ? "object" : s.of ? "pc" : "monster",
            visibility: s.hidden ? "dm" : "all",
            ownerIds: s.owned ? ["p1"] : [],
            actor: s.of ? { ref: s.of } : { inline: actor(s.dead ? { life: "dead", hp: { cur: 0, max: 7, temp: 0 } } : {}) },
          });
        });
        const characters = Object.fromEntries(["c-a", "c-b", "c-c"].map((id, i) => [id, character(id, { name: `Hero ${i}`, ownerIds: i === 0 ? ["p1"] : [], actor: actor() })]));
        const base = room({ tokens, characters });
        const state = { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: applyOn } } };
        const ids = Object.keys(tokens);
        const rollerId = ids[pick % ids.length]!;
        const origin = { tokenId: rollerId };
        const selected = picked.map((n) => ids[n % ids.length]!);
        const view = asPlayer ? (projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState) : state;
        const you = asPlayer ? pat : dm;
        const got = applyTargets({ labels: new Map(), view, you, sceneId: "s1", origin, selected });
        assert.ok(got.length <= MAX_APPLY_CHIPS);
        assert.equal(new Set(got.map((t) => t.holder)).size, got.length, "one chip a creature");
        const roller = state.tokens[rollerId]!;
        // A view that holds the roll's token knows whose it is, as far as that copy says: two tokens of one character that
        // is the DM's own are two creatures to a player. A player's roll is always for a creature on their own map.
        const known = view.tokens[rollerId];
        for (const t of got) {
          const seen = view.tokens[t.tokenId];
          assert.ok(seen, "on this viewer's map");
          assert.equal(seen.sceneId, "s1");
          if (known) assert.notEqual(t.holder, holderOf(known), "never the roller");
          assert.notEqual(seen.kind, "object");
          const a = "inline" in seen.actor ? seen.actor.inline : view.characters[seen.actor.ref]?.actor;
          assert.notEqual(a?.life, "dead");
          if (asPlayer && !applyOn) assert.ok(seen.ownerIds.includes("p1") || ("ref" in seen.actor && view.characters[seen.actor.ref]?.ownerIds.includes("p1")), "only their own without the setting");
        }
        // Ranked from a roller on the map: every enemy shown comes before every other.
        if (roller.sceneId === "s1" && view.tokens[rollerId]) {
          const enemy = roller.disposition === "hostile" ? "ally" : roller.disposition === "ally" ? "hostile" : null;
          const flags = got.map((t) => view.tokens[t.tokenId]!.disposition === enemy);
          assert.ok(flags.every((f, i) => i === 0 || f <= flags[i - 1]!), "enemies first");
        }
        // The same room built in another order gives the same chips.
        const shuffled = Object.fromEntries(Object.entries(view.tokens).sort((a, b) => (seed === 0 ? b[0].localeCompare(a[0]) : a[0].localeCompare(b[0]))));
        assert.deepEqual(applyTargets({ labels: new Map(), view: { ...view, tokens: shuffled }, you, sceneId: "s1", origin, selected }), got);
      }),
      { numRuns: 300 },
    );
  });
});

/*
 * A roll's chips keep their first order (D-261222-301): nothing moves under
 * a second tap. Each step below is a draw, as ApplyTo.tsx draws: the order
 * and the start it kept, and what the roll offers now.
 */
describe("stableTargets: a roll's chips keep their places", () => {
  const input = (view: RoomState, over: Partial<ApplyInput> = {}): ApplyInput => ({ labels: new Map(), view, you: dm, sceneId: "s1", origin: { tokenId: "g1" }, selected: [], ...over });
  /** One roll's row, drawn again for each room it is shown. */
  function row() {
    let prev: ChipOrder = {};
    return {
      draw(at: ApplyInput, kept: KeptChips = new Map()) {
        const next = stableTargets(prev, applyTargets({ ...at, cap: Infinity }), kept, at);
        prev = { order: next.targets.map((t) => t.holder), from: next.from };
        return { all: names(next.targets), shown: names(onView(next.targets, next.from)), targets: next.targets, from: next.from };
      },
      turn(at: ApplyInput, kept: KeptChips = new Map()) {
        prev = { ...prev, from: nextFrom(this.draw(at, kept).targets, prev.from) };
        return this.draw(at, kept);
      },
    };
  }
  const killed = (view: RoomState, id: string): RoomState => ({ ...view, tokens: { ...view.tokens, [id]: { ...view.tokens[id]!, actor: { inline: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) } } as Token } });
  const without = (view: RoomState, ...ids: string[]): RoomState => ({ ...view, tokens: Object.fromEntries(Object.entries(view.tokens).filter(([id]) => !ids.includes(id))) });
  const at = (view: RoomState, id: string, x: number): RoomState => ({ ...view, tokens: { ...view.tokens, [id]: { ...view.tokens[id]!, x } } });
  const EVERY = ["Thorn", "Bree", "Wren", "Ash", "Lee", "Bugbear Warrior", "Goblin Warrior 2"];

  test("a fresh roll shows today's four of everyone offered, and tokens that move after it change nothing", () => {
    const r = row();
    const first = r.draw(input(table()));
    assert.deepEqual(first.all, EVERY);
    assert.deepEqual(first.shown, names(applyTargets(input(table()))));
    const moved = at(at(table(), "thorn", 19), "lee", 6);
    assert.deepEqual(names(applyTargets(input(moved))), ["Lee", "Bree", "Wren", "Ash"], "ranked again, they would move");
    assert.deepEqual(r.draw(input(moved)).all, EVERY);
  });

  test("an applied creature keeps its place, dead of the hit too, and an unapplied one that dies leaves it to the next at the end", () => {
    const r = row();
    r.draw(input(table()));
    const landed: KeptChips = new Map([["token:g2", "g2"], ["character:c-bree", "bree"]]);
    assert.deepEqual(r.draw(input(table()), landed).all, EVERY);
    const bree = table({ characters: { ...table().characters, "c-bree": character("c-bree", { name: "Bree", ownerIds: ["p2"], actor: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) }) } });
    assert.deepEqual(r.draw(input(bree), landed).shown, ["Thorn", "Bree", "Wren", "Ash"]);
    assert.deepEqual(r.draw(input(bree)).shown, ["Thorn", "Wren", "Ash", "Lee"], "not applied, dead Bree leaves and Lee joins at the end");
  });

  test("More creatures shows the next four, fewer at the end, then the first four again", () => {
    const r = row();
    r.draw(input(table()));
    assert.deepEqual(r.turn(input(table())).shown, ["Lee", "Bugbear Warrior", "Goblin Warrior 2"]);
    assert.deepEqual(r.turn(input(table())).shown, ["Thorn", "Bree", "Wren", "Ash"]);
    const nine = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id) => ({ tokenId: id, holder: `token:${id}`, name: id }));
    const fours: string[][] = [];
    let from: string | undefined;
    for (let i = 0; i < 4; i++) {
      fours.push(names(onView(nine, from)));
      from = nextFrom(nine, from);
    }
    assert.deepEqual(fours, [["a", "b", "c", "d"], ["e", "f", "g", "h"], ["i"], ["a", "b", "c", "d"]]);
  });

  test("one of the first four that leaves changes nothing on a later four, and the four start at the next one when their first leaves", () => {
    const r = row();
    r.draw(input(table()));
    r.turn(input(table()));
    assert.deepEqual(r.draw(input(without(table(), "bree"))).shown, ["Lee", "Bugbear Warrior", "Goblin Warrior 2"]);
    assert.deepEqual(r.draw(input(without(table(), "bree", "lee"))).shown, ["Bugbear Warrior", "Goblin Warrior 2"]);
    assert.deepEqual(r.draw(input(without(table(), "lee", "bugbear", "g2"))).shown, ["Thorn", "Wren", "Ash", "Bree"], "none left of the later four: the start, and Bree back at the end");
  });

  test("once four or fewer are left, all of them show from the start", () => {
    const r = row();
    r.draw(input(table()));
    r.turn(input(table()));
    const four = r.draw(input(without(table(), "thorn", "bree", "wren")));
    assert.deepEqual([four.shown, four.from], [["Ash", "Lee", "Bugbear Warrior", "Goblin Warrior 2"], undefined]);
  });

  test("a list that follows the selection: a deselected creature leaves, applied or not, and a new or returning one joins at the end", () => {
    const pick = (...selected: string[]) => input(table(), { origin: {}, selected });
    const r = row();
    assert.deepEqual(r.draw(pick("thorn", "bree", "wren", "ash", "lee", "g2")).shown, ["Thorn", "Bree", "Wren", "Ash"]);
    const landed: KeptChips = new Map([["character:c-bree", "bree"]]);
    assert.deepEqual(r.draw(pick("thorn", "wren", "ash", "lee", "g2"), landed).shown, ["Thorn", "Wren", "Ash", "Lee"]);
    assert.deepEqual(r.draw(pick("bree", "thorn", "wren", "ash", "lee", "g2"), landed).all, ["Thorn", "Wren", "Ash", "Lee", "Goblin Warrior 2", "Bree"]);
    assert.deepEqual(r.draw(pick("wren")).all, ["Wren"], "a player's press selects that creature alone");
    // The hit killed Bree, whom the roll no longer offers: her chip still follows the selection.
    const dead = table({ characters: { ...table().characters, "c-bree": character("c-bree", { name: "Bree", ownerIds: ["p2"], actor: actor({ life: "dead", hp: { cur: 0, max: 7, temp: 0 } }) }) } });
    assert.deepEqual(r.draw(input(dead, { origin: {}, selected: ["wren", "bree"] }), landed).all, ["Wren", "Bree"]);
    assert.deepEqual(r.draw(input(dead, { origin: {}, selected: ["wren"] }), landed).all, ["Wren"]);
  });

  test("a player's chip goes with its token, applied or not, its order entry with it, and comes back at the end", () => {
    const state = table();
    const allowed = { ...state, meta: { ...state.meta, settings: { ...state.meta.settings, playersApplyDamage: true } } };
    const seen = (s: RoomState) => input(projectState(s, P1, { sceneId: "s1" }) as unknown as RoomState, { you: pat, origin: { tokenId: "thorn" } });
    const hidden = { ...allowed, tokens: { ...allowed.tokens, g1: { ...allowed.tokens.g1!, visibility: "dm" as const } } };
    const landed: KeptChips = new Map([["token:g1", "g1"]]);
    const r = row();
    const first = r.draw(seen(allowed), landed).targets.map((t) => t.holder);
    assert.ok(first.includes("token:g1") && !first.includes("token:bugbear"));
    assert.ok(!r.draw(seen(hidden), landed).targets.some((t) => t.holder === "token:g1"), "no place is kept for it");
    const back = r.draw(seen(allowed), landed).targets.map((t) => t.holder);
    assert.deepEqual(back, [...first.filter((h) => h !== "token:g1"), "token:g1"]);
    // Dead of the hit when it comes back: still at the end, still the applied one.
    r.draw(seen(hidden), landed);
    assert.equal(r.draw(seen(killed(allowed, "g1")), landed).targets.at(-1)!.holder, "token:g1");
    assert.ok(!r.draw(seen(killed(allowed, "g1"))).targets.some((t) => t.holder === "token:g1"), "and never one the roll did not land on");
  });

  test("the roller gets no chip though the roll was applied to it by hand, nor does an object", () => {
    const got = row().draw(input(table()), new Map([["token:g1", "g1"], ["token:crate", "crate"]]));
    assert.deepEqual(got.all, EVERY);
  });

  test("More creatures' words", () => {
    assert.equal(moreWords(["Skeleton 2", "Skeleton 3"], false), "2 more creatures: Skeleton 2 and Skeleton 3.");
    assert.equal(moreWords(["Skeleton 3"], false), "1 more creature: Skeleton 3.");
    assert.equal(moreWords(["Morgan", "Thistle", "Bree", "Wren"], true), "The first 4 creatures: Morgan, Thistle, Bree and Wren.");
  });
});

describe("rollOrigin", () => {
  test("the first roll's creature, and none for a typed formula", () => {
    assert.deepEqual(rollOrigin([diceLine("9:0", "a", [{ formula: "2d6", faces: [3, 4], total: 7 }])]), {});
    assert.deepEqual(rollOrigin([diceLine("9:0", "a", [{ formula: "1d6+2", faces: [4], total: 6, label: "Scimitar damage, Slashing", tokenId: "g1" }])]), { tokenId: "g1" });
    assert.deepEqual(rollOrigin([diceLine("9:0", "a", [{ formula: "1d8+3", faces: [6], total: 9, label: "Longsword damage, Slashing", characterId: "c-bree" }])]), { characterId: "c-bree" });
  });
});

describe("rollChip: what a chip carries, the HP entry's Use's own", () => {
  const slash: DiceRoll = { formula: "1d6+2", faces: [4], total: 6, label: "Scimitar damage, Slashing", tokenId: "g1", type: "slashing" };
  const line = (id: string, rolls: DiceRoll[], extra = {}): LogEntry => diceLine(id, "tag", rolls, { by: "dm1", ...extra });

  test("a damage roll's chip is the one Use offers for it, its parts and words included", () => {
    const lines = [line("9:0", [slash, { formula: "1d6", faces: [3], total: 3, label: "Scimitar damage, Fire", type: "fire", tokenId: "g1" }])];
    const chip = rollChip(lines)!;
    assert.deepEqual(chip, { ...hpChips(lines, "dm1", "damage", { applied: new Set(), nameOf: () => "" })[0], roll: tagKey("dm1", "tag") });
    assert.equal(chip.amount, 9);
    assert.equal(chipWords(chip), "6 Slashing damage + 3 Fire damage");
    assert.equal(chipName(chip, "Thorn", true), "Apply 6 Slashing damage + 3 Fire damage to Thorn");
    assert.equal(chipName(rollChip([line("9:1", [slash])])!, "Goblin 2", false), "Fill 6 Slashing damage for Goblin 2");
  });

  test("a batch's lines are one chip, and a critical roll says so", () => {
    const lines = [line("9:0", [slash], { batch: "b" }), line("9:1", [{ ...slash, total: 5, crit: "doubleDice" }], { batch: "b" })];
    const chip = rollChip(lines)!;
    assert.deepEqual([chip.amount, chip.lineIds, chip.critical], [11, ["9:0", "9:1"], true]);
  });

  test("a bare typed formula is damage by hand. A d20, healing, any other label or nothing at all is not", () => {
    const typed = rollChip([line("9:0", [{ formula: "2d6+3", faces: [2, 4], total: 9 }])])!;
    assert.deepEqual([typed.amount, chipWords(typed), typed.parts], [9, "9 damage", undefined]);
    const slashing = rollChip([line("9:0", [{ formula: "4d6", faces: [4, 4, 4, 4], total: 16, label: "slashing damage", type: "slashing" }])])!;
    assert.equal(chipName(slashing, "Thorn", true), "Apply 16 Slashing damage to Thorn");
    const sphere = rollChip([line("9:0", [{ formula: "3d6", faces: [4, 4, 4], total: 12, label: "Sphere of Force damage" }])])!;
    assert.deepEqual([chipName(sphere, "Thorn", true), sphere.parts], ["Apply 12 damage to Thorn", undefined]);
    assert.equal(rollChip([line("9:0", [{ formula: "1d20+5", faces: [12], total: 17 }])]), null);
    assert.equal(rollChip([line("9:0", [{ formula: "2d4+2", faces: [3, 3], total: 8, label: "Potion healing" }])]), null);
    assert.equal(rollChip([line("9:0", [{ formula: "1d6", faces: [5], total: 5, label: "Fire Breath recharge" }])]), null);
    assert.equal(rollChip([line("9:0", [{ formula: "2d6-12", faces: [1, 1], total: 0 }])]), null);
    assert.equal(rollChip([]), null);
  });
});

describe("the words and who gets chips", () => {
  test("the applied line and the gate: the DM always, a player only under their own rolls with the setting on", () => {
    assert.equal(appliedWords(["Thorn"]), "Applied to Thorn.");
    assert.equal(appliedWords(["Thorn", "Bree", "Wren"]), "Applied to Thorn, Bree and Wren.");
    assert.deepEqual([offersChips(dm, false, false), offersChips(pat, true, true), offersChips(pat, true, false), offersChips(pat, false, true)], [true, true, false, false]);
  });
});
