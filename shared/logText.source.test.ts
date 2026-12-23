import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { describeEvent, type LogNames } from "./logText.ts";
import type { HpSource, LogEvent, SourceRef, Viewer } from "./model.ts";
import { projectState } from "./project.ts";
import { character, member, numbered, room, scene, token } from "./testutil.ts";

/*
 * Where an HP change came from, in words (docs/design/design-v1-damage-source.md
 * A3, A6, S3): the reader's view of an HP line's `source` picks the form, and a
 * player's device names a creature only while its view still holds it.
 */

type Hp = Extract<LogEvent, { type: "hp" }>;

const state = room({
  members: { dm1: member("dm1", "dm"), p1: { ...member("p1"), name: "Morgan" }, p2: { ...member("p2"), name: "Bree" } },
  characters: {
    morgan: character("morgan", { name: "Morgan", ownerIds: ["p1"] }),
    thistle: character("thistle", { name: "Thistle", ownerIds: ["p2"] }),
    thorn: character("thorn", { name: "Thorn", ownerIds: ["p2"] }),
  },
  tokens: {
    tm: token("tm", { name: "Morgan", kind: "pc", actor: { ref: "morgan" }, ownerIds: ["p1"] }),
    sk1: token("sk1", { name: "Skeleton 1" }),
    sk2: token("sk2", { name: "Skeleton 2" }),
    shadow: token("shadow", { name: "Shadow" }),
    dragon: token("dragon", { name: "Young Red Dragon" }),
    g1: token("g1", { name: "Goblin 1" }),
    g2: token("g2", { name: "Goblin 2" }),
    g3: token("g3", { name: "Goblin 3" }),
  },
});

const DM: LogNames = { ...state, viewer: { memberId: "dm1", role: "dm" } };
const MORGAN: LogNames = { ...state, viewer: { memberId: "p1", role: "player" } };
/** Morgan's device once a token left their view: the projection no longer holds it. */
function without(names: LogNames, ...ids: string[]): LogNames {
  return { ...names, tokens: Object.fromEntries(Object.entries(names.tokens).filter(([id]) => !ids.includes(id))) };
}

const BY_DM: HpSource = { by: "dm1", dm: true };
const damage = (amount: number | undefined, left: [number, number] | null, source: HpSource, extra: Partial<Hp> = {}): Hp => ({
  type: "hp",
  change: "damage",
  characterId: "morgan",
  ...(amount !== undefined ? { amount } : {}),
  ...(left ? { left: { cur: left[0], max: left[1], temp: 0 } } : {}),
  source,
  ...extra,
});

describe("an HP line names where it came from (A3)", () => {
  test("creatures from a roll, one or two", () => {
    const one = damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }] });
    assert.equal(describeEvent(one, MORGAN), "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left.");
    assert.equal(describeEvent(one, DM, true), "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left.");
    const two = damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk1" }, { tokenId: "sk2" }] });
    assert.equal(describeEvent(two, MORGAN), "Morgan takes 9 damage from a roll for Skeleton 1 and Skeleton 2, 15/24 left.");
  });

  test("the DM reads a count past two, a player never does", () => {
    const five = damage(30, [0, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }], more: 3 }, { label: "Dying" });
    assert.equal(describeEvent(five, DM, true), "Morgan takes 30 damage from a roll for Goblin 1, Goblin 2 and 3 more, 0/24 left (Dying).");
    assert.equal(describeEvent(five, MORGAN), "Morgan takes 30 damage from a roll for Goblin 1 and Goblin 2, 0/24 left (Dying).");
    // The stored list holds readers' own two past the DM's pair: the DM never reads them as names, they are in the count.
    const stored = damage(30, [0, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }, { tokenId: "g3" }], more: 3 });
    assert.equal(describeEvent(stored, DM, true), "Morgan takes 30 damage from a roll for Goblin 1, Goblin 2 and 3 more, 0/24 left.");
    // Without a viewer the role argument decides.
    assert.equal(describeEvent(five, state, true), "Morgan takes 30 damage from a roll for Goblin 1, Goblin 2 and 3 more, 0/24 left (Dying).");
    assert.equal(describeEvent(five, state, false), "Morgan takes 30 damage from a roll for Goblin 1 and Goblin 2, 0/24 left (Dying).");
  });

  test("a group save's acting creature", () => {
    const breath = damage(14, [10, 24], { ...BY_DM, creatures: [{ tokenId: "dragon" }] });
    assert.equal(describeEvent(breath, MORGAN), "Morgan takes 14 damage from Young Red Dragon, 10/24 left.");
    // A caster caught in their own area reads who applied it, by token or by character.
    const own = damage(7, [17, 24], { ...BY_DM, creatures: [{ tokenId: "tm" }] });
    assert.equal(describeEvent(own, MORGAN), "The DM applied 7 damage to Morgan, 17/24 left.");
    assert.equal(describeEvent({ ...own, characterId: undefined, tokenId: "tm" } as Hp, MORGAN), "The DM applied 7 damage to Morgan, 17/24 left.");
    assert.equal(describeEvent(damage(7, [17, 24], { ...BY_DM, creatures: [{ characterId: "morgan" }] }), MORGAN), "The DM applied 7 damage to Morgan, 17/24 left.");
  });

  test("a roller whose open roll named no creature", () => {
    const skeleton = { tokenId: "sk2", characterId: undefined };
    assert.equal(describeEvent(damage(9, [4, 13], { ...BY_DM, rolled: true, roller: "p1" }, skeleton), DM, true), "Skeleton 2 takes 9 damage from Morgan's roll, 4/13 left.");
    assert.equal(describeEvent(damage(undefined, null, { ...BY_DM, rolled: true, roller: "p1" }, { ...skeleton, label: "Bloodied" }), MORGAN), "Skeleton 2 takes damage from Morgan's roll (Bloodied).");
    const heal: Hp = { type: "hp", change: "heal", characterId: "morgan", amount: 9, left: { cur: 24, max: 24, temp: 0 }, source: { by: "p1", rolled: true, roller: "p2" } };
    assert.equal(describeEvent(heal, MORGAN), "Morgan regains 9 HP from Bree's roll, 24/24 now.");
    // A roller is read only when no creature is left in the reader's view.
    const both = damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }], roller: "p2" });
    assert.equal(describeEvent(both, MORGAN), "Morgan takes 9 damage from a roll for Skeleton 2, 15/24 left.");
    assert.equal(describeEvent(both, without(MORGAN, "sk2")), "Morgan takes 9 damage from Bree's roll, 15/24 left.");
  });

  test("anything else says who applied it", () => {
    assert.equal(describeEvent(damage(9, [15, 24], BY_DM), MORGAN), "The DM applied 9 damage to Morgan, 15/24 left.");
    const thorn: Hp = { type: "hp", change: "damage", characterId: "thorn", amount: 3, left: { cur: 21, max: 24, temp: 0 }, source: { by: "p2" } };
    assert.equal(describeEvent(thorn, MORGAN), "Bree applied 3 damage to Thorn, 21/24 left.");
    const heal: Hp = { type: "hp", change: "heal", characterId: "morgan", amount: 9, left: { cur: 24, max: 24, temp: 0 }, source: BY_DM };
    assert.equal(describeEvent(heal, MORGAN), "The DM healed Morgan for 9 HP, 24/24 now.");
    // `rolled` with nothing left in view reads as a change typed by hand would (S4).
    assert.equal(describeEvent(damage(9, [15, 24], { ...BY_DM, rolled: true }), MORGAN), "The DM applied 9 damage to Morgan, 15/24 left.");
    // A member no longer on the roster.
    assert.equal(describeEvent(damage(9, [15, 24], { by: "gone" }), MORGAN), "Someone applied 9 damage to Morgan, 15/24 left.");
  });

  test("healing from a roll for a creature", () => {
    const heal: Hp = { type: "hp", change: "heal", characterId: "morgan", amount: 9, left: { cur: 24, max: 24, temp: 0 }, source: { by: "p1", rolled: true, creatures: [{ characterId: "thistle" }] } };
    // Thistle is Bree's: Morgan names her while one of her tokens is in view.
    const thistle = token("th", { name: "Thistle", kind: "pc", actor: { ref: "thistle" }, ownerIds: ["p2"] });
    assert.equal(describeEvent(heal, { ...MORGAN, tokens: { ...MORGAN.tokens, th: thistle } }), "Morgan regains 9 HP from a roll for Thistle, 24/24 now.");
    assert.equal(describeEvent(heal, DM, true), "Morgan regains 9 HP from a roll for Thistle, 24/24 now.");
  });

  test("a Critical Hit", () => {
    assert.equal(describeEvent(damage(18, [6, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }] }, { crit: true }), MORGAN), "Morgan takes 18 damage from a Critical Hit roll for Skeleton 2, 6/24 left.");
    assert.equal(describeEvent(damage(18, [6, 24], { ...BY_DM, rolled: true, roller: "p2" }, { crit: true }), MORGAN), "Morgan takes 18 damage from Bree's Critical Hit roll, 6/24 left.");
    assert.equal(describeEvent(damage(18, [6, 24], BY_DM, { crit: true }), MORGAN), "The DM applied 18 damage to Morgan from a Critical Hit, 6/24 left.");
  });

  test("without numbers", () => {
    const goblin = { characterId: undefined, tokenId: "g2" };
    assert.equal(describeEvent(damage(undefined, null, BY_DM, { ...goblin, label: "Bloodied" }), MORGAN), "The DM applied damage to Goblin 2 (Bloodied).");
    assert.equal(describeEvent({ type: "hp", change: "heal", tokenId: "g2", label: "Healthy", source: BY_DM }, MORGAN), "The DM healed Goblin 2 (Healthy).");
    assert.equal(describeEvent({ type: "hp", change: "temp", tokenId: "g2", source: BY_DM }, MORGAN), "The DM gave Goblin 2 Temporary HP.");
  });

  test("Temporary HP and Set name only who applied them", () => {
    const rolled: HpSource = { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }], roller: "p2" };
    assert.equal(describeEvent({ type: "hp", change: "temp", characterId: "morgan", amount: 5, left: { cur: 24, max: 24, temp: 5 }, source: rolled }, MORGAN), "The DM gave Morgan 5 Temporary HP.");
    assert.equal(describeEvent({ type: "hp", change: "set", characterId: "morgan", left: { cur: 15, max: 24, temp: 0 }, source: rolled }, MORGAN), "The DM set Morgan's HP to 15/24.");
    assert.equal(describeEvent({ type: "hp", change: "set", tokenId: "g2", label: "Bloodied", source: rolled }, MORGAN), "The DM changed Goblin 2's HP (Bloodied).");
    assert.equal(describeEvent({ type: "hp", change: "set", tokenId: "g2", amount: 4, label: "Bloodied", source: { by: "p2" } }, MORGAN), "Bree set Goblin 2's HP to 4 (Bloodied).");
  });

  test("with numbers only Dying or Dead is added", () => {
    assert.equal(describeEvent(damage(12, [0, 24], BY_DM, { label: "Dying" }), MORGAN), "The DM applied 12 damage to Morgan, 0/24 left (Dying).");
    assert.equal(describeEvent(damage(4, [20, 24], BY_DM, { label: "Healthy" }), MORGAN), "The DM applied 4 damage to Morgan, 20/24 left.");
  });

  test("a roll for the line's own creature reads as any other", () => {
    assert.equal(describeEvent(damage(9, [15, 24], { by: "p1", rolled: true, creatures: [{ characterId: "morgan" }] }), MORGAN), "Morgan takes 9 damage from a roll for Morgan, 15/24 left.");
  });

  test("two tokens of one character are one creature", () => {
    const rook = (id: string) => token(id, { name: "Thorn", kind: "pc", actor: { ref: "thorn" }, ownerIds: ["p2"] });
    const names: LogNames = { ...DM, tokens: { ...DM.tokens, r1: rook("r1"), r2: rook("r2") } };
    assert.equal(describeEvent(damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "r1" }, { tokenId: "r2" }] }), names, true), "Morgan takes 9 damage from a roll for Thorn, 15/24 left.");
  });

  test("a creature or a roller the view cannot name reads in lower case inside the sentence, and with its capital at the start", () => {
    const table = room({
      members: { dm1: member("dm1", "dm"), p2: { ...member("p2"), name: "Bree" } },
      scenes: { s1: scene("s1"), s2: scene("s2", { order: 1 }) },
      tokens: { sk2: token("sk2", { name: "Skeleton 2" }), g1: token("g1", { name: "Goblin 1", sceneId: "s2" }) },
    });
    const viewer: Viewer = { memberId: "dm1", role: "dm" };
    const names: LogNames = { ...(projectState(table, viewer, { sceneId: "s1" }) as unknown as LogNames), viewer };
    assert.equal(names.tokens.g1, undefined, "the DM's view of this scene holds the goblin on the other");
    const left = { cur: 15, max: 20, temp: 0 };
    for (const [why, tokenId] of [["deleted", "gone"], ["on another scene", "g1"]] as const) {
      const line = (change: Hp["change"], extra: Partial<Hp>): string => describeEvent({ type: "hp", tokenId, change, source: BY_DM, ...extra } as Hp, names, true);
      assert.equal(line("damage", { amount: 5, left }), "The DM applied 5 damage to a creature, 15/20 left.", why);
      assert.equal(line("damage", { amount: 5, left, crit: true }), "The DM applied 5 damage to a creature from a Critical Hit, 15/20 left.", why);
      assert.equal(line("heal", { amount: 1, left }), "The DM healed a creature for 1 HP, 15/20 now.", why);
      assert.equal(line("temp", { amount: 3, left }), "The DM gave a creature 3 Temporary HP.", why);
      assert.equal(line("set", { left }), "The DM set a creature's HP to 15/20.", why);
      assert.equal(line("set", { amount: 4 }), "The DM set a creature's HP to 4.", why);
      assert.equal(line("set", { label: "Bloodied" }), "The DM changed a creature's HP (Bloodied).", why);
      const rolled: HpSource = { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }] };
      assert.equal(line("damage", { amount: 5, left, source: rolled }), "A creature takes 5 damage from a roll for Skeleton 2, 15/20 left.", why);
    }
    const roller = damage(4, [9, 13], { ...BY_DM, rolled: true, roller: "p1" }, { characterId: undefined, tokenId: "sk2" });
    assert.equal(describeEvent(roller, names, true), "Skeleton 2 takes 4 damage from someone's roll, 9/13 left.", "a roller who left");
    assert.equal(describeEvent({ ...roller, crit: true }, names, true), "Skeleton 2 takes 4 damage from someone's Critical Hit roll, 9/13 left.");
  });

  test("hidden from players keeps its mark", () => {
    assert.equal(describeEvent(damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "shadow" }] }, { hidden: true } as Partial<Hp>), DM, true), "Morgan takes 9 damage from a roll for Shadow, 15/24 left (hidden from players).");
  });
});

describe("a player's device names only what is in their view now (S3, D-261222-262)", () => {
  const sk2 = damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "sk2" }] });

  test("a token named on a page loaded earlier is dropped once the view no longer holds it", () => {
    assert.equal(describeEvent(sk2, without(MORGAN, "sk2")), "The DM applied 9 damage to Morgan, 15/24 left.");
    // Never through the names kept for their own creatures.
    const known = new Map([["sk2", "Skeleton 2"]]);
    assert.equal(describeEvent(sk2, { ...without(MORGAN, "sk2"), known }), "The DM applied 9 damage to Morgan, 15/24 left.");
    // The DM resolves what the view resolves, "A creature" not counting as a name.
    assert.equal(describeEvent(sk2, without(DM, "sk2"), true), "The DM applied 9 damage to Morgan, 15/24 left.");
  });

  test("one of two names left: no other takes its place", () => {
    const two = damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [{ tokenId: "g1" }, { tokenId: "g2" }] });
    assert.equal(describeEvent(two, without(MORGAN, "g1")), "Morgan takes 9 damage from a roll for Goblin 2, 15/24 left.");
  });

  test("a character recorded without a token: its owners, or a reader who sees one of its tokens", () => {
    const thorn = damage(9, [15, 24], { by: "p2", rolled: true, creatures: [{ characterId: "thorn" }] });
    // Bree owns Thorn and has no token of it in view.
    const bree: LogNames = { ...state, viewer: { memberId: "p2", role: "player" } };
    assert.equal(describeEvent(thorn, bree), "Morgan takes 9 damage from a roll for Thorn, 15/24 left.");
    // Morgan neither owns Thorn nor sees a token of it.
    assert.equal(describeEvent(thorn, MORGAN), "Bree applied 9 damage to Morgan, 15/24 left.");
    const seen: LogNames = { ...MORGAN, tokens: { ...MORGAN.tokens, r1: token("r1", { name: "Thorn", kind: "pc", actor: { ref: "thorn" }, ownerIds: ["p2"] }) } };
    assert.equal(describeEvent(thorn, seen), "Morgan takes 9 damage from a roll for Thorn, 15/24 left.");
    // Ownership lost.
    const lost: LogNames = { ...bree, characters: { ...bree.characters, thorn: { ...bree.characters.thorn!, ownerIds: [] } } };
    assert.equal(describeEvent(thorn, lost), "Bree applied 9 damage to Morgan, 15/24 left.");
  });

  test("another player's character, which a player's copy holds with no owners, is named through its token in view and dropped without one", () => {
    const table = room({
      members: state.members,
      characters: state.characters,
      tokens: { tm: state.tokens.tm!, r1: token("r1", { name: "Thorn", kind: "pc", actor: { ref: "thorn" }, ownerIds: ["p2"] }) },
    });
    const morgan: Viewer = { memberId: "p1", role: "player" };
    const view = projectState(table, morgan, { sceneId: "s1" });
    assert.equal((view.characters.thorn as { ownerIds?: string[] } | undefined)?.ownerIds, undefined, "Morgan's copy says who owns Thorn");
    const names: LogNames = { ...(view as unknown as LogNames), viewer: morgan };
    const line = damage(9, [15, 24], { by: "p2", rolled: true, creatures: [{ characterId: "thorn" }] });
    assert.equal(describeEvent(line, names), "Morgan takes 9 damage from a roll for Thorn, 15/24 left.");
    assert.equal(describeEvent(line, without(names, "r1")), "Bree applied 9 damage to Morgan, 15/24 left.");
  });

  describe("a character reads by the name its token shows a player who does not own it (D-261222-751)", () => {
    const morgan: Viewer = { memberId: "p1", role: "player" };
    const bree: Viewer = { memberId: "p2", role: "player" };
    const strahd = (id: string, overrides: Parameters<typeof token>[1] = {}) => token(id, { name: "Count Strahd", nameHidden: true, publicName: "Hooded Stranger", actor: { ref: "strahd" }, ...overrides });
    const table = (tokens: ReturnType<typeof token>[], ownerIds: string[] = ["p2"]) =>
      room({
        members: state.members,
        characters: { ...state.characters, strahd: character("strahd", { name: "Count Strahd", ownerIds }) },
        tokens: Object.fromEntries([state.tokens.tm!, ...tokens].map((t) => [t.id, t])),
      });
    /** The line as the reader's own copy of the table words it, applied from a roll or by a group save. */
    const read = (tokens: ReturnType<typeof token>[], viewer: Viewer, ref: SourceRef, rolled = true): string => {
      const names: LogNames = { ...(projectState(table(tokens), viewer, { sceneId: "s1" }) as unknown as LogNames), viewer };
      const text = describeEvent(damage(9, [15, 24], { ...BY_DM, ...(rolled ? { rolled: true } : {}), creatures: [ref] }), names, viewer.role === "dm");
      return text.replace(/^Morgan takes 9 damage from /, "").replace(/, 15\/24 left\.$/, "");
    };
    const CHARACTER = { characterId: "strahd" };

    test("a disguise holds, cited by token or by character, from a roll or as a group save's origin", () => {
      for (const ref of [{ tokenId: "a" }, CHARACTER]) {
        assert.equal(read([strahd("a")], morgan, ref), "a roll for Hooded Stranger");
        assert.equal(read([strahd("a")], morgan, ref, false), "Hooded Stranger");
      }
      assert.equal(read([strahd("a", { publicName: undefined })], morgan, CHARACTER), "a roll for Unknown creature");
    });

    test("the DM and an owner read the character's name", () => {
      assert.equal(read([strahd("a")], { memberId: "dm1", role: "dm" }, CHARACTER), "a roll for Count Strahd");
      assert.equal(read([strahd("a")], bree, CHARACTER), "a roll for Count Strahd");
      assert.equal(read([], bree, CHARACTER, false), "Count Strahd");
    });

    test("several tokens: the first in view by id names it, whatever order the device came to hold them in", () => {
      const guard = strahd("b", { publicName: "Castle Guard" });
      assert.equal(read([strahd("a"), guard], morgan, CHARACTER), "a roll for Hooded Stranger");
      const names: LogNames = { ...(projectState(table([strahd("a"), guard]), morgan, { sceneId: "s1" }) as unknown as LogNames), viewer: morgan };
      const later: LogNames = { ...names, tokens: { b: names.tokens.b!, tm: names.tokens.tm!, a: names.tokens.a! } };
      assert.equal(describeEvent(damage(9, [15, 24], { ...BY_DM, creatures: [CHARACTER] }), later), "Morgan takes 9 damage from Hooded Stranger, 15/24 left.");
      assert.equal(read([strahd("a", { visibility: "dm", ownerIds: [] }), guard], morgan, CHARACTER), "a roll for Castle Guard");
      assert.equal(read([strahd("a"), guard], morgan, { tokenId: "b" }), "a roll for Castle Guard", "a cited token reads as itself");
      assert.equal(read([strahd("a", { visibility: "dm", ownerIds: [] })], morgan, CHARACTER), "The DM applied 9 damage to Morgan", "none in view");
    });

    test("a source and a target read alike: by an open token's name and number where no player plays it, and by its own name where one does", () => {
      const vampire = strahd("a", { name: "Vampire", nameHidden: false, publicName: undefined, number: 2 });
      const cases = [
        ["an open token, no player's", [vampire], [], "Vampire 2"],
        ["an open token, Bree's character", [vampire], ["p2"], "Count Strahd"],
        ["a hidden name, no player's", [strahd("a", { number: 2 })], [], "Hooded Stranger 2"],
        ["a hidden name, Bree's character", [strahd("a", { number: 2 })], ["p2"], "Hooded Stranger 2"],
      ] as const;
      for (const [what, tokens, owners, name] of cases) {
        const seen = projectState(numbered(table([...tokens], [...owners])), morgan, { sceneId: "s1" });
        const names: LogNames = { ...(seen as unknown as LogNames), viewer: morgan };
        assert.equal(describeEvent(damage(9, [15, 24], { ...BY_DM, rolled: true, creatures: [CHARACTER] }), names), `Morgan takes 9 damage from a roll for ${name}, 15/24 left.`, what);
        assert.equal(describeEvent(damage(9, [15, 24], BY_DM, { characterId: "strahd" }), names), `The DM applied 9 damage to ${name}, 15/24 left.`, what);
      }
    });
  });

  test("a blackout empties the view, and the name goes with it", () => {
    assert.equal(describeEvent(sk2, { ...MORGAN, tokens: {} }), "The DM applied 9 damage to Morgan, 15/24 left.");
  });

  test("a group save's acting creature out of view", () => {
    const breath = damage(14, [10, 24], { ...BY_DM, creatures: [{ tokenId: "dragon" }] });
    assert.equal(describeEvent(breath, without(MORGAN, "dragon")), "The DM applied 14 damage to Morgan, 10/24 left.");
  });
});

describe("lines without a source read as before (A6, U3)", () => {
  test("take-backs, rule-made lines and lines before change format 72", () => {
    const back: Hp = { type: "hp", change: "damage", characterId: "morgan", amount: 9, back: true, of: "3:0", left: { cur: 24, max: 24, temp: 0 } };
    assert.equal(describeEvent(back, MORGAN), "The DM took back 9 damage to Morgan, 24/24 now.");
    // A take-back keeps its words even if a source were on it.
    assert.equal(describeEvent({ ...back, source: BY_DM }, MORGAN), "The DM took back 9 damage to Morgan, 24/24 now.");
    assert.equal(describeEvent({ type: "hp", change: "damage", characterId: "morgan", amount: 9, left: { cur: 15, max: 24, temp: 0 } }, MORGAN), "Morgan takes 9 damage, 15/24 left.");
    assert.equal(describeEvent({ type: "hp", change: "heal", characterId: "morgan", amount: 3, left: { cur: 18, max: 24, temp: 0 } }, MORGAN), "Morgan regains 3 HP, 18/24 now.");
    assert.equal(describeEvent({ type: "hp", change: "damage", characterId: "morgan", amount: 18, crit: true, left: { cur: 6, max: 24, temp: 0 } }, MORGAN), "Morgan takes 18 damage from a Critical Hit, 6/24 left.");
  });
});
