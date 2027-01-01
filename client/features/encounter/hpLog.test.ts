import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { DM_LINE_BASE, MAX_LOG, takenBackLines } from "#shared/logRings.ts";
import { hpUndoRestore } from "#shared/reducer/hpUndo.ts";
import { projectArchivedLog, projectState } from "#shared/project.ts";
import { actor, apply, customMonster, DM, P1, room, token } from "#shared/testutil.ts";
import { canTakeBack, canUndoLogLine, fightHpLines } from "./hpLog.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { HpLog } = await import("./HpLog.tsx");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");

/** A confirmed `seq` above every line here, so each counts as the server's. */
const ALL = Number.POSITIVE_INFINITY;

function hurtGoblin(): RoomState {
  let state = room();
  state.tokens.gob = token("gob", { name: "Goblin", actor: { inline: actor({ hp: { cur: 7, max: 7, temp: 0 } }) } });
  state = apply(state, { t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "damage", amount: 1 } }, DM, 1);
  state = apply(state, { t: "encounter.start", entries: [{ id: "n1", tokenId: "gob", value: 10 }] }, DM, 2);
  state = apply(state, { t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "damage", amount: 2 } }, DM, 3);
  return apply(state, { t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "heal", amount: 1 } }, DM, 4);
}

describe("the combat log of HP changes", () => {
  test("FU39-ASTRA-02: the general log renders Undo from the current server retention", () => {
    const view = projectState(hurtGoblin(), DM, { sceneId: "s1" });
    const render = (hpUndoLogIds: string[] | undefined) => {
      const store = createStore(() => ({ roomId: "room", view: { ...view, meta: { ...view.meta, hpUndoLogIds } }, you: DM, sceneId: "s1" }));
      return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(LogPanel, { selectedTokenId: null, shown: true, close() {} }) }) }));
    };
    assert.match(render(view.meta.hpUndoLogIds), /Undo this change/);
    assert.doesNotMatch(render([]), /Undo this change/, "cached revert data cannot override an empty live retention list");
    assert.match(render(undefined), /Undo this change/, "an older server still supports Undo on its live lines");
  });

  test("FU39-ASTRA-02: one loaded archive page loses Undo as the live room drops the retained HP line", () => {
    let state = hurtGoblin();
    const heal = state.log.at(-1)!;
    state.log = [...state.log, ...Array.from({ length: LIMITS.dmLogLines }, (_, i): LogEntry => ({ id: `${10 + i}:${DM_LINE_BASE}`, at: heal.at, kind: "event", data: { type: "teleport", tokenId: "gob", past: "wall" } }))];
    const older = projectArchivedLog(state, [heal], DM, { sceneId: "s1" });
    let view = projectState(state, DM, { sceneId: "s1" });
    assert.ok(!view.log.some((line) => line.id === heal.id), "the retained line is outside the live tail");
    assert.equal(canUndoLogLine(view as RoomState, takenBackLines([...older, ...view.log]), older[0]!, view.meta.hpUndoLogIds ?? [], ALL), true);
    assert.ok(hpUndoRestore(state, heal.id).ok);
    for (let i = 0; i < MAX_LOG; i++) state = apply(state, { t: "log.chat", text: `next ${i}` }, DM, 1_000 + i);
    view = projectState(state, DM, { sceneId: "s1" });
    assert.equal(hpUndoRestore(state, heal.id).ok, false, "server retention expired");
    assert.equal(canUndoLogLine(view as RoomState, takenBackLines([...older, ...view.log]), older[0]!, view.meta.hpUndoLogIds ?? [], ALL), false, "the same cached page loses Undo without another fetch");
    assert.equal(older[0]!.id, heal.id, "the old line remains readable");
  });

  test("FU23A-OPUS-9b: an archived HP line still held by the server offers Undo after the DM ring cuts the live view", () => {
    const state = hurtGoblin();
    const heal = state.log.at(-1)!;
    state.log = [...state.log, ...Array.from({ length: LIMITS.dmLogLines }, (_, i): LogEntry => ({ id: `${10 + i}:${DM_LINE_BASE}`, at: heal.at, kind: "event", data: { type: "teleport", tokenId: "gob", past: "wall" } }))];
    const view = projectState(state, DM, { sceneId: "s1" });
    assert.ok(!view.log.some((e) => e.id === heal.id), "the ring cut the HP line from the DM's live log");
    const archived = projectArchivedLog(state, [heal], DM, { sceneId: "s1" })[0]!;
    assert.ok(hpUndoRestore(state, archived.id).ok, "the server can still take it back");
    assert.equal(canUndoLogLine(view as RoomState, takenBackLines(view.log), archived, view.meta.hpUndoLogIds ?? [], ALL), true);
    const dropped = { ...state, log: state.log.filter((e) => e.id !== heal.id) };
    const gone = projectArchivedLog(dropped, [heal], DM, { sceneId: "s1" })[0]!;
    assert.equal(canUndoLogLine(view as RoomState, takenBackLines(view.log), gone, view.meta.hpUndoLogIds ?? [], ALL), false, "an archive-only line offers no Undo");
    const taken: LogEntry = { id: "1000:0", at: heal.at, kind: "event", data: { type: "hp", change: "heal", back: true, of: heal.id } };
    const already = projectArchivedLog({ ...state, log: [...state.log, taken] }, [heal], DM, { sceneId: "s1" })[0]!;
    assert.equal(canUndoLogLine(view as RoomState, takenBackLines([]), already, view.meta.hpUndoLogIds ?? [], ALL), false, "a take-back outside the loaded page still prevents another");
  });
  test("a line whose change an Undo took back offers no Undo, live or on an archive page", () => {
    const state = hurtGoblin();
    const heal = state.log.at(-1)!;
    const offers = (from: RoomState) => {
      const view = projectState(from, DM, { sceneId: "s1" });
      // The archive holds a line as it was written.
      const older = projectArchivedLog(from, [heal], DM, { sceneId: "s1" });
      const live = view.log.find((line) => line.id === heal.id)!;
      return {
        listed: view.meta.hpUndoLogIds!.includes(heal.id),
        live: canUndoLogLine(view as RoomState, takenBackLines(view.log), live, [heal.id], ALL),
        archived: canUndoLogLine(view as RoomState, takenBackLines([]), older[0]!, [heal.id], ALL),
      };
    };
    assert.deepEqual(offers(state), { listed: true, live: true, archived: true });
    const undone = { ...state, log: state.log.map((line) => (line.id === heal.id ? ({ ...line, data: { ...line.data!, undone: true } } as LogEntry) : line)) };
    assert.deepEqual(offers(undone), { listed: false, live: false, archived: false });
  });
  test("FL3-ASTRA-01: a defense that stops the hit leaves a line without a take-back", () => {
    let state = room({
      monsters: { immune: customMonster("immune", { immunities: "Fire" }) },
      tokens: { gob: token("gob", { actor: { inline: actor({ monsterId: "immune" }) } }) },
    });
    state = apply(state, { t: "encounter.start", entries: [{ id: "n1", tokenId: "gob", value: 10 }] }, DM, 1);
    state = apply(state, { t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "damage", amount: 10, parts: [{ amount: 10, type: "fire" }] } }, DM, 2);
    const lines = fightHpLines(state.log);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.data.amount, 0);
    assert.equal(canTakeBack(state, takenBackLines(state.log), lines[0]!, ALL), false);
    assert.equal(hpUndoRestore(state, lines[0]!.entry.id).ok, false);
    for (const you of [DM, P1]) {
      const view = projectState(state, you, { sceneId: "s1" });
      const store = createStore(() => ({ view, you }));
      const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(HpLog, { all: false, onAll() {} }) }));
      assert.doesNotMatch(markup, /Undo this change|Immune|Resists/);
      assert.match(markup, you.role === "dm" ? /The DM applied 0 damage to [^<]+, 20\/20 left\./ : /The DM applied damage to [^<]+ \(Healthy\)\./);
    }
  });

  test("lists the fight's HP lines, newest first, and none from before it began", () => {
    const lines = fightHpLines(hurtGoblin().log);
    assert.deepEqual(lines.map((l) => [l.data.change, l.data.amount]), [["heal", 1], ["damage", 2]]);
  });

  test("offers the DM an undo only where it would apply", () => {
    let state = hurtGoblin();
    const [heal, hit] = fightHpLines(state.log);
    assert.equal(canTakeBack(state, takenBackLines(state.log), heal!, ALL), true);
    assert.equal(canTakeBack(state, takenBackLines(state.log), hit!, ALL), false, "the heal since changed the goblin");
    const built = hpUndoRestore(state, heal!.entry.id);
    assert.ok(built.ok);
    state = apply(state, { t: "sys.restore", entries: built.entries, from: "undo", deps: true, undid: heal!.entry.id }, DM, 5);
    const [back, ...rest] = fightHpLines(state.log);
    assert.equal(back!.data.back, true);
    assert.equal(canTakeBack(state, takenBackLines(state.log), back!, ALL), false, "a take-back is not taken back from the log");
    assert.equal(canTakeBack(state, takenBackLines(state.log), rest[0]!, ALL), false, "the heal was already taken back");
    assert.equal(canTakeBack(state, takenBackLines(state.log), rest[1]!, ALL), true, "now the hit can go");
    // A DM viewing another scene does not hold the token, and the server decides.
    const elsewhere = { ...state, tokens: {} };
    assert.equal(canTakeBack(elsewhere, takenBackLines(state.log), rest[1]!, ALL), true);
  });

  test("a change that an Undo took back stays in the DM's list and says so, whichever Undo it was, and a player's copy holds no mark (LP117-9)", () => {
    const before = hurtGoblin();
    const [heal] = fightHpLines(before.log);
    const built = hpUndoRestore(before, heal!.entry.id);
    assert.ok(built.ok);
    const restore = { t: "sys.restore", entries: built.entries, from: "undo", deps: true } as const;
    const lines = (state: RoomState, you: typeof DM | typeof P1) => {
      const store = createStore(() => ({ view: projectState(state, you, { sceneId: "s1" }), you }));
      const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(HpLog, { all: false, onAll() {} }) }));
      return [...markup.matchAll(/<li style="[^"]*color:([^"]*)">.*?<span[^>]*>([^<]*)<\/span>/g)].map(([, color, words]) => [color!.includes("muted") ? "muted" : "plain", words]);
    };
    const hit = ["plain", "The DM applied 2 damage to Goblin, 4/7 left."];
    const healed = "The DM healed Goblin for 1 HP, 5/7 now.";
    assert.deepEqual(lines(before, DM), [["plain", healed], hit]);
    const whole = apply(before, { ...restore, ops: [4] }, DM, 5);
    assert.deepEqual(lines(whole, DM), [["muted", `${healed} Undone.`], hit], "the top bar's Undo");
    assert.deepEqual(lines(apply(whole, { ...restore, entries: [], from: "redo", ops: [4] }, DM, 6), DM), [["plain", healed], hit], "and Redo brings it back");
    const one = apply(before, { ...restore, undid: heal!.entry.id, ops: [4] }, DM, 5);
    assert.deepEqual(lines(one, DM), [["muted", "The DM took back 1 HP of healing on Goblin, 4/7 now."], ["muted", `${healed} Undone.`], hit], "the line's own");
    assert.ok(lines(whole, P1).every(([color, words]) => color === "plain" && !words!.includes("Undone")));
  });

  test("a line this device predicted offers no Undo until its answer, in the tracker's HP log and in the Log panel", () => {
    const state = hurtGoblin();
    const [heal] = fightHpLines(state.log);
    assert.equal(heal!.entry.id.split(":")[0], "4");
    assert.equal(canTakeBack(state, takenBackLines(state.log), heal!, 3), false, "numbered above the confirmed seq");
    assert.equal(canTakeBack(state, takenBackLines(state.log), heal!, 4), true);
    const view = projectState(state, DM, { sceneId: "s1" });
    const markup = (seq: number, panel: "tracker" | "log") => {
      const store = createStore(() => ({ roomId: "room", view, you: DM, sceneId: "s1", seq, pending: [] }));
      const child = panel === "tracker" ? createElement(HpLog, { all: false, onAll() {} }) : createElement(LogPanel, { selectedTokenId: null, shown: true, close() {} });
      return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: child }) }));
    };
    for (const panel of ["tracker", "log"] as const) {
      assert.doesNotMatch(markup(3, panel), /Undo this change/, `${panel}: the predicted line`);
      assert.match(markup(4, panel), /Undo this change/, `${panel}: the confirmed line`);
    }
  });
});
