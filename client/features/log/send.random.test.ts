import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogEntry, Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { applyOp } from "#shared/reducer.ts";
import { AT, chance, member, pick, rng, room } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { DispatchOptions } from "../../state/store.ts";
import { addressed, chatComposerSlot, choices, compose, ended, layerKey, putBack, replying, topLayer, typed, waiting, type ComposerState } from "./composer.ts";
import { personName, targetKey } from "./format.ts";
import { sendChat, type SendHost } from "./send.ts";

/*
 * Words that did not arrive, in a room whose people come, go, change roles
 * and names meanwhile, and that this page hears of late. The model knows two
 * things only: whom each send went out to, and every word typed. So words
 * that reach anyone they were not written for, without a new pick, show
 * themselves, and so does a word that is nowhere any more.
 */

const ME = "pat";
const NAMES = { morgan: "Morgan", jake: "Jake", robin: "Robin", lee: "Lee", thistle: "Lee", kim: "Kim" };
const IDS = Object.keys(NAMES) as (keyof typeof NAMES)[];

/** Whom the picker's key stands for among `members`, worked out here for itself: by id, null for everyone. */
function people(key: string, members: Record<string, Member>): string[] | null {
  if (key === "all") return null;
  if (key !== "dm") return [key.slice(2)];
  return Object.values(members).filter((m) => m.kind === "dm" && m.id !== ME).map((m) => m.id).sort();
}

test("any order of refusals, lost answers, leaving, coming back, new roles and names: words that came back reach only those they were written for until someone is picked, and none vanish", () => {
  const seen = { refused: 0, lost: 0, blocked: 0, again: 0, picked: 0, waited: 0 };
  for (let seed = 1; seed <= 500; seed++) {
    const r = rng(seed);
    let state: RoomState = room({
      members: { [ME]: { ...member(ME), name: "Pat" }, ...Object.fromEntries(IDS.slice(0, 5).map((id, i) => [id, { ...member(id, i < 2 ? "dm" : "player"), name: NAMES[id] }])) },
    });
    let seq = 0;
    /** The members as this page last heard of them. */
    let known = state.members;
    const slot = new RoomScope().get(chatComposerSlot);
    const onTheWay: { op: Parameters<SendHost["dispatch"]>[0]; answer: NonNullable<DispatchOptions["onAnswer"]> }[] = [];
    const host: SendHost = {
      slot,
      now: () => ({ me: ME, members: known, log: state.log, seq }),
      dispatch: (op, opts) => onTheWay.push({ op, answer: opts.onAnswer! }),
      notify() {},
      openChat() {},
    };
    const composer = () => slot.getState().composer;
    const change = (f: (s: ComposerState) => ComposerState) => compose(slot, ME, f);
    /** Whom the words in each layer that came back were sent to, until someone is picked for them. */
    const meant = new Map<string, string[] | null>();
    /** The same, for as long as that layer lasts. */
    const first = new Map<string, string[] | null>();
    const words = new Set<string>();
    let word = 0;

    for (let step = 0; step < 50; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer());
      const key = layerKey(top);
      const come = top.kind === "returned" ? (["send", "send", "send", "send", "role", "hear"] as const) : waiting(composer()).length > 0 ? (["put back", "put back", "role", "leave", "hear"] as const) : [];
      switch (pick(r, [...come, "type", "type", "to", "reply", "send", "send", "answer", "answer", "answer", "put back", "end", "leave", "leave", "join", "join", "role", "rename", "hear", "hear"] as const)) {
        case "type": {
          const next = `w${seed}.${++word}`;
          words.add(next);
          change((s) => typed(s, key, `${top.text} ${next}`));
          break;
        }
        case "to":
          if (top.kind === "reply") break;
          change((s) => addressed(s, key, chance(r, 0.4) && people("dm", known)!.length > 0 ? "dm" : targetKey(pick(r, choices(top, known, ME)).target)));
          if (meant.delete(key)) seen.picked++;
          break;
        case "reply": {
          const id = pick(r, IDS);
          if (known[id]) change((s) => replying(s, id, personName(known, id)));
          break;
        }
        case "send": {
          const to = top.kind === "reply" ? [top.memberId] : people(top.to, known);
          const held = meant.get(key);
          const changed = held !== undefined && JSON.stringify(held) !== JSON.stringify(to);
          // One DM of two is nobody's pick, but for words that went to them before.
          const offered = (id: string) => top.kind === "reply" || top.to === "dm" || known[id]!.kind === "player" || first.get(key)?.includes(id);
          const someone = to === null || (to.length > 0 && to.every((id) => known[id] && offered(id)));
          const went = sendChat(host, ME);
          assert.equal(went, top.text.trim() !== "" && someone && !changed, `${at}: Send is on where there are words, and for those they were written for, or for whoever is picked`);
          if (top.text.trim() !== "" && someone && changed) seen.blocked++;
          if (!went) break;
          if (held !== undefined) seen.again++;
          const { op } = onTheWay.at(-1)!;
          assert.deepEqual(op.t === "log.whisper" ? [...op.to].sort() : null, to, `${at}: it goes to those people and no one else`);
          meant.delete(key);
          break;
        }
        case "answer": {
          const sent = onTheWay.shift();
          if (!sent) break;
          assert.ok(sent.op.t === "log.chat" || sent.op.t === "log.whisper");
          const to = sent.op.t === "log.whisper" ? [...sent.op.to].sort() : null;
          const before = new Set(waiting(composer()));
          const never = chance(r, 0.25);
          const result = never ? null : applyOp(state, sent.op, { memberId: ME, role: "player" }, { seq: ++seq, at: AT });
          if (result?.ok) {
            state = result.state;
            const line = state.log.at(-1)!;
            const readers = Object.values(state.members).filter((m) => projectState(state, { memberId: m.id, role: m.kind === "dm" ? "dm" : "player" } satisfies Viewer, { sceneId: "s1" }).log.some((e: LogEntry) => e.id === line.id));
            for (const { id } of readers) assert.ok(to === null || id === ME || to.includes(id), `${at}: ${id} reads words for ${to}`);
            sent.answer(chance(r, 0.3) ? "unknown" : "taken");
            break;
          }
          if (result) sent.answer("refused", { code: result.code, message: result.message, text: `Not saved. ${result.message}` });
          else sent.answer("unknown", undefined, "expired");
          seen[result ? "refused" : "lost"]++;
          const back = composer().over.find((l) => l.kind === "returned" && l.text === (sent.op as { text: string }).text && !meant.has(layerKey(l)));
          assert.ok(back, `${at}: they come back`);
          meant.set(layerKey(back), to);
          first.set(layerKey(back), to);
          if (waiting(composer()).some((l) => !before.has(l))) seen.waited++;
          else assert.equal(top.text.trim(), "", `${at}: they cover nothing`);
          break;
        }
        case "put back": {
          const layer = waiting(composer())[0];
          if (layer) change((s) => putBack(s, layerKey(layer)));
          break;
        }
        case "end":
          if (top.kind === "message") break;
          for (const w of top.text.split(" ")) words.delete(w);
          meant.delete(key);
          change((s) => ended(s, key));
          break;
        case "leave": {
          // More often somebody a whisper is on its way to.
          const { op } = onTheWay.at(-1) ?? {};
          const { [op?.t === "log.whisper" && chance(r, 0.7) ? pick(r, op.to) : pick(r, IDS)]: _gone, ...members } = state.members;
          state = { ...state, members };
          break;
        }
        case "join": {
          const id = pick(r, IDS);
          if (!state.members[id]) state = { ...state, members: { ...state.members, [id]: { ...member(id, chance(r, 0.5) ? "dm" : "player"), name: NAMES[id] } } };
          break;
        }
        case "role": {
          const was = state.members[pick(r, IDS)];
          if (was) state = { ...state, members: { ...state.members, [was.id]: { ...was, kind: was.kind === "dm" ? "player" : "dm" } } };
          break;
        }
        case "rename": {
          const was = state.members[pick(r, IDS)];
          if (was) state = { ...state, members: { ...state.members, [was.id]: { ...was, name: pick(r, Object.values(NAMES)) } } };
          break;
        }
        case "hear":
          known = state.members;
          break;
      }
      const { message, over } = composer();
      const there = new Set([...state.log.map((e) => e.text), ...onTheWay.map(({ op }) => (op as { text: string }).text), message.text, ...over.map((l) => l.text)].join(" ").split(" "));
      for (const w of words) assert.ok(there.has(w), `${at}: ${w} is in the room, on its way or in Chat`);
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 40), JSON.stringify(seen));
});
