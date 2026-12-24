import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogEntry, Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { applyOp } from "#shared/reducer.ts";
import { AT, chance, member, pick, rng, room } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { DispatchOptions } from "../../state/store.ts";
import { addressed, chatComposerSlot, choices, compose, ended, goesOn, layerKey, putBack, replying, topLayer, typed, waiting, type ComposerState } from "./composer.ts";
import { personName, targetKey } from "./format.ts";
import { sendChat, type SendHost } from "./send.ts";

/*
 * Whispers and messages in a room whose people come, go, change roles and
 * names between a pick and Send, and that this page hears of late. The model
 * knows three things only: whom "To" named at the last pick or Put back in
 * each field, whom each draft is for since, and every word typed, with whom
 * that one was for. So a whisper that reaches anyone the writer did not
 * choose shows itself, whatever came between: a refusal, words sent again,
 * a new role, or older words brought back as Undo does. And so does a word
 * that is nowhere any more. It also knows which field the next key goes to,
 * and whom the writer went to that field for: where the focus goes on to
 * another by itself, nobody else may read what is typed there.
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

const both = (one: string[] | null, other: string[] | null) => (one && other ? [...new Set([...one, ...other])] : null);

/** Whether `to` holds anyone who is not among those the words were for. */
const wider = (to: string[] | null, meant: string[] | null) => meant !== null && (to === null || to.some((id) => !meant.includes(id)));

type Draft = {
  to: string;
  /** Everybody it may reach without a new pick. */
  meant: string[] | null;
  /** Everybody "To" named as somebody was last picked in its field, or as it was put back. */
  chosen: string[] | null;
  picks: number;
  /** What was last cleared or sent from its field. */
  cleared: string;
};

test("any order of picks, refusals, lost answers, leaving, coming back, new roles and names: words reach only those they were written for, or fewer, until someone is picked again, and none vanish", () => {
  const seen = { refused: 0, lost: 0, blocked: 0, blockedAgain: 0, fewer: 0, again: 0, picked: 0, waited: 0, back: 0, older: 0, taken: 0, kept: 0, undone: 0, on: 0, off: 0 };
  for (let seed = 1; seed <= 3000; seed++) {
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
    const drafts = new Map<string, Draft>([["message", { to: "all", meant: null, chosen: null, picks: 0, cleared: "" }]]);
    /** Everybody each word was ever for: those its draft was for as it was typed, and whoever was picked for it since. */
    const allowed = new Map<string, string[] | null>();
    const words = new Set<string>();
    let word = 0;
    /** Whether the next key goes to the field on top, and everybody it was for as the writer last went to a field by themselves. */
    let focus: { aim: string[] | null } | null = null;

    for (let step = 0; step < 50; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer());
      const key = layerKey(top);
      assert.ok(top.kind !== "edit", "none begins here (editSession.random.test.ts)");
      const draft = drafts.get(key);
      const reach = draft ? draft.meant : [(top as { memberId: string }).memberId];
      /** The writer went to a field and saw who it is for. */
      let went = false;
      const blank = top.text.trim() === "";
      // Whispers to the DM, as the DMs change, come up more than anything.
      const come = draft?.to === "dm" ? (blank ? (["type", "type", "type", "undo", "undo", "role", "role"] as const) : (["send", "send", "send", "role", "role", "role", "role", "to", "clear", "clear"] as const)) : top.kind === "returned" ? (["send", "send", "send", "send", "role", "hear"] as const) : waiting(composer()).length > 0 ? (["put back", "put back", "role", "leave", "hear"] as const) : [];
      switch (pick(r, [...come, "type", "type", "clear", "undo", "to", "reply", "send", "send", "answer", "answer", "answer", "put back", "end", "leave", "leave", "join", "join", "role", "rename", "hear", "hear"] as const)) {
        case "type": {
          if (focus) assert.ok(!wider(reach, focus.aim), `${at}: the focus went on by itself from a field for ${focus.aim} to one for ${reach}`);
          else focus = { aim: reach };
          const next = `w${seed}.${++word}`;
          words.add(next);
          allowed.set(next, reach);
          change((s) => typed(s, key, `${top.text} ${next}`));
          break;
        }
        case "clear":
          if (!draft || blank) break;
          draft.cleared = top.text;
          for (const w of top.text.split(" ")) words.delete(w);
          change((s) => typed(s, key, ""));
          break;
        case "undo":
          if (!draft?.cleared || !blank) break;
          for (const w of draft.cleared.split(" ")) words.add(w);
          change((s) => typed(s, key, draft.cleared));
          draft.cleared = "";
          seen.undone++;
          break;
        case "to": {
          if (!draft) break;
          draft.to = chance(r, 0.6) && people("dm", known)!.length > 0 ? "dm" : targetKey(pick(r, choices(top, known, ME)).target);
          draft.meant = draft.chosen = people(draft.to, known);
          for (const w of `${top.text} ${draft.cleared}`.split(" ")) if (w) allowed.set(w, both(allowed.get(w) ?? null, draft.meant));
          draft.picks++;
          // In the picker now, and seen on the way back to the field.
          focus = null;
          change((s) => addressed(s, key, draft.to, known));
          seen.picked++;
          break;
        }
        case "reply": {
          const id = pick(r, IDS);
          if (!known[id]) break;
          change((s) => replying(s, id, personName(known, id)));
          went = true;
          break;
        }
        case "send": {
          const to = draft ? people(draft.to, known) : [(top as { memberId: string }).memberId];
          const meant = reach;
          const someone = to === null || (to.length > 0 && to.every((id) => known[id]));
          const held = wider(to, meant);
          const sentIt = sendChat(host, ME);
          assert.equal(sentIt, !blank && someone && !held, `${at}: Send is on where there are words, and for those they were written for or fewer`);
          if (!blank && someone && held) seen[draft!.picks > 0 ? "blockedAgain" : "blocked"]++;
          if (!sentIt) break;
          if (focus) assert.ok(!wider(to, focus.aim), `${at}: Enter in a field for ${focus.aim} sent to ${to}`);
          if (top.kind === "returned") seen.again++;
          if (to && meant && to.length < meant.length) seen.fewer++;
          const sent = onTheWay.at(-1)!;
          const reached = sent.op.t === "log.whisper" ? [...sent.op.to].sort() : null;
          assert.deepEqual(reached, to, `${at}: it goes to those people and no one else`);
          if (draft) assert.ok(!wider(reached, draft.chosen), `${at}: ${reached} get it, and the last pick or Put back was ${draft.chosen}`);
          for (const w of (sent.op as { text: string }).text.split(" ")) assert.ok(!wider(to, allowed.get(w)!), `${at}: ${w} was for ${allowed.get(w)}`);
          Object.assign(sent, { to: draft?.to ?? targetKey({ kind: "member", memberId: to![0]! }), meant });
          // Undo reaches back over a Send in the same field.
          if (draft) draft.cleared = chance(r, 0.5) ? top.text : draft.cleared;
          if (top.kind !== "returned") break;
          drafts.delete(key);
          // Its recipient goes on for the next line where that is fewer people, unless older words are there, which keep their own.
          const next = topLayer(composer());
          const message = drafts.get("message")!;
          if (next.kind !== "message") break;
          if (next.text.trim() !== "") seen.older++;
          else if (message.to === draft!.to) break;
          else if (wider(meant, message.meant)) seen.kept++;
          else {
            Object.assign(message, { to: draft!.to, meant, chosen: draft!.chosen });
            seen.taken++;
          }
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
          const { text } = sent.op;
          const back = composer().over.find((l) => l.kind === "returned" && l.text === text && !drafts.has(layerKey(l)));
          // The same words sent twice, by an Undo between: the other ones arrived, and nothing tells which.
          if (!back && !result && state.log.some((e) => e.text === text)) break;
          assert.ok(back, `${at}: they come back`);
          const waits = waiting(composer()).some((l) => !before.has(l));
          const field = draft ?? { to: targetKey({ kind: "member", memberId: reach![0]! }), meant: reach, chosen: reach };
          const same = field.to === sent.to && !wider(field.meant, sent.meant) && !wider(sent.meant, field.meant);
          assert.equal(!waits, blank && same && !wider(people(sent.to, known), sent.meant), `${at}: by themselves they cover nothing, and only where the very same people were picked`);
          // Until it is put back nobody was chosen for one that waits. One that comes up by itself is for whoever was chosen for the field.
          drafts.set(layerKey(back), { to: sent.to, meant: sent.meant, chosen: waits ? [] : field.chosen, picks: 0, cleared: "" });
          seen[waits ? "waited" : "back"]++;
          break;
        }
        case "put back": {
          const layer = waiting(composer())[0];
          if (!layer) break;
          const asked = drafts.get(layerKey(layer))!;
          asked.chosen = people(asked.to, known);
          asked.meant = asked.meant && asked.meant.filter((id) => asked.chosen?.includes(id));
          change((s) => putBack(s, layerKey(layer), known));
          went = true;
          break;
        }
        case "end":
          if (top.kind === "message") break;
          for (const w of top.text.split(" ")) words.delete(w);
          drafts.delete(key);
          change((s) => ended(s, key));
          went = true;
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
      const now = topLayer(composer());
      if (went) focus = { aim: now.kind === "reply" ? [now.memberId] : drafts.get(layerKey(now))!.meant };
      else if (focus && layerKey(now) !== key) {
        if (goesOn(top, now, known, ME)) seen.on++;
        else {
          focus = null;
          seen.off++;
        }
      }
      const { message, over } = composer();
      for (const layer of [message, ...over]) if (layer.kind === "message" || layer.kind === "returned") assert.equal(layer.to, drafts.get(layerKey(layer))!.to, `${at}: no pick but the writer's own changes who ${layerKey(layer)} is for`);
      const there = new Set([...state.log.map((e) => e.text), ...onTheWay.map(({ op }) => (op as { text: string }).text), message.text, ...over.map((l) => l.text)].join(" ").split(" "));
      for (const w of words) assert.ok(there.has(w), `${at}: ${w} is in the room, on its way or in Chat`);
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 6), JSON.stringify(seen));
});
