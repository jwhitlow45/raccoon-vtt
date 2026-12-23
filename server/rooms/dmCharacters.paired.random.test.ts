import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import type { Token } from "#shared/model.ts";
import { applyOp } from "#shared/reducer.ts";
import { DM, P1, actor, character, env, token } from "#shared/testutil.ts";
import { ZED, answerOf, asInline, nothingMet, play, roomsOf, type Finding, type TwinKind } from "./dmCharactersTesting.ts";

/*
 * What players are told of the DM's own characters, and of a party's
 * character whose token hides its name, held against rooms where it is
 * otherwise. Each pair of rooms takes the same seeded actions and differs
 * in one thing alone:
 *
 * - page: the page of a character that is the DM's own (its real name,
 *   picture, size and notes, and its HP past what its token shows),
 * - absent: whether that character exists at all, while no token of it is
 *   in view,
 * - inline: whether a token plays the character or is a creature of its own,
 * - which: which of two party characters a token with a hidden name plays,
 * - plain: whether such a token plays a party's character or is a creature
 *   of its own.
 *
 * After every action, each player's, the table display's and the DM's own
 * view as a player get the same frames, Log pages, exported Log, player
 * view file and answers in both, and may fetch the same pictures, but for
 * what the design lets differ (dmCharactersTesting.ts `common`). `one`
 * takes single rooms, and in every room each device's copy is held against
 * the rule itself.
 *
 * DM_CHARACTERS_RUNS sets how many runs each kind takes.
 */
const RUNS = Number(process.env.DM_CHARACTERS_RUNS ?? 8);
const STEPS = 80;

const PAIRS: Record<TwinKind | "one", string> = {
  page: "nothing on the page of the DM's own character reaches a player",
  absent: "nobody can tell that the DM's own character exists before a token of it is in view",
  inline: "a token of the DM's own character reads as a creature of its own does",
  which: "a token with a hidden name doesn't tell which party character it plays",
  plain: "a token with a hidden name doesn't tell that it plays a party character",
  one: "in any room, each device holds what the rule gives it and a fresh copy holds",
};

describe("what players are told of the DM's own characters and of hidden names", () => {
  const met = nothingMet();

  for (const [kind, holds] of Object.entries(PAIRS) as [TwinKind | "one", string][]) {
    test(holds, () => {
      const found: string[] = [];
      let count = 0;
      const say = (f: Finding) => {
        count++;
        if (found.length < 12) found.push(`seed ${f.seed}, step ${f.step} (${f.action}), ${f.device}: ${f.what}`);
      };
      for (let seed = 1; seed <= RUNS; seed++) play(kind, seed, STEPS, met, say);
      assert.equal(count, 0, `${count} differences or copies against the rule in ${RUNS} runs of ${kind}, the first:\n${found.join("\n")}`);
    });
  }

  test("the runs above took every action and met each kind of pair in view and out of view", () => {
    assert.deepEqual(Object.entries(met.actions).filter(([, n]) => n === 0).map(([name]) => name), [], "every action is taken");
    for (const kind of Object.keys(PAIRS)) {
      if (kind !== "absent") assert.ok((met.inView[kind] ?? 0) > 0, `${kind} is met in view`);
      for (const why of ["hidden by the DM", "on another map", "behind a wall, the fog or the dark"]) assert.ok((met.outOfView[`${kind}: ${why}`] ?? 0) > 0, `${kind} is met ${why}`);
    }
    assert.ok((met.endings.imported ?? 0) > 0 && (met.endings["all its steps"] ?? 0) > 0, "runs end by an import and without one");
  });

  test("a room at its limit of characters refuses a player's new one without saying how many it holds, one more than in a room with none of the DM's own", () => {
    const [full, less] = roomsOf("absent", 1).rooms as [ReturnType<typeof roomsOf>["rooms"][number], ReturnType<typeof roomsOf>["rooms"][number]];
    const missing = LIMITS.charactersPerRoom - Object.keys(full.characters).length;
    for (const state of [full, less]) for (let i = 0; i < missing; i++) state.characters[`more-${i}`] = character(`more-${i}`, { party: true, ownerIds: [] });
    const asks = (state: typeof full, who: typeof P1) => {
      const { id, name, size, actor: own } = character("mine", { name: "Mine", actor: actor({ dmNotes: "" }) });
      return answerOf(state, { who, op: { t: "character.create", character: { id, name, size, ownerIds: ["p1"], actor: own } } }, 5).said;
    };
    assert.equal(asks(full, P1), "quota: the room can't take another character");
    assert.equal(asks(less, P1), "ok", "the one refusal that may tell the two rooms apart");
    assert.equal(asks(less, DM), "ok");
  });

  test("a player's token joins a fight beside another token of its character as it does beside a creature of its own", () => {
    for (const whose of ["the DM's own", "an ally in disguise"] as const) {
      for (const visibility of ["all", "dm"] as const) {
        for (const hidden of [false, true]) {
          const played = structuredClone(roomsOf("page", 1).rooms[0]!);
          const plays: Partial<Token> = { kind: "pc", actor: { ref: "kor" }, ...(whose === "the DM's own" ? {} : { nameHidden: true }) };
          if (whose !== "the DM's own") played.characters.kor = { ...played.characters.kor!, party: true };
          played.tokens = { mine: token("mine", { ...plays, name: "Dock guard", ownerIds: ["zed"] }), other: token("other", { ...plays, name: "Hired sword", x: 5, visibility }) };
          const beside = structuredClone(played);
          beside.tokens.other = asInline(beside, beside.tokens.other!);
          const answers = [played, beside].map((state) => {
            const started = applyOp(state, { t: "encounter.start", entries: [{ id: "row-other", tokenId: "other", value: 1, hidden }] }, DM, env(5));
            assert.ok(started.ok);
            return answerOf(started.state, { who: ZED, op: { t: "encounter.add", entries: [{ id: "row-mine", tokenId: "mine" }] } }, 6).said;
          });
          assert.deepEqual(answers, ["ok", "ok"], `${whose}, ${visibility === "all" ? "seen" : "hidden"}, on a ${hidden ? "hidden" : "shown"} row`);
        }
      }
    }
  });
});
