import assert from "node:assert/strict";
import { test } from "node:test";
import { givesMoreThanWords, hpSettingIdle } from "#shared/dmCharacters.ts";
import type { RoomState, Token } from "#shared/model.ts";
import { coveredToken } from "#shared/players.ts";
import type { Op } from "#shared/protocol.ts";
import { chance, character, DM, member, pick, rng, room, scene, token } from "#shared/testutil.ts";
import { UndoTable } from "./undoTesting.ts";

/*
 * Two DMs who mark a character in and out of the party, pick kinds and set
 * "Players see HP as" on its tokens, move them, and undo and redo in any
 * order. The kind a DM picked last stands until that pick is undone, every
 * other token goes by its character, and an undo is refused only where a
 * setting its own step changed was changed since.
 */

const DM2 = { memberId: "dm2", role: "dm" as const };
const RUNS = Number(process.env.RUNS ?? 150);
const STEPS = 60;
const KINDS = ["pc", "npc", "monster", "object"] as const;
const HP = ["hidden", "label", "bar", "exact"] as const;
/** Every value a step can change, by name: the mark, each token's picked kind or "its character's", and each token's HP setting. */
type Values = Record<string, string>;

const tokensOf = (state: RoomState) => Object.values(state.tokens);
const inParty = (state: RoomState): boolean => state.characters.korvath!.party === true;

function valuesOf(state: RoomState): Values {
  const out: Values = { party: String(inParty(state)) };
  for (const t of tokensOf(state)) {
    out[`kind ${t.id}`] = t.kindFollows ? "its character's" : t.kind;
    out[`hp ${t.id}`] = t.hpVisibility;
  }
  return out;
}

function start(r: () => number): UndoTable {
  const own = (id: string, over: Partial<Token>) => token(id, { kind: "npc", kindFollows: true, name: "Korvath", actor: { ref: "korvath" }, hpVisibility: "label", ...over });
  const tokens = [own("open", {}), own("hood", { nameHidden: true, publicName: "Hooded figure" }), own("away", { sceneId: "s2" }), own("hero", { kind: "pc", kindFollows: undefined, hpVisibility: "exact" })];
  return new UndoTable(
    room({
      members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1") },
      scenes: { s1: scene("s1"), s2: scene("s2") },
      characters: { korvath: character("korvath", { name: "Korvath", ownerIds: [] }) },
      tokens: Object.fromEntries(tokens.filter(() => chance(r, 0.9)).map((t) => [t.id, t])),
    }),
  );
}

function nextOp(r: () => number, state: RoomState): Op {
  const t = tokensOf(state).length > 0 && chance(r, 0.7) ? pick(r, tokensOf(state)) : undefined;
  if (!t) return { t: "character.update", characterId: "korvath", patch: { party: !inParty(state) } };
  if (chance(r, 0.2)) return { t: "token.move", tokenId: t.id, x: Math.floor(r() * 20), y: Math.floor(r() * 20) };
  return { t: "token.update", tokenId: t.id, patch: chance(r, 0.5) ? { kind: pick(r, KINDS) } : { hpVisibility: pick(r, HP) } };
}

test(`the kind picked last stands, and an undo is refused only for a setting its step changed (${RUNS} runs)`, () => {
  const met = { undone: 0, redone: 0, refused: 0, besideOthers: 0 };
  for (let seed = 1; seed <= RUNS; seed++) {
    const r = rng(seed);
    const t = start(r);
    /** What each step on a stack changed, by the step's id. */
    const steps = new Map<string, { before: Values; after: Values; picks?: string }>();
    /** The kind each token has by hand, by what the DMs did alone. */
    const picked = new Map(tokensOf(t.state).filter((x) => !x.kindFollows).map((x) => [x.id, x.kind as string]));
    for (let step = 1; step <= STEPS; step++) {
      const where = `seed ${seed}, step ${step}`;
      const who = pick(r, [DM, DM2]);
      const before = t.state;
      const was = valuesOf(before);
      const back = chance(r, 0.45) ? pick(r, ["undo", "undo", "redo"] as const) : null;
      if (back === null) {
        const op = nextOp(r, before);
        assert.equal(t.play(who, op), "ok", `${where}: ${op.t}`);
        const head = t.stacks.peek(who.memberId, "undo", "setup");
        const kind = op.t === "token.update" ? op.patch.kind : undefined;
        if (op.t !== "token.move" && head && !steps.has(head.id!)) steps.set(head.id!, { before: was, after: valuesOf(t.state), ...(kind !== undefined ? { picks: (op as { tokenId: string }).tokenId } : {}) });
        if (kind !== undefined) picked.set((op as { tokenId: string }).tokenId, kind);
      } else {
        const head = t.stacks.peek(who.memberId, back, "setup");
        if (!head) continue;
        const { before: from, after, picks } = steps.get(head.id!)!;
        const changed = Object.keys(from).filter((key) => from[key] !== after[key]);
        const stands = changed.every((key) => was[key] === after[key]);
        const answer = t.restore(who, back, "setup");
        assert.equal(answer === "ok", stands, `${where}: the ${back} of ${JSON.stringify(changed)} answers ${answer}`);
        if (!stands) {
          met.refused++;
          assert.equal(t.state, before, where);
          continue;
        }
        met[back === "undo" ? "undone" : "redone"]++;
        if (Object.keys(after).some((key) => was[key] !== after[key])) met.besideOthers++;
        if (picks !== undefined) {
          const kind = from[`kind ${picks}`]!;
          if (kind === "its character's") picked.delete(picks);
          else picked.set(picks, kind);
        }
        const now = valuesOf(t.state);
        for (const key of changed.filter((x) => !x.startsWith("hp "))) assert.equal(now[key], from[key], `${where}: ${key}`);
        for (const x of tokensOf(t.state)) {
          const key = `hp ${x.id}`;
          const given = changed.includes(key) ? from[key]! : was[key]!;
          // A setting that did nothing and counts from here on starts in words (hpStartsInWords, dmPoseRestore).
          const words = givesMoreThanWords({ hpVisibility: given } as Token) && coveredToken(t.state, x) && (hpSettingIdle(before, before.tokens[x.id]!) || changed.includes(key));
          assert.ok(now[key] === given || (words && now[key] === "label"), `${where}: ${key} is ${now[key]}, was ${given}`);
        }
        const other = t.stacks.peek(who.memberId, back === "undo" ? "redo" : "undo", "setup")!;
        steps.set(other.id!, { before: was, after: now, ...(picks !== undefined ? { picks } : {}) });
      }
      for (const x of tokensOf(t.state)) {
        assert.equal(x.kind, picked.get(x.id) ?? (inParty(t.state) ? "pc" : "npc"), `${where}: the kind of ${x.id}`);
        assert.equal(x.kindFollows, picked.has(x.id) ? undefined : true, `${where}: what the kind of ${x.id} goes by`);
      }
    }
  }
  for (const [what, count] of Object.entries(met)) assert.ok(count > RUNS, `${what}: ${count}`);
});
