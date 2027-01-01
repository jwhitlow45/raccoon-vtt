import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { statBlockFields } from "#core/rules/dnd5e/statBlock.ts";
import { EDIT_PARTS, type EditPart } from "./editParts.ts";
import { editExpect, editValue, revealExpect, type EditTarget } from "./edits.ts";
import { EDIT_CHANGED, LIMITS, REVEAL_CHANGED, serializedBytes } from "./limits.ts";
import type { Calendar, RoomState, Trap, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { projectState } from "./project.ts";
import { clientOpSchema, type ClientOp, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { DM, P1, P2, actor, apply, character, companionBlock, customMonster, env, room, token, trap } from "./testutil.ts";

/**
 * A save that says what it was made from (edits.ts), for every long part of
 * every op that can say so: two windows with one text open, and one window
 * that saves twice.
 */

const block = (n: string, text: string, secret?: true) => ({ id: n.repeat(12), text, ...(secret ? { secret } : {}) });
const entry = (name: string, text: string) => ({ name, text });

/** Texts whose ends and lines a careless comparison would lose. */
const TEXTS = ["  spaced, with a tab\t and an end  ", "two\n\nlines\n", "🦝 raccoon, naïve and nai\u0308ve"] as const;

function table(): RoomState {
  return room({
    characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"], actor: actor({ notes: "was", dmNotes: "was" }) }) },
    tokens: {
      bree: token("bree", { actor: { ref: "bree" }, ownerIds: ["p1"], sceneId: "s1" }),
      wolf: token("wolf", { actor: { inline: actor({ notes: "was", dmNotes: "was" }) }, notes: "was", ownerIds: ["p1"], sceneId: "s1" }),
    },
    journal: { page: { id: "page", rev: 3, title: "The cellar", folder: "House", access: "all", blocks: [{ id: "a".repeat(12), text: "It is dark.", secret: { revealed: false } }, { id: "b".repeat(12), text: "It is cold." }] } },
    monsters: { lurker: customMonster("lurker", { sizeAlt: "medium" }) },
    companionBlocks: { moth: companionBlock("moth", "bree", { sizeAlt: "medium" }) },
    savedEncounters: { ambush: { id: "ambush", rev: 1, name: "Ambush", monsters: [{ srdId: "wolf", count: 2 }], party: [{ count: 2, level: 2 }] } },
    sounds: Object.fromEntries(["m1", "m2", "m3"].map((id) => [id, { id, rev: 0, name: id, assetId: `a-${id}`, ms: 60_000, use: "music" as const }])),
    playlists: { road: { id: "road", rev: 0, name: "Road", sounds: ["m1"], repeat: "all", fade: 2 } },
    traps: { pit: trap("pit", { rig: { ...trap("pit").rig, note: "was" } as Trap["rig"] }) },
    clock: { id: "c1", rev: 0, t: 8 * 3_600, shown: true, calendar: months("Month 1") },
  });
}

const months = (...names: string[]): Calendar => ({ kind: "months", months: names.map((name) => ({ name, days: 30 })), era: "AF" });

type Case = { target: EditTarget; part: EditPart; who: Viewer[]; values: readonly [unknown, unknown, unknown] };

const lines = (target: EditTarget, who: Viewer[]): Case[] => [
  { target, part: "actions", who, values: [[entry("Bite", TEXTS[0])], [entry("Bite", TEXTS[1]), entry("Claw", "")], []] },
  { target, part: "languages", who, values: ["Common ", "", "Elvish"] },
  { target, part: "sizeAlt", who, values: ["huge", null, "small"] },
  { target, part: "hp", who, values: [{ average: 9, formula: "2d8" }, { average: 10, formula: "" }, { average: 11, formula: "" }] },
];

const CASES: Case[] = [
  { target: { t: "journal.update", pageId: "page" }, part: "title", who: [DM], values: [TEXTS[2], "The attic", "The roof"] },
  { target: { t: "journal.update", pageId: "page" }, part: "folder", who: [DM], values: ["Below", null, "Above"] },
  { target: { t: "journal.update", pageId: "page" }, part: "access", who: [DM], values: ["dm", { member: "p1" }, { member: "p2" }] },
  { target: { t: "journal.update", pageId: "page" }, part: "blocks", who: [DM], values: [[block("a", TEXTS[0], true), block("b", TEXTS[1])], [block("b", TEXTS[2]), block("c", "")], []] },
  { target: { t: "token.update", tokenId: "wolf" }, part: "notes", who: [DM, P1], values: [TEXTS[0], null, TEXTS[2]] },
  { target: { t: "token.update", tokenId: "wolf" }, part: "actor.notes", who: [DM], values: [TEXTS[1], "", TEXTS[2]] },
  { target: { t: "token.update", tokenId: "wolf" }, part: "actor.dmNotes", who: [DM], values: [TEXTS[1], "", TEXTS[2]] },
  { target: { t: "token.update", tokenId: "bree" }, part: "actor.dmNotes", who: [DM], values: [TEXTS[1], "", TEXTS[2]] },
  { target: { t: "character.update", characterId: "bree" }, part: "actor.notes", who: [DM, P1], values: [TEXTS[0], "", TEXTS[1]] },
  { target: { t: "character.update", characterId: "bree" }, part: "actor.dmNotes", who: [DM], values: [TEXTS[0], "", TEXTS[1]] },
  ...lines({ t: "monster.update", monsterId: "lurker" }, [DM]),
  ...lines({ t: "companionBlock.update", blockId: "moth" }, [DM, P1]),
  { target: { t: "savedEncounter.update", encounterId: "ambush" }, part: "name", who: [DM], values: ["Ford", "Bridge", "Gate"] },
  { target: { t: "savedEncounter.update", encounterId: "ambush" }, part: "monsters", who: [DM], values: [[{ srdId: "wolf", count: 3 }], [], [{ srdId: "bat", count: 1 }]] },
  { target: { t: "savedEncounter.update", encounterId: "ambush" }, part: "party", who: [DM], values: [[{ count: 4, level: 5 }], null, [{ count: 1, level: 1 }]] },
  { target: { t: "playlist.update", id: "road" }, part: "name", who: [DM], values: ["Rain", "Storm", "Wind"] },
  { target: { t: "playlist.update", id: "road" }, part: "repeat", who: [DM], values: ["one", "off", "one"] },
  { target: { t: "playlist.update", id: "road" }, part: "fade", who: [DM], values: [0, 5, 10] },
  { target: { t: "playlist.update", id: "road" }, part: "sounds", who: [DM], values: [["m2", "m1"], [], ["m3"]] },
  { target: { t: "trap.update", trapId: "pit" }, part: "rig.note", who: [DM], values: ["Two\nlines ", null, "Three"] },
  { target: { t: "clock.update", clock: "c1" }, part: "calendar", who: [DM], values: [months("Frost"), months("Month 1", "Thaw"), { kind: "days" }] },
];

/** The op that sets one part, as the page sends it. */
function save(target: EditTarget, part: EditPart, value: unknown, expect?: object): ClientOp {
  const patch = part.split(".").reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as object;
  const op = { ...target, ...(target.t === "playlist.update" || target.t === "clock.update" ? patch : { patch }), ...(expect ? { expect } : {}) };
  const parsed = clientOpSchema.safeParse(op);
  assert.ok(parsed.success, `${target.t} ${part}: ${JSON.stringify(parsed.error?.issues)}`);
  return parsed.data;
}

const deps = { canUseAsset: () => true };
function answer(state: RoomState, op: Op, who: Viewer): string {
  const d = canApply(op, who, state, deps);
  return d.ok ? "ok" : `${d.code}: ${d.message}`;
}
/** The room as a page of the viewer's shows it. */
const seen = (state: RoomState, who: Viewer) => projectState(state, who, { sceneId: "s1" }) as unknown as RoomState;

const named = (c: Case, who: Viewer) => `${c.target.t} ${c.part} by ${who === DM ? "the DM" : "a player"}`;
const each = (run: (c: Case, who: Viewer) => void) => {
  for (const c of CASES) for (const who of c.who) run(c, who);
};

describe("a save that says what it was made from", () => {
  test("every part an op can expect is tried here", () => {
    const tried = new Set(CASES.map((c) => `${c.target.t} ${c.part}`));
    for (const [t, parts] of Object.entries(EDIT_PARTS)) {
      if (t === "monster.update" || t === "companionBlock.update") continue;
      // Who reads a page and what they read are no parts a save sends, and have a test of their own. Two who turn a switch agree.
      for (const part of parts) if (part !== "readers" && part !== "shown" && part !== "shuffle") assert.ok(tried.has(`${t} ${part}`), `${t} ${part}`);
    }
  });

  test("a stat block's parts are all its lines but the picture", () => {
    const { defaultImage: _picture, ...rest } = statBlockFields;
    assert.deepEqual([...EDIT_PARTS["monster.update"]].sort(), Object.keys(rest).sort());
  });

  test("of two windows with one text open, the second save is refused and changes nothing", () => {
    each((c, who) => {
      const state = table();
      const expect = editExpect(seen(state, who), c.target, [c.part]);
      // Either way round, since the second of the three clears the part.
      for (const [mine, theirs] of [c.values, [c.values[1], c.values[0]]] as const) {
        const first = save(c.target, c.part, theirs, expect);
        assert.equal(answer(state, first, DM), "ok", named(c, who));
        const after = apply(state, first, DM);
        assert.equal(answer(after, save(c.target, c.part, mine, expect), who), `invalid: ${EDIT_CHANGED}`, named(c, who));
      }
    });
  });

  test("a save right after a save of the same window goes through, whether or not the first was answered", () => {
    each((c, who) => {
      let state = table();
      // The page: what it heard from the room, with its own saves on top (client/state/store.ts replayPending).
      let page = seen(state, who);
      const ops: ClientOp[] = [];
      c.values.forEach((value, i) => {
        const op = save(c.target, c.part, value, editExpect(page, c.target, [c.part]));
        ops.push(op);
        const predicted = applyOp(page, op, who, env(100 + i));
        assert.ok(predicted.ok, named(c, who));
        page = predicted.state;
      });
      for (const [i, op] of ops.entries()) {
        assert.equal(answer(state, op, who), "ok", `${named(c, who)}, save ${i + 1}`);
        state = apply(state, op, who, i + 1);
        assert.deepEqual(editExpect(seen(state, who), c.target, [c.part]), editExpect(state, c.target, [c.part]), `${named(c, who)}: the page and the room read one value`);
      }
      const last = c.values.at(-1);
      assert.deepEqual(editValue(state, c.target, c.part), last ?? (c.part === "party" || c.part === "sizeAlt" ? null : ""), named(c, who));
    });
  });

  test("a save that says nothing is taken, as before", () => {
    each((c, who) => {
      const state = apply(table(), save(c.target, c.part, c.values[1]), DM);
      assert.equal(answer(state, save(c.target, c.part, c.values[0]), who), "ok", named(c, who));
    });
  });

  test("two windows that saved the same text are both taken", () => {
    each((c, who) => {
      const state = table();
      const op = save(c.target, c.part, c.values[2], editExpect(seen(state, who), c.target, [c.part]));
      assert.equal(answer(apply(state, op, DM), op, who), "ok", named(c, who));
    });
  });

  test("a reveal or a new title since does not refuse a page's save, and the secret stays revealed", () => {
    const state = table();
    const target = { t: "journal.update", pageId: "page" } as const;
    const op = save(target, "blocks", [block("a", "It is very dark.", true)], editExpect(state, target, ["blocks"]));
    const after = apply(apply(state, { t: "journal.reveal", pageId: "page", blockId: "a".repeat(12), revealed: true }), { t: "journal.update", pageId: "page", patch: { title: "The vault" } });
    assert.equal(answer(after, op, DM), "ok");
    assert.deepEqual(apply(after, op).journal.page, { id: "page", rev: 6, title: "The vault", folder: "House", access: "all", blocks: [{ id: "a".repeat(12), text: "It is very dark.", secret: { revealed: true } }] });
  });

  test("a page's save that names its readers is refused once other people may read it, and one that shares it once its text is another", () => {
    const state = table();
    const target = { t: "journal.update", pageId: "page" } as const;
    const change = (patch: object) => ({ ...target, patch }) as Op;
    const reveal: Op = { t: "journal.reveal", pageId: "page", blockId: "a".repeat(12), revealed: true };
    const written = save(target, "blocks", [block("a", "It is very dark.", true)], editExpect(state, target, ["blocks", "readers"]));
    const titled = clientOpSchema.parse({ ...target, patch: { title: "Mine" }, expect: editExpect(state, target, ["readers"]) });
    const shared = clientOpSchema.parse({ ...target, patch: { access: "dm" }, expect: editExpect(state, target, ["blocks", "readers"]) });
    const answers = (after: RoomState) => [written, titled, shared].map((op) => answer(after, op, DM) === "ok");
    assert.deepEqual(answers(state), [true, true, true]);
    assert.deepEqual(answers(apply(state, change({ title: "The vault", folder: "Act 1" }))), [true, true, true]);
    assert.deepEqual(answers(apply(state, change({ access: { member: P1.memberId } }))), [false, false, false]);
    assert.deepEqual(answers(apply(state, reveal)), [false, false, false]);
    assert.deepEqual(answers(apply(state, change({ blocks: [block("a", "It is damp.", true)] }))), [false, true, false]);
  });

  test("a save that shares a page is refused once its readers would read something else, and not for a secret or a note about it", () => {
    const secret = block("b", "The duke hid it.", true);
    const target = { t: "journal.update", pageId: "page" } as const;
    const change = (patch: object) => ({ ...target, patch }) as Op;
    const state = apply(apply(table(), change({ access: "dm" })), change({ blocks: [block("a", "It is dark."), secret] }));
    const shares = clientOpSchema.parse({ ...target, patch: { access: "all" }, expect: editExpect(state, target, ["readers", "shown"]) });
    const after = (patch: object) => answer(apply(state, change(patch)), shares, DM) === "ok";
    assert.deepEqual([{ title: "The traitor's vault" }, { folder: "Traitors" }, { blocks: [block("a", "It is damp."), secret] }, { blocks: [secret] }].map(after), [false, false, false, false]);
    assert.equal(after({ blocks: [block("a", "It is dark."), { ...secret, text: "The duchess hid it." }] }), true);
    assert.equal(answer(apply(state, { t: "journal.reveal", pageId: "page", blockId: secret.id, revealed: true }), shares, DM), `invalid: ${EDIT_CHANGED}`);
  });

  test("a Reveal is refused once the secret says something else or other people would read it", () => {
    const state = table();
    const page = state.journal.page!;
    const reveal = clientOpSchema.parse({ t: "journal.reveal", pageId: "page", blockId: "a".repeat(12), revealed: true, expect: revealExpect(page, "a".repeat(12)) });
    const change = (patch: object) => apply(state, { t: "journal.update", pageId: "page", patch } as Op);
    assert.equal(answer(state, reveal, DM), "ok");
    assert.equal(answer(change({ title: "The vault", blocks: [block("a", page.blocks[0]!.text, true), block("c", "New.")] }), reveal, DM), "ok");
    assert.equal(answer(change({ blocks: [block("a", "The duke hid it.", true)] }), reveal, DM), `invalid: ${REVEAL_CHANGED}`);
    assert.equal(answer(change({ access: { member: P1.memberId } }), reveal, DM), `invalid: ${REVEAL_CHANGED}`);
    assert.equal(answer(state, reveal, P1), answer(change({ access: "dm" }), reveal, P1), "a player learns nothing from the answer");
    assert.equal(answer(apply(state, { t: "journal.delete", pageId: "page" }), reveal, DM), "ok");
  });

  test("one part's change refuses no save of another", () => {
    const state = table();
    const target = { t: "monster.update", monsterId: "lurker" } as const;
    const mine = save(target, "languages", "Elvish", editExpect(state, target, ["languages"]));
    assert.equal(answer(apply(state, save(target, "actions", [])), mine, DM), "ok");
  });

  test("a stored save applies whatever it expected: only the room it arrives at asks", () => {
    const state = table();
    const target = { t: "character.update", characterId: "bree" } as const;
    const stale = save(target, "actor.notes", "mine", editExpect(state, target, ["actor.notes"]));
    const after = apply(apply(state, save(target, "actor.notes", "theirs")), stale);
    assert.equal(after.characters.bree!.actor.notes, "mine");
  });

  test("a save of something deleted is told so by the room, not that it changed", () => {
    const state = table();
    const target = { t: "journal.update", pageId: "page" } as const;
    const op = save(target, "blocks", [], editExpect(state, target, ["blocks"]));
    const after = apply(state, { t: "journal.delete", pageId: "page" });
    assert.equal(answer(after, op, DM), "ok");
    const r = applyOp(after, op, DM, env(9));
    assert.ok(!r.ok && r.code === "gone");
  });
});

describe("a save of the calendar, or of a date alone", () => {
  const begun = (state: RoomState, over: object): ClientOp => clientOpSchema.parse({ t: "clock.update", clock: "c1", expect: editExpect(state, { t: "clock.update", clock: "c1" }, ["calendar"]), ...over });
  const run = (state: RoomState, ...ops: object[]) => ops.reduce((s: RoomState, op, i) => apply(s, op as Op, DM, 50 + i), state);

  test("a date is a day of the calendar it was typed in: the time may move and the sharing change, another calendar refuses it", () => {
    const state = table();
    const date = begun(state, { at: 40 * 86_400 });
    const moved = run(state, { t: "clock.advance", by: 3_600 }, { t: "clock.update", shown: false }, { t: "encounter.start", entries: [] });
    assert.equal(answer(moved, date, DM), "ok");
    assert.equal(answer(run(state, { t: "clock.update", calendar: months("Month 1", "Thaw") }), date, DM), `invalid: ${EDIT_CHANGED}`);
  });

  test("a clock stopped since is gone, whether or not another one runs, and its calendar with it", () => {
    const state = table();
    const stopped = run(state, { t: "clock.stop" });
    const another = run(stopped, { t: "clock.start", id: "c2", at: 8 * 3_600, shown: true, calendar: months("Month 1") });
    for (const op of [begun(state, { at: 86_400 }), begun(state, { calendar: months("Frost") })]) {
      for (const now of [stopped, another]) {
        assert.equal(answer(now, op, DM), "gone: the clock is not here");
        assert.equal(editValue(now, op as EditTarget, "calendar"), undefined);
      }
    }
    const unnamed = clientOpSchema.parse({ t: "clock.update", at: 86_400 });
    assert.equal(answer(another, unnamed, DM), "ok", "an older page names none");
    assert.deepEqual(applyOp(stopped, unnamed, DM, env(90)), { ok: false, code: "gone", message: "the clock is not here" }, "the words the room has for it");
  });

  test("a player hears that it is the DM's, whatever they guess", () => {
    const state = table();
    for (const op of [begun(state, { at: 86_400 }), { ...begun(state, { at: 86_400 }), clock: "c9" }, clientOpSchema.parse({ t: "clock.update", at: 86_400, expect: { calendar: "0123456789ab" } })]) assert.equal(answer(state, op as Op, P1), "forbidden: only the DM can do that");
  });
});

describe("what a save's expect cannot ask", () => {
  const hash = "0123456789ab";

  test("a part the op does not send, so no answer tells a guess at a text from the text", () => {
    const refused = [
      { t: "token.update", tokenId: "wolf", patch: { notes: "x" }, expect: { "actor.dmNotes": hash } },
      { t: "token.update", tokenId: "wolf", patch: { actor: { notes: "x" } }, expect: { "actor.dmNotes": hash } },
      { t: "character.update", characterId: "bree", patch: { name: "B" }, expect: { "actor.dmNotes": hash } },
      { t: "character.update", characterId: "bree", patch: { actor: { notes: "x" } }, expect: { "actor.dmNotes": hash } },
      { t: "companionBlock.update", blockId: "moth", patch: { ac: 1 }, expect: { actions: hash } },
      { t: "playlist.update", id: "road", name: "x", expect: { sounds: hash } },
      { t: "trap.update", trapId: "pit", patch: { rig: { notice: true } }, expect: { "rig.note": hash } },
      { t: "savedEncounter.update", encounterId: "ambush", patch: { name: "x" }, expect: { monsters: hash } },
      { t: "monster.update", monsterId: "lurker", patch: { ac: 1 }, expect: { defaultImage: hash } },
    ];
    for (const op of refused) assert.equal(clientOpSchema.safeParse(op).success, false, JSON.stringify(op));
    // A page is written by the DMs alone, who hold all of it.
    assert.ok(clientOpSchema.safeParse({ t: "journal.update", pageId: "page", patch: { title: "x" }, expect: { blocks: hash, readers: hash } }).success);
    assert.equal(answer(table(), clientOpSchema.parse({ t: "journal.update", pageId: "page", patch: { title: "x" }, expect: editExpect(table(), { t: "journal.update", pageId: "page" }, ["readers"]) }), P1), answer(table(), clientOpSchema.parse({ t: "journal.update", pageId: "page", patch: { title: "x" }, expect: { readers: hash } }), P1));
    // A character's other parts may be expected beside a change of something else, as a re-sync does.
    assert.ok(clientOpSchema.safeParse({ t: "character.update", characterId: "bree", patch: { level: 2 }, expect: { name: hash } }).success);
  });

  test("a player who may not write a part hears only that, whether the guess is right or wrong", () => {
    const state = table();
    const parts: [EditTarget, EditPart][] = [
      [{ t: "token.update", tokenId: "wolf" }, "actor.dmNotes"],
      [{ t: "character.update", characterId: "bree" }, "actor.dmNotes"],
      [{ t: "journal.update", pageId: "page" }, "blocks"],
      [{ t: "trap.update", trapId: "pit" }, "rig.note"],
      [{ t: "savedEncounter.update", encounterId: "ambush" }, "monsters"],
      [{ t: "playlist.update", id: "road" }, "sounds"],
      [{ t: "monster.update", monsterId: "lurker" }, "actions"],
    ];
    for (const [target, part] of parts) {
      const value = part === "blocks" || part === "sounds" || part === "monsters" || part === "actions" ? [] : "x";
      const right = answer(state, save(target, part, value, editExpect(state, target, [part])), P1);
      const wrong = answer(state, save(target, part, value, { [part]: hash }), P1);
      assert.notEqual(right, "ok", `${target.t} ${part}`);
      assert.equal(right, wrong, `${target.t} ${part}`);
      assert.ok(!wrong.includes(EDIT_CHANGED), wrong);
    }
    const others: [EditTarget, EditPart][] = [
      [{ t: "token.update", tokenId: "wolf" }, "notes"],
      [{ t: "character.update", characterId: "bree" }, "actor.notes"],
      [{ t: "companionBlock.update", blockId: "moth" }, "actions"],
    ];
    for (const [target, part] of others) {
      const value = part === "actions" ? [] : "x";
      const right = answer(state, save(target, part, value, editExpect(state, target, [part])), P2);
      assert.notEqual(right, "ok", `${target.t} ${part}`);
      assert.equal(right, answer(state, save(target, part, value, { [part]: hash }), P2), `${target.t} ${part}`);
    }
  });

  test("a page's bytes: what a save was made from takes nothing of its room", () => {
    const blocks = Array.from({ length: 9 }, (_, i) => block(String.fromCharCode(97 + i), "x".repeat(LIMITS.journalBlockChars)));
    const bare = (text: string) => ({ t: "journal.update", pageId: "page", patch: { blocks: [...blocks.slice(0, 8), block("i", text)] } });
    const room = LIMITS.journalPageBytes - serializedBytes(bare(""));
    const full = bare("x".repeat(room));
    if (room >= 0) {
      assert.ok(clientOpSchema.safeParse({ ...full, expect: { blocks: hash } }).success);
      assert.equal(clientOpSchema.safeParse({ ...bare("x".repeat(room + 1)), expect: { blocks: hash } }).success, false);
    } else assert.fail(`the page's own blocks take ${-room} bytes too many`);
  });
});
