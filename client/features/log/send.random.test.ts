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
 * Whispers and messages in a room whose people come, go, change roles and
 * names between a pick and Send, and that this page hears of late. The model
 * knows two things only: whom each draft was for as its first word was typed
 * or somebody was picked, whichever came last, and every word typed, with
 * whom that one was for. So words that reach anyone they were not written
 * for show themselves, also those cleared and brought back as Undo does, and
 * so does a word that is nowhere any more.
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

/** Whether `to` holds anyone who is not among those the words were for. */
const wider = (to: string[] | null, meant: string[] | null) => to !== null && to.some((id) => !meant?.includes(id));

test("any order of picks, refusals, lost answers, leaving, coming back, new roles and names: words reach only those they were written for, or fewer, until someone is picked again, and none vanish", () => {
  const seen = { refused: 0, lost: 0, blocked: 0, blockedAgain: 0, fewer: 0, again: 0, picked: 0, waited: 0, older: 0, undone: 0 };
  for (let seed = 1; seed <= 600; seed++) {
    const r = rng(seed);
    let state: RoomState = room({
      members: { [ME]: { ...member(ME), name: "Pat" }, ...Object.fromEntries(IDS.slice(0, 5).map((id, i) => [id, { ...member(id, i < 2 ? "dm" : "player"), name: NAMES[id] }])) },
    });
    let seq = 0;
    /** The members as this page last heard of them. */
    let known = state.members;
    const slot = new RoomScope().get(chatComposerSlot);
    const onTheWay: { op: Parameters<SendHost["dispatch"]>[0]; answer: NonNullable<DispatchOptions["onAnswer"]>; to: string; meant: string[] | null }[] = [];
    const host: SendHost = {
      slot,
      now: () => ({ me: ME, members: known, log: state.log, seq }),
      dispatch: (op, opts) => onTheWay.push({ op, answer: opts.onAnswer!, to: "", meant: null }),
      notify() {},
      openChat() {},
    };
    const composer = () => slot.getState().composer;
    const change = (f: (s: ComposerState) => ComposerState) => compose(slot, ME, f);
    /** The pick each draft stands at, whom its words are for once it has had any, and what was last cleared from its field. */
    const drafts = new Map<string, { to: string; meant: string[] | null | undefined; picks: number; cleared: string }>([["message", { to: "all", meant: undefined, picks: 0, cleared: "" }]]);
    /** Whom each word was for: those its draft was for as it was typed, or whoever was picked for it since. */
    const allowed = new Map<string, string[] | null>();
    const words = new Set<string>();
    let word = 0;

    for (let step = 0; step < 50; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer());
      const key = layerKey(top);
      const draft = drafts.get(key);
      const blank = top.text.trim() === "";
      // Whispers to the DM, as the DMs change, come up more than anything.
      const come = draft?.to === "dm" ? (blank ? (["type", "type", "type", "undo", "undo", "role", "role"] as const) : (["send", "send", "send", "role", "role", "role", "role", "to", "clear", "clear"] as const)) : top.kind === "returned" ? (["send", "send", "send", "send", "role", "hear"] as const) : waiting(composer()).length > 0 ? (["put back", "put back", "role", "leave", "hear"] as const) : [];
      switch (pick(r, [...come, "type", "type", "clear", "undo", "to", "reply", "send", "send", "answer", "answer", "answer", "put back", "end", "leave", "leave", "join", "join", "role", "rename", "hear", "hear"] as const)) {
        case "type": {
          const next = `w${seed}.${++word}`;
          words.add(next);
          if (draft && draft.meant === undefined) draft.meant = people(draft.to, known);
          allowed.set(next, draft ? draft.meant! : [(top as { memberId: string }).memberId]);
          change((s) => typed(s, key, `${top.text} ${next}`, known));
          break;
        }
        case "clear":
          if (!draft || blank) break;
          draft.cleared = top.text;
          for (const w of top.text.split(" ")) words.delete(w);
          change((s) => typed(s, key, "", known));
          break;
        case "undo":
          if (!draft?.cleared || !blank) break;
          for (const w of draft.cleared.split(" ")) words.add(w);
          change((s) => typed(s, key, draft.cleared, known));
          draft.cleared = "";
          seen.undone++;
          break;
        case "to": {
          if (!draft) break;
          draft.to = chance(r, 0.6) && people("dm", known)!.length > 0 ? "dm" : targetKey(pick(r, choices(top, known, ME)).target);
          if (draft.meant !== undefined) draft.meant = people(draft.to, known);
          for (const w of `${top.text} ${draft.cleared}`.split(" ")) allowed.set(w, people(draft.to, known));
          draft.picks++;
          change((s) => addressed(s, key, draft.to, known));
          seen.picked++;
          break;
        }
        case "reply": {
          const id = pick(r, IDS);
          if (known[id]) change((s) => replying(s, id, personName(known, id)));
          break;
        }
        case "send": {
          const to = draft ? people(draft.to, known) : [(top as { memberId: string }).memberId];
          const meant = draft ? (draft.meant ?? null) : to;
          const someone = to === null || (to.length > 0 && to.every((id) => known[id]));
          const held = wider(to, meant);
          const went = sendChat(host, ME);
          assert.equal(went, !blank && someone && !held, `${at}: Send is on where there are words, and for those they were written for or fewer`);
          if (!blank && someone && held) seen[draft!.picks > 0 ? "blockedAgain" : "blocked"]++;
          if (!went) break;
          if (top.kind === "returned") seen.again++;
          if (to && meant && to.length < meant.length) seen.fewer++;
          const sent = onTheWay.at(-1)!;
          assert.deepEqual(sent.op.t === "log.whisper" ? [...sent.op.to].sort() : null, to, `${at}: it goes to those people and no one else`);
          for (const w of (sent.op as { text: string }).text.split(" ")) assert.ok(!wider(to, allowed.get(w)!), `${at}: ${w} was for ${allowed.get(w)}`);
          Object.assign(sent, { to: draft?.to ?? targetKey({ kind: "member", memberId: to![0]! }), meant });
          // Sent, a field starts afresh.
          if (draft) Object.assign(draft, { meant: undefined, cleared: "" });
          if (top.kind !== "returned") break;
          drafts.delete(key);
          // Its recipient goes on for the next line, unless older words are there, which keep their own.
          const next = topLayer(composer());
          if (next.kind === "message" && next.text.trim() === "") Object.assign(drafts.get("message")!, { to: draft!.to, meant: undefined, cleared: "" });
          else if (next.kind === "message") seen.older++;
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
          const back = composer().over.find((l) => l.kind === "returned" && l.text === (sent.op as { text: string }).text && !drafts.has(layerKey(l)));
          assert.ok(back, `${at}: they come back`);
          drafts.set(layerKey(back), { to: sent.to, meant: sent.meant, picks: 0, cleared: "" });
          if (waiting(composer()).some((l) => !before.has(l))) seen.waited++;
          else assert.ok(blank && !wider(people(sent.to, known), sent.meant), `${at}: they cover nothing, and what is typed next reaches whom it would have`);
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
          drafts.delete(key);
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
          if (chance(r, 0.5)) known = state.members;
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
      for (const layer of [message, ...over]) if (layer.kind !== "reply") assert.equal(layer.to, drafts.get(layerKey(layer))!.to, `${at}: no pick but the writer's own changes who ${layerKey(layer)} is for`);
      const there = new Set([...state.log.map((e) => e.text), ...onTheWay.map(({ op }) => (op as { text: string }).text), message.text, ...over.map((l) => l.text)].join(" ").split(" "));
      for (const w of words) assert.ok(there.has(w), `${at}: ${w} is in the room, on its way or in Chat`);
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 6), JSON.stringify(seen));
});
