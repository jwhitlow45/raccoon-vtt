import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { asked, canAnswer, checksRoom, ChecksTable, copiesOf } from "./checksTestutil.ts";
import type { LogEntry, LogEvent, RoomState, Viewer } from "./model.ts";
import { projectArchivedLog, projectState } from "./project.ts";
import { PREVIEW_IDS, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { canApply, CHECK_LEFT_LOG, type PermissionDeps } from "./permissions.ts";
import { DM, env, P1, P2 } from "./testutil.ts";

/** What each page is told of a Concentration save that waits (docs/design/design-v1-two-at-once.md 4). */

type CheckLine = Extract<LogEvent, { type: "concentration" }>;

/** The newest check's copy on a page opened now. */
function seen(state: RoomState, who: Viewer): CheckLine | undefined {
  const line = projectState(state, who, { sceneId: "s1" }).log.findLast((l) => l.data?.type === "concentration" && !l.data.ended);
  return line?.data as CheckLine | undefined;
}
const lend = (tokenId: string, ownerIds: string[]): Op => ({ t: "token.update", tokenId, patch: { ownerIds } }) as Op;

/** A table with one check, of the creature `id`. */
function hit(id = "wolf") {
  const t = new ChecksTable();
  t.hit(id);
  const check = t.checks()[0]!;
  return { t, check, who: () => asked(t.state, t.checks()[0]!) };
}

describe("a concentration save that waits", () => {
  test("is asked of whoever plays the creature by now, on a page opened after the hit too", () => {
    const { t, who } = hit();
    assert.deepEqual([who(), seen(t.state, DM)!.asks], [["dm"], "dm"]);
    t.do(lend("wolf", ["p1"]));
    assert.deepEqual([who(), seen(t.state, DM)!.asks], [["p1"], "pc"]);
    assert.equal(seen(t.state, P2)!.yours, undefined, "another player reads the line and is not asked");
    t.do(lend("wolf", []));
    assert.deepEqual(who(), ["dm"]);
    assert.deepEqual(hit("bree").who(), ["p1"]);
  });

  test("asks without its DC where its player could not read the damage as it happened", () => {
    const { t } = hit();
    t.do(lend("wolf", ["p1"]));
    assert.deepEqual([seen(t.state, P1)!.yours, seen(t.state, P1)!.dc, seen(t.state, DM)!.dc], [true, undefined, 10]);
    assert.equal(seen(hit("bree").t.state, P1)!.dc, 10);
  });

  test("closes for everybody once it is passed, and is asked again after that answer's Undo", () => {
    const { t, check, who } = hit("bree");
    t.do({ t: "actor.checkPass", check: check.id }, P1);
    assert.deepEqual([who(), seen(t.state, P1)], [[], { type: "concentration", dc: 10, characterId: "bree-c", gone: true }]);
    t.undo();
    assert.deepEqual(who(), ["p1"]);
    t.redo();
    assert.deepEqual(who(), []);
  });

  test("goes to the DM while the concentration is hidden from players, and back with it", () => {
    const { t, who } = hit("bree");
    const hide = (on: boolean) => t.do({ t: "actor.effect.update", target: { tokenId: "bree" }, effectId: "cb", patch: { hiddenFromPlayers: on } } as Op);
    hide(true);
    assert.deepEqual([who(), seen(t.state, P1)!.gone], [["dm"], true]);
    hide(false);
    assert.deepEqual([who(), seen(t.state, P1)!.gone], [["p1"], undefined]);
  });

  test("of a creature its player's own screen lacks is the DM's, though the player owns the token", () => {
    const { t, who } = hit();
    t.do(lend("wolf", ["p1"]));
    t.do({ t: "view.blackout", blackout: true });
    assert.deepEqual(who(), ["dm"]);
    t.do({ t: "view.blackout", blackout: false });
    assert.deepEqual(who(), ["p1"]);
  });

  test("of a disguised creature left behind on another map is the DM's while its character is nobody's, though the token's player reads the line", () => {
    const { t, who } = hit("thistle");
    t.do({ t: "character.update", characterId: "thistle-c", patch: { ownerIds: [] } } as Op);
    assert.deepEqual(who(), ["p2"], "by the token");
    t.do({ t: "room.setPlayerScene", sceneId: "s2" });
    assert.ok(seen(t.state, P2));
    assert.deepEqual(who(), ["dm"]);
  });

  test("follows a character given to a player who read of the damage as that of a creature, and falls to the DM where its new player did not", () => {
    const t = new ChecksTable();
    t.split();
    t.hit("mira");
    const check = t.checks()[0]!;
    const give = (...ownerIds: string[]) => t.do({ t: "character.update", characterId: "mira-c", patch: { ownerIds } } as Op);
    const copy = (id: string) => copiesOf(t.state, check).find((l) => l.to?.[0] === id)?.data;
    const who = () => [asked(t.state, check), canAnswer(t.state, check)];
    assert.deepEqual([copy("p1"), copy("p2")], [{ type: "concentration", tokenId: "mira", seen: true }, undefined], "p1 alone saw her, and is not told whose she is");
    assert.deepEqual(who(), [["dm"], []]);
    give("p1");
    assert.deepEqual(who(), [["p1"], ["p1"]]);
    assert.deepEqual([seen(t.state, DM)!.asks, seen(t.state, P1)!.yours], ["pc", true]);
    give("p2");
    assert.deepEqual(who(), [["dm"], []], "p2 has no line of it");
    give("p1", "p2");
    assert.deepEqual(who(), [["p1"], ["p1"]]);
    // Away from her, p1's line says nothing of a creature on their screen.
    t.do({ t: "room.setPlayerScene", sceneId: "s2" });
    assert.deepEqual(who(), [["dm"], []]);
    t.do({ t: "room.setPlayerScene", sceneId: "s1" });
    assert.deepEqual(who(), [["p1"], ["p1"]]);
    give();
    assert.deepEqual(who(), [["dm"], []]);
  });

  test("is not asked on a fresh page where it was asked before change format 80, since an answer may be missing there", () => {
    const old = applyOp(checksRoom(), { t: "actor.hp", target: { tokenId: "bree" }, change: { kind: "damage", amount: 1 } } as Op, DM, { ...env(2), opVersion: 79 });
    assert.ok(old.ok);
    assert.deepEqual([seen(old.state, P1)!.yours, seen(old.state, P1)!.gone, seen(old.state, DM)!.asks], [undefined, undefined, "pc"]);
    assert.ok(old.state.log.every((l) => l.parts?.check?.marked === undefined));
  });

  test("its mark and who is asked are in no line the room keeps, in no older page of the Log and on no table display", () => {
    const { t, check } = hit("bree");
    assert.ok(t.state.log.every((l) => !(l.data?.type === "concentration" && ("yours" in l.data || "gone" in l.data))));
    assert.deepEqual(copiesOf(t.state, check).map((l) => l.parts!.check), [{ on: ["cb"], marked: true }]);
    const page = (who: Viewer): LogEntry[] => projectArchivedLog(t.state, t.state.log, who, { sceneId: null }).filter((l) => l.id === check.id);
    assert.deepEqual(page(P1).map((l) => l.data), [{ type: "concentration", dc: 10, characterId: "bree-c" }]);
    for (const who of [P1, P2]) assert.equal(JSON.stringify(projectState(t.state, who, { sceneId: null })).includes("marked"), false, "a player is not told of the mark");
    for (const id of Object.values(PREVIEW_IDS)) assert.deepEqual(projectState(t.state, { memberId: id, role: "player" }, { sceneId: null }).log, []);
  });
});

describe("an answer that comes after its save has left the log", () => {
  const deps = { canUseAsset: () => true } as unknown as PermissionDeps;
  /** Every answer to the check of `id`'s line, each with what the room says of it. */
  const answers = (state: RoomState, who: Viewer, check: string, id = "bree") =>
    ([{ t: "actor.checkPass", check }, { t: "actor.effect.remove", target: { tokenId: id }, effectId: id === "bree" ? "cb" : "cw", check }, { t: "actor.outcome", plan: "p", check, targets: [{ target: { tokenId: id }, resist: true }] }] as Op[]).map((op) => {
      const d = canApply(op, who, state, deps);
      return d.ok ? "taken" : `${d.code}: ${d.message}`;
    });
  const LEFT = `invalid: ${CHECK_LEFT_LOG}`;

  test("is refused whichever it is, where each would be taken while the line is there", () => {
    const { t, check } = hit("bree");
    assert.deepEqual(answers(t.state, DM, check.id), ["taken", "taken", "taken"]);
    assert.deepEqual(answers(t.state, P1, check.id).slice(0, 2), ["taken", "taken"]);
    for (let i = 0; i < 200; i++) t.do({ t: "log.chat", text: "hm" } as Op);
    assert.equal(t.checks().length, 0);
    assert.deepEqual(answers(t.state, DM, check.id), [LEFT, LEFT, LEFT]);
    assert.deepEqual(answers(t.state, P1, check.id).slice(0, 2), [LEFT, LEFT]);
  });

  test("hears how the save was settled as far as its sender may know", () => {
    /** What Bree's player and the DM hear of a late Failed on her, and p2, who reads her HP, of one on their own creature that names her save. */
    const late = (how: (t: ChecksTable, check: string) => void) => {
      const { t, check } = hit("bree");
      how(t, check.id);
      const other = canApply({ t: "actor.effect.remove", target: { tokenId: "thistle" }, effectId: "ct", check: check.id }, P2, t.state, deps);
      return [answers(t.state, P1, check.id)[1], answers(t.state, DM, check.id)[1], other.ok ? "taken" : other.message];
    };
    const hide = (t: ChecksTable) => t.do({ t: "actor.effect.update", target: { tokenId: "bree" }, effectId: "cb", patch: { hiddenFromPlayers: true } } as Op);
    const pass = (t: ChecksTable, check: string) => t.do({ t: "actor.checkPass", check });
    const [undone, passed, ended, other] = ["invalid: The damage was undone.", "invalid: That save already passed.", "invalid: That concentration already ended.", "that save was for another concentration"];
    assert.deepEqual(late((t) => t.undo()), [undone, undone, other]);
    assert.deepEqual(late(pass), [passed, passed, other]);
    // To its player a concentration that the DM hid has ended, and the DM's answer since would say that it goes on.
    assert.deepEqual([late(hide)[0], late((t, check) => [hide(t), pass(t, check)])], [ended, [ended, passed, other]]);
  });

  test("and so is one to a line its sender can't read, in the same words", () => {
    const { t, check } = hit("shade");
    for (const line of [check.id, "9:9"]) assert.deepEqual(answers(t.state, P1, line).slice(0, 2), [LEFT, LEFT]);
  });
});
