import assert from "node:assert/strict";
import { test } from "node:test";
import type { Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, chance, member, pick, rng, room } from "#shared/testutil.ts";
import { addressed, composerOp, EMPTY_COMPOSER, endedReply, layerKey, renamed, replying, replyLine, sentFrom, setAside, topLayer, typed, writtenBy, type ComposerState } from "./composer.ts";
import { chatTargets, composerTarget, personName, targetKey } from "./format.ts";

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
  const to = composerTarget(chatTargets(members, me), top.to, members);
  if (to.gone) return null;
  if (to.target.kind === "all") return Object.keys(members).filter((id) => id !== me);
  if (to.target.kind === "dm") return Object.values(members).filter((m) => m.kind === "dm" && m.id !== me).map((m) => m.id);
  return [to.target.memberId];
}

test("any order of replies, typing, picks, sends and a changing room: words reach the recipients on screen, and none are lost or moved", () => {
  let sends = 0;
  let restored = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    let state = newRoom();
    let me = "m2";
    let composer = writtenBy(EMPTY_COMPOSER, me);
    /** The words each field holds, by its key, as the model has them. */
    let held = new Map<string, string>();
    let line = 0;
    for (let step = 0; step < 40; step++) {
      const at = `seed ${seed} step ${step}`;
      const top = topLayer(composer);
      const key = layerKey(top);
      const others = Object.keys(state.members).filter((id) => id !== me);
      switch (pick(r, ["reply", "type", "type", "to", "send", "send", "end", "leave", "role", "join", "rename", "swap"] as const)) {
        case "reply": {
          const id = pick(r, others);
          const under = composer.over.at(-1);
          composer = replying(composer, id, personName(state.members, id));
          if (under && under.memberId !== id && under.text.trim() === "") held.delete(layerKey(under));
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
          if (top.kind === "message") composer = addressed(composer, targetKey(pick(r, chatTargets(state.members, me)).target));
          break;
        case "send": {
          const to = shown(composer, state.members, me);
          const out = composerOp(composer, state.members, me);
          const text = topLayer(composer).text.trim();
          assert.equal(out === null, text === "" || to === null, `${at}: Send is on where there are words and someone gets them`);
          if (!out) break;
          assert.ok(text.startsWith(`${key} line`), `${at}: ${text} went from ${key}`);
          state = apply(state, out.op, viewer(state, me), step + 1);
          const got = Object.keys(state.members).filter((id) => projectState(state, viewer(state, id), { sceneId: "s1" }).log.some((e) => e.text === text));
          assert.deepEqual(got.sort(), [me, ...to!].sort(), `${at}: exactly those on screen`);
          composer = sentFrom(composer, out.key);
          held.set(key, "");
          assert.equal(layerKey(topLayer(composer)), key, `${at}: the next line goes where this one did`);
          sends++;
          break;
        }
        case "end":
          if (top.kind !== "reply") break;
          composer = endedReply(composer, key);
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
          assert.equal(topLayer(composer).text, "", `${at}: nothing of another member's`);
          break;
      }
      const layers = [composer.message, ...composer.over];
      for (const layer of layers) assert.equal(layer.text, held.get(layerKey(layer)) ?? "", `${at}: ${layerKey(layer)} holds what was typed in it`);
      assert.deepEqual([...held.keys()].filter((k) => k !== "message").sort(), composer.over.map(layerKey).sort(), `${at}: a reply goes only by End reply, or empty under another`);
      const waits = layers.slice(0, -1).some((layer) => layer.text.trim() !== "");
      assert.equal(setAside(composer, state.members, me) !== null, waits, `${at}: what waits is named`);
    }
  }
  assert.ok(sends > 500 && restored > 100, `${sends} sends, ${restored} brought back`);
});
