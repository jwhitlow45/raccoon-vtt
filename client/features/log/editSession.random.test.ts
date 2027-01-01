import assert from "node:assert/strict";
import { test } from "node:test";
import { editsOf, EDITS_MAX } from "#shared/chatEdits.ts";
import type { Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { canApply } from "#shared/permissions.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { AT, chance, member, pick, rng, room } from "#shared/testutil.ts";
import { lineNumber } from "#shared/logRings.ts";
import { RoomScope } from "../../state/scope.ts";
import type { DispatchOptions } from "../../state/store.ts";
import { addressed, chatComposerSlot, choices, compose, ended, layerKey, putBack, replying, sentTo, topLayer, typed, waiting, type ComposerState } from "./composer.ts";
import { canEdit, foldEdits } from "./edits.ts";
import { editing, endEdit, followed, openEdit, saveEdit, type SaveHost } from "./editSession.ts";
import { personName, targetKey } from "./format.ts";
import { sendChat, type SendHost } from "./send.ts";

/*
 * Edits among everything else that is written in Chat, in a room whose
 * people change and whose answers come late, get lost or say no. Every word
 * typed carries the field it was typed in, so one that reached another
 * message, or anyone but that message's readers, shows itself.
 */

const ME = "pat";
const IDS = ["morgan", "jake", "lee", "thistle"];
const LONG_AGO = "2020-01-01T00:00:00.000Z";

const viewer = (state: RoomState, id: string): Viewer => ({ memberId: id, role: state.members[id]!.kind === "dm" ? "dm" : "player" });

test("any order of edits, sends, late answers and changes of the room: an edit reaches the readers of its message alone, and changes nothing else that is being written", () => {
  const seen = { saved: 0, refused: 0, lost: 0, late: 0, under: 0, back: 0 };
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    let state: RoomState = room({ members: { [ME]: member(ME), ...Object.fromEntries(IDS.map((id, i) => [id, member(id, i < 2 ? "dm" : "player")])) } });
    for (const [i, op] of ([{ t: "log.chat", text: "One" }, { t: "log.whisper", to: ["lee"], text: "Two" }] as const).entries()) {
      const wrote = applyOp(state, structuredClone(op) as Op, viewer(state, ME), { seq: i + 1, at: AT });
      assert.ok(wrote.ok);
      state = wrote.state;
    }
    let seq = 2;
    let shown = true;
    const slot = new RoomScope().get(chatComposerSlot);
    slot.setState({ shown });
    const onTheWay: { op: Op; answer: NonNullable<DispatchOptions["onAnswer"]>; session: number | null }[] = [];
    const dispatch = (op: ClientOp, opts: DispatchOptions) => onTheWay.push({ op: op as Op, answer: opts.onAnswer!, session: op.t === "log.revise" ? openEdit(composer())!.session : null });
    const toasts: string[] = [];
    const host: SendHost & SaveHost = { slot, now: () => ({ me: ME, members: state.members, log: state.log, seq, online: true }), dispatch, notify: (text) => void toasts.push(text), openChat() {} };
    const composer = () => slot.getState().composer;
    const change = (f: (s: ComposerState) => ComposerState) => compose(slot, ME, f);
    /** Who reads the message each edit is of, by the edit's key, as the room had it when it began. */
    const readers = new Map<string, { id: string; to: string[] | null }>();
    let word = 0;

    /** The other layers, which nothing about an edit may touch. */
    const others = (edit: string) => [composer().message, ...composer().over].filter((l) => layerKey(l) !== edit);

    for (let step = 0; step < 60; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer());
      const key = layerKey(top);
      const lean = top.kind === "edit" ? (["type", "type", "save", "save", "save", "answer", "cancel"] as const) : (["edit", "edit", "answer"] as const);
      switch (pick(r, [...lean, "type", "type", "to", "reply", "send", "send", "edit", "edit", "save", "save", "save", "cancel", "answer", "answer", "answer", "end", "leave", "join", "role", "other", "old", "drop", "hide"] as const)) {
        case "type":
          change((s) => typed(s, key, chance(r, 0.1) ? "" : `${top.text} ${key}/${++word}`));
          break;
        case "to":
          if (top.kind === "message" || top.kind === "returned") change((s) => addressed(s, key, targetKey(pick(r, choices(top, state.members, ME)).target), state.members));
          break;
        case "reply": {
          const id = pick(r, IDS);
          if (state.members[id]) change((s) => replying(s, id, personName(state.members, id)));
          if (openEdit(composer())) seen.under++;
          break;
        }
        case "send":
          if (top.kind !== "edit") sendChat(host, ME);
          else assert.equal(sendChat(host, ME), false, `${at}: an edit is never sent as a message`);
          break;
        case "edit": {
          const open = openEdit(composer());
          const ctx = { me: ME, log: state.log, confirmed: seq, now: Date.parse(AT), preview: false, open: open?.message.id ?? null };
          const offered = foldEdits(state.log).lines.filter((l) => canEdit(l, ctx));
          if (open) assert.ok(offered.every((l) => l.id === open.message.id), `${at}: one at a time`);
          if (offered.length === 0) break;
          const pressed = pick(r, offered).id;
          const line = state.log.find((l) => l.id === pressed)!;
          assert.ok(line.from === ME && lineNumber(line.id) <= seq);
          const was = sentTo(top);
          change((s) => editing(s, line, state.log));
          const edit = topLayer(composer());
          assert.ok(edit.kind === "edit");
          if (open) assert.equal(edit.session, open.session, `${at}: the one there is comes back`);
          else {
            readers.set(layerKey(edit), { id: line.id, to: line.kind === "whisper" ? line.to! : null });
            const under = ended(composer(), layerKey(edit));
            assert.equal(sentTo(topLayer(under)), was, `${at}: what it covers is still there for the same people`);
          }
          break;
        }
        case "save": {
          if (top.kind !== "edit") break;
          const before = onTheWay.length;
          saveEdit(host, ME);
          if (onTheWay.length === before) break;
          const { op } = onTheWay.at(-1)!;
          const of = readers.get(key)!;
          assert.ok(op.t === "log.revise" && op.id === of.id);
          assert.deepEqual(op.to ?? null, of.to, `${at}: it names the message's own readers`);
          break;
        }
        case "cancel": {
          const open = openEdit(composer());
          if (!open || top !== open) break;
          const rest = others(key);
          endEdit(slot, ME, open, false);
          assert.deepEqual([composer().message, ...composer().over], rest, `${at}: only the edit goes`);
          break;
        }
        case "answer": {
          const sent = onTheWay.shift();
          if (!sent) break;
          const open = openEdit(composer());
          const mine = sent.session !== null && open?.session === sent.session;
          const before = composer();
          const rest = mine ? others(layerKey(open)) : null;
          const said = toasts.length;
          let code: string | null = null;
          const arrives = !chance(r, 0.2);
          if (arrives) {
            const allowed = canApply(sent.op, viewer(state, ME), state, { canUseAsset: () => true });
            const result = allowed.ok ? applyOp(state, sent.op, viewer(state, ME), { seq: ++seq, at: AT }) : allowed;
            if (result.ok && "state" in result) {
              state = result.state;
              check(at, state);
            } else if (!result.ok) code = result.code;
          }
          if (code !== null) sent.answer("refused", { code: code as never, message: "", text: "Not saved." });
          else sent.answer(!arrives || chance(r, 0.2) ? "unknown" : "taken");
          if (sent.session === null) break;
          if (!mine) {
            assert.equal(composer(), before, `${at}: an answer to an edit that ended changes nothing`);
            assert.equal(toasts.length, said + (code === null ? 0 : 1), `${at}: only a refusal is said`);
            seen.late++;
            break;
          }
          const still = openEdit(composer());
          assert.deepEqual(others(layerKey(open)), rest, `${at}: the rest stays`);
          if (still) {
            assert.equal(still.text, open.text, `${at}: a draft is kept`);
            assert.ok(still.said !== null && still.state !== "saving");
            assert.equal(toasts.length > said, !(shown && top === open), `${at}: said in a toast where it is not on screen`);
            seen[code === null ? "lost" : "refused"]++;
          } else {
            assert.equal(code, null);
            seen.saved++;
          }
          break;
        }
        case "end":
          if (top.kind === "reply" || top.kind === "returned") change((s) => ended(s, key));
          else if (waiting(composer())[0]) change((s) => putBack(s, layerKey(waiting(s)[0]!), state.members));
          if (top.kind === "reply" && topLayer(composer()).kind === "edit") seen.back++;
          break;
        case "leave": {
          const { [pick(r, IDS)]: _gone, ...members } = state.members;
          state = { ...state, members };
          break;
        }
        case "join": {
          const id = pick(r, IDS);
          if (!state.members[id]) state = { ...state, members: { ...state.members, [id]: member(id, chance(r, 0.5) ? "dm" : "player") } };
          break;
        }
        case "role": {
          const was: Member | undefined = state.members[pick(r, IDS)];
          if (was) state = { ...state, members: { ...state.members, [was.id]: { ...was, kind: was.kind === "dm" ? "player" : "dm" } } };
          break;
        }
        case "other": {
          // Another device of the same member, with an edit of its own.
          const root = state.log.filter((l) => l.from === ME && l.revises === undefined).at(-1);
          if (!root) break;
          const result = applyOp(state, { t: "log.revise", id: root.id, kind: root.kind as "chat", ...(root.to ? { to: root.to } : {}), text: `other/${++word}` }, viewer(state, ME), { seq: ++seq, at: AT });
          if (result.ok) state = result.state;
          break;
        }
        case "old":
          // The oldest message's 15 minutes are over.
          if (chance(r, 0.3)) state = { ...state, log: state.log.map((l, i) => (i === 0 && l.from === ME ? { ...l, at: LONG_AGO } : l)) };
          break;
        case "drop":
          // It leaves the live log.
          if (chance(r, 0.3)) state = { ...state, log: state.log.slice(1) };
          break;
        case "hide":
          shown = !shown;
          slot.setState({ shown });
          break;
      }
      const after = followed(composer(), state.log);
      if (after.saved) endEdit(slot, ME, openEdit(composer())!, true);
      else if (after.state !== composer()) slot.setState({ composer: after.state });
      assert.ok(composer().over.filter((l) => l.kind === "edit").length <= 1);
    }

    /** What every member and a stranger hold of the newest line, if it is an edit. */
    function check(at: string, now: RoomState): void {
      const line = now.log.at(-1)!;
      const typedIn = [...(line.text ?? "").matchAll(/(\S+)\/\d+/g)].map((m) => m[1]!);
      if (line.revises === undefined) {
        assert.ok(!typedIn.some((where) => where.startsWith("edit:")), `${at}: words of an edit went out as a message of their own`);
        return;
      }
      const root = now.log.find((l) => l.id === line.revises);
      assert.ok(root);
      for (const where of typedIn) if (where.startsWith("edit:")) assert.equal(readers.get(where)!.id, root.id, `${at}: words for one message reached another`);
      assert.ok(editsOf(now.log, root).length <= EDITS_MAX);
      const holds = (id: string, of: string) => projectState(now, now.members[id] ? viewer(now, id) : { memberId: id, role: "player" }, { sceneId: "s1" }).log.some((l) => l.id === of);
      for (const id of [...Object.keys(now.members), "stranger"]) {
        if (holds(id, line.id)) assert.ok(id === ME || root.to === undefined || root.to.includes(id), `${at}: ${id} reads an edit of a whisper to ${root.to}`);
        assert.equal(holds(id, line.id), holds(id, root.id), `${at}: ${id} holds one of the two`);
      }
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 60), JSON.stringify(seen));
});
