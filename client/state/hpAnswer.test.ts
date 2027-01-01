import assert from "node:assert/strict";
import { test } from "node:test";
import { projectState } from "#shared/project.ts";
import type { ActorTarget, Change, Op, OpOf } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, character, DM, env, P1, room, token } from "#shared/testutil.ts";
import { hpLeftAsItWas } from "./hpAnswer.ts";
import { createRoomStore } from "./store.ts";
import type { TakenHow } from "./types.ts";

/** What a player's page makes of the frame that answers its HP changes, whose answers say nothing of what changed (D-270101-040). */

const hp = (kind: "heal" | "damage", amount: number, tokenId = "ogre"): OpOf<"actor.hp"> => ({ t: "actor.hp", target: { tokenId }, change: { kind, amount } });
const shows = (hpVisibility: "exact" | "bar"): Op => ({ t: "token.update", tokenId: "ogre", patch: { hpVisibility } }) as Op;

/** P1's copies before and after a batch, and the HP lines it brought them. */
function frame(hpVisibility: "exact" | "bar", cur: number, ops: readonly (readonly [typeof DM | typeof P1, Op])[]) {
  let state = room({
    tokens: { ogre: token("ogre", { hpVisibility, actor: { inline: actor({ hp: { cur, max: 20, temp: 0 } }) } }), thorn: token("thorn", { actor: { ref: "thorn" }, ownerIds: ["p1"] }) },
    characters: { thorn: character("thorn", { ownerIds: ["p1"], actor: actor({ hp: { cur, max: 20, temp: 0 } }) }) },
  });
  state.meta.settings = { ...state.meta.settings, playersApplyDamage: true };
  const copy = () => projectState(state, P1, { sceneId: "s1" });
  const before = copy();
  ops.forEach(([who, op], i) => {
    const done = applyOp(state, op, who, env(i + 1));
    assert.ok(done.ok);
    state = done.state;
  });
  const after = copy();
  const changes: Change[] = [...after.log.map((line) => ({ key: `log:${line.id}`, value: line })), ...(["ogre", "thorn"] as const).flatMap((id) => (JSON.stringify(before.tokens[id]) === JSON.stringify(after.tokens[id]) ? [] : [{ key: `token:${id}`, value: after.tokens[id] }]))];
  return { before, after, changes };
}
const reads = ({ before, after, changes }: ReturnType<typeof frame>, op = hp("heal", 1), own: readonly ActorTarget[] = [op.target]) => hpLeftAsItWas(op.target, before, after, changes, own);

test("a change that left the creature as it was, where the page reads its exact HP before and after", () => {
  assert.equal(reads(frame("exact", 20, [[P1, hp("heal", 1)]])), true);
  assert.equal(reads(frame("exact", 19, [[P1, hp("heal", 1)]])), false);
  assert.equal(reads(frame("exact", 20, [[P1, hp("heal", 1, "thorn")]]), hp("heal", 1, "thorn")), true, "a character's");
  assert.equal(reads(frame("exact", 20, [[P1, hp("heal", 1)], [P1, hp("heal", 1, "thorn")]]), hp("heal", 1), [{ tokenId: "ogre" }, { tokenId: "thorn" }]), true, "another of the page's own, on another creature");
});

test("nothing of HP it reads as a bar, at either end, nor beside somebody else's HP change", () => {
  assert.equal(reads(frame("bar", 20, [[P1, hp("heal", 1)]])), false);
  assert.equal(reads(frame("exact", 20, [[P1, hp("heal", 1)], [DM, shows("bar")]])), false);
  assert.equal(reads(frame("bar", 20, [[P1, hp("heal", 1)], [DM, shows("exact")]])), false);
  assert.equal(reads(frame("exact", 20, [[DM, hp("damage", 5)], [P1, hp("heal", 5)]])), false, "a DM's damage that the healing made up for (A-HP-R2-01)");
});

test("nor where two of its own were on that creature, by whichever of its names, as both went out after a reconnect (A123-14)", () => {
  const both = frame("exact", 20, [[P1, hp("damage", 5)], [P1, hp("heal", 5)]]);
  assert.equal(reads(both, hp("heal", 5), [{ tokenId: "ogre" }, { tokenId: "ogre" }]), false);
  assert.equal(reads(frame("exact", 20, [[P1, hp("damage", 5, "thorn")], [P1, hp("heal", 5, "thorn")]]), hp("heal", 5, "thorn"), [{ characterId: "thorn" }, { tokenId: "thorn" }]), false);
});

test("the store tells the press, and a DM's goes by the room's answer", () => {
  for (const [who, cur, details, want] of [[P1, 20, undefined, { idle: true }], [P1, 19, undefined, undefined], [DM, 19, false, { idle: true }], [DM, 20, true, undefined]] as const) {
    const { before, changes } = frame("exact", cur, [[P1, hp("heal", 1)]]);
    const store = createRoomStore({ roomId: "room", you: who });
    store.applySnapshot({ t: "snapshot", seq: 1, watermark: 0, state: before, you: { ...who, sceneId: "s1" } });
    let heard: TakenHow | undefined | null = null;
    const n = store.dispatch(hp("heal", 1), { onAnswer: (_answer, _refusal, _unknown, taken) => void (heard = taken) })!;
    store.applyEv({ t: "ev", seq: 2, changes, acks: [n], ...(details === undefined ? {} : { ackDetails: [{ n, scope: "play", changed: details }] }) });
    assert.deepEqual(heard, want, `${who.memberId} ${cur}`);
    store.dispose();
  }
});
