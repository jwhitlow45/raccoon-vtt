import assert from "node:assert/strict";
import { test } from "node:test";
import type { Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, chance, member, pick, rng, room } from "#shared/testutil.ts";
import { addressed, choices, composerOp, EMPTY_COMPOSER, ended, givenBack, layerKey, putBack, receiver, renamed, replying, replyLine, sentFrom, sentTo, setAside, topLayer, typed, waiting, whatOf, writtenBy, type ComposerState, type ReturnedLayer } from "./composer.ts";
import { personName, targetKey } from "./format.ts";

/*
 * Any order of presses, typing and changes of the room, against a model that
 * knows only this: every line carries the name of the field it was typed in,
 * so words that went to anyone but that field's recipient show themselves.
 */

const NAMES = ["Alex", "Alex", "Bree", "Cass", "Alex 2", "Dov"];

function newRoom(): RoomState {
  const members: Record<string, Member> = {};
  NAMES.forEach((name, i) => (members[`m${i}`] = { ...member(`m${i}`, i < 2 ? "dm" : "player"), name }));
  return room({ members });
}

const viewer = (state: RoomState, id: string): Viewer => ({ memberId: id, role: state.members[id]!.kind === "dm" ? "dm" : "player" });

/** Who the screen says gets what is on top, by id, or null where it says nobody can. */
function shown(state: ComposerState, members: Record<string, Member>, me: string): string[] | null {
  const top = topLayer(state);
  if (top.kind === "reply") return replyLine(top, members).gone ? null : [top.memberId];
  assert.ok(top.kind !== "edit", "none begins here (editSession.random.test.ts)");
  const to = receiver(top, members, me);
  if (to.gone) return null;
  if (to.target.kind === "all") return Object.keys(members).filter((id) => id !== me);
  if (to.target.kind === "dm") return Object.values(members).filter((m) => m.kind === "dm" && m.id !== me).map((m) => m.id);
  return [to.target.memberId];
}

test("any order of replies, typing, picks, sends, refusals and a changing room: words reach the recipients on screen, and none are lost or moved", () => {
  let sends = 0;
  let restored = 0;
  let refusals = 0;
  let again = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const r = rng(seed);
    let state = newRoom();
    let me = "m2";
    let composer = writtenBy(EMPTY_COMPOSER, me);
    /** The words each field holds, by its key, as the model has them. */
    let held = new Map<string, string>();
    let line = 0;
    let lastId = 0;
    /** Sent, with no answer yet. */
    let onTheWay: Pick<ReturnedLayer, "id" | "text" | "to" | "readers" | "answers" | "what">[] = [];
    for (let step = 0; step < 40; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer);
      const key = layerKey(top);
      const others = Object.keys(state.members).filter((id) => id !== me);
      switch (pick(r, ["reply", "type", "type", "to", "send", "send", "refused", "put back", "end", "leave", "role", "join", "rename", "swap"] as const)) {
        case "reply": {
          const id = pick(r, others);
          composer = replying(composer, id, personName(state.members, id));
          if (top.kind !== "message" && key !== `reply:${id}` && top.text.trim() === "") held.delete(key);
          held.set(`reply:${id}`, held.get(`reply:${id}`) ?? "");
          assert.equal(topLayer(composer).text, held.get(`reply:${id}`), `${at}: its own words, or none`);
          break;
        }
        case "type": {
          const text = chance(r, 0.2) ? " " : `${key} line ${++line}`;
          composer = typed(composer, key, text);
          held.set(key, text);
          break;
        }
        case "to":
          if (top.kind !== "reply") composer = addressed(composer, key, targetKey(pick(r, choices(top, state.members, me)).target), state.members);
          break;
        case "send": {
          const to = shown(composer, state.members, me);
          const out = composerOp(composer, state.members, me);
          const text = topLayer(composer).text.trim();
          assert.equal(out === null, text === "" || to === null, `${at}: Send is on where there are words and someone gets them`);
          if (!out || top.kind === "edit") break;
          assert.ok(text.startsWith(`${key} line`) || (top.kind === "returned" && text === held.get(key)), `${at}: ${text} went from ${key}`);
          state = apply(state, out.op, viewer(state, me), step + 1);
          const got = Object.keys(state.members).filter((id) => projectState(state, viewer(state, id), { sceneId: "s1" }).log.some((e) => e.id === state.log.at(-1)!.id));
          assert.deepEqual(got.sort(), [me, ...to!].sort(), `${at}: exactly those on screen`);
          onTheWay.push({ id: ++lastId, text, to: sentTo(top), readers: top.kind === "reply" ? [top.memberId] : top.readers, answers: top.kind === "reply" ? { memberId: top.memberId, name: top.name } : top.kind === "returned" ? top.answers : null, what: whatOf(top, state.members, me) });
          const { message } = composer;
          composer = sentFrom(composer, out.key);
          if (top.kind === "returned") held.delete(key);
          else held.set(key, "");
          const next = topLayer(composer);
          if (next.kind === "reply" && !held.has(layerKey(next))) held.set(layerKey(next), "");
          if (top.kind !== "returned") assert.equal(layerKey(next), key, `${at}: its field stays`);
          // A message under words that came back takes over their recipient only where that is fewer people.
          const fewer = message.readers === null || (top.kind === "returned" && top.readers !== null && top.readers.every((id) => message.readers!.includes(id)));
          if (next.text.trim() === "") assert.equal(sentTo(next), top.kind === "returned" && next.kind === "message" && !fewer ? message.to : sentTo(top), `${at}: the next line goes where this one did, or stays for whoever was picked for it`);
          sends++;
          break;
        }
        case "refused": {
          const words = onTheWay.shift();
          if (!words) break;
          composer = givenBack(composer, { ...words, said: "Not sent." }, state.members);
          held.set(`returned:${words.id}`, words.text);
          const now = topLayer(composer);
          assert.equal(sentTo(now), sentTo(top), `${at}: what is typed next reaches whoever it would have reached`);
          if (top.text.trim() !== "" || sentTo(top) !== words.to) assert.equal(now, top, `${at}: it covers nothing`);
          else if (now !== top && top.kind !== "message") held.delete(key);
          assert.ok(now.text === words.text || waiting(composer).some((l) => l.text === words.text), `${at}: it is on screen, or named there`);
          refusals++;
          break;
        }
        case "put back": {
          const layer = waiting(composer)[0];
          if (!layer) break;
          composer = putBack(composer, layerKey(layer), state.members);
          if (top.kind !== "message" && top.text.trim() === "") held.delete(key);
          assert.deepEqual([topLayer(composer).text, sentTo(topLayer(composer))], [layer.text, layer.to], `${at}: its words, for the people they were for`);
          again++;
          break;
        }
        case "end":
          if (top.kind === "message") break;
          composer = ended(composer, key);
          held.delete(key);
          if (topLayer(composer).text.trim() !== "") restored++;
          break;
        case "leave": {
          if (others.length < 3) break;
          const members = { ...state.members };
          delete members[pick(r, others)];
          state = { ...state, members };
          break;
        }
        case "role": {
          const id = pick(r, others);
          const was = state.members[id]!;
          state = { ...state, members: { ...state.members, [id]: { ...was, kind: was.kind === "dm" ? "player" : "dm" } } };
          break;
        }
        case "join": {
          const id = pick(r, NAMES.map((_, i) => `m${i}`));
          if (!state.members[id]) state = { ...state, members: { ...state.members, [id]: { ...member(id, chance(r, 0.4) ? "dm" : "player"), name: NAMES[Number(id.slice(1))]! } } };
          break;
        }
        case "rename":
          composer = renamed(composer, state.members);
          break;
        case "swap":
          if (!chance(r, 0.15)) break;
          me = pick(r, others);
          composer = writtenBy(composer, me);
          held = new Map();
          onTheWay = [];
          assert.equal(topLayer(composer).text, "", `${at}: nothing of another member's`);
          break;
      }
      const layers = [composer.message, ...composer.over];
      for (const layer of layers) assert.equal(layer.text, held.get(layerKey(layer)) ?? "", `${at}: ${layerKey(layer)} holds what was typed in it`);
      assert.deepEqual([...held.keys()].filter((k) => k !== "message").sort(), composer.over.map(layerKey).sort(), `${at}: a layer goes only as it ends, or empty under another`);
      const under = layers.filter((layer) => layer !== topLayer(composer) && !waiting(composer).some((l) => l === layer));
      assert.equal(setAside(composer, state.members, me) !== null, under.some((layer) => layer.text.trim() !== ""), `${at}: what is set aside is named`);
    }
  }
  assert.ok(sends > 500 && restored > 100 && refusals > 200 && again > 100, `${sends} sends, ${restored} brought back, ${refusals} refused, ${again} put back`);
});
