import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, character, DM, P1, room, token } from "#shared/testutil.ts";
import { endPages, roomPage } from "../../components/testing/roomPage.ts";

const { createElement } = await import("react");
const { dispatchRest, REST_TOGETHER_MS, restsHere, usePartyRestNews } = await import("./partyRestNews.ts");

/* The party's Long Rest as the real reducer writes it and the real projection hands it to a player's page. */

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => {
  endPages();
  mock.timers.reset();
});

/** Thistle, Bree and Thorn of the party, and a villain on the board who is hidden from players. */
function party(): RoomState {
  const hurt = actor({ hp: { cur: 3, max: 20, temp: 0 } });
  const s = room({ characters: Object.fromEntries(["Thistle", "Bree", "Thorn", "Strahd"].map((name) => [name, character(name, { name, ownerIds: name === "Thistle" ? ["p1"] : name === "Strahd" ? [] : ["p2"], actor: hurt })])) });
  s.tokens = { str: token("str", { name: "Strahd", visibility: "dm", actor: { ref: "Strahd" } }) };
  s.clock = { id: "k1", rev: 0, t: 0, shown: true, calendar: { kind: "days" } };
  return s;
}

/** A page that reads the rests, told of ops a room takes one batch at a time. */
async function table(you: Viewer, hidden = false) {
  let state = party();
  let seq = 10;
  const page = roomPage(state, you);
  function News() {
    usePartyRestNews(hidden);
    return null;
  }
  await page.draw(createElement(News));
  const told = () => page.store.store.getState().toasts.map((t) => t.text);
  return {
    told,
    store: page.store.store,
    takes: async (...ops: Op[]) => {
      for (const op of ops) {
        const r = applyOp(state, op, { memberId: "dm1", role: "dm" }, { seq: ++seq, at: "2027-01-01T00:00:00.000Z" } as never);
        assert.ok(r.ok, r.ok ? "" : r.message);
        state = { ...r.state, log: [...r.state.log, ...r.log.filter((line) => !r.state.log.some((e) => e.id === line.id))] };
      }
      await page.changes(state);
    },
    wait: (ms: number) => mock.timers.tick(ms),
  };
}

const rest = (characterId: string, kind: "long" | "short" = "long"): Op => ({ t: "actor.rest", target: { characterId }, kind, ...(kind === "short" ? { heal: 1 } : {}) });
const advance: Op = { t: "clock.advance", by: 8 * 3_600, why: "longRest" };

describe("a page as the DM finishes the party's Long Rest", () => {
  test("tells every other DM, once, with each character that rested", async () => {
    const t = await table(DM);
    await t.takes(advance, rest("Thistle"), rest("Strahd"), rest("Bree"));
    t.wait(10 * REST_TOGETHER_MS);
    assert.deepEqual(t.told(), ["3 characters finished a Long Rest."]);
  });

  test("tells the DM who finished it nothing more, and hears of the next one from a co-DM", async () => {
    const t = await table(DM);
    const own = restsHere(t.store, ["Thistle", "Bree", "Thorn"]);
    own.answered("Thorn", "refused");
    await t.takes(advance, rest("Thistle"));
    own.answered("Thistle", "taken");
    await t.takes(rest("Bree"));
    own.answered("Bree", "taken");
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), []);
    await t.takes(rest("Thistle"), rest("Bree"), rest("Thorn"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), ["3 characters finished a Long Rest."]);
  });

  test("tells a player whose character somebody else rested, alone too", async () => {
    const t = await table(P1);
    await t.takes(rest("Thistle"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), ["Thistle finished a Long Rest."]);
  });

  test("leaves a player's own rest to its own toast, and one refused or never sent hides nobody else's", async () => {
    const t = await table(P1);
    let answer: ((answer: "taken" | "refused") => void) | undefined;
    const send = dispatchRest(t.store, ((_op, opts) => ((answer = opts?.onAnswer as typeof answer), 1)) as Parameters<typeof dispatchRest>[1]);
    send(rest("Thistle") as never);
    await t.takes(rest("Thistle"));
    answer!("taken");
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), []);
    send(rest("Thistle") as never);
    answer!("refused");
    dispatchRest(t.store, () => null)(rest("Thistle") as never);
    await t.takes(rest("Thistle"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), ["Thistle finished a Long Rest."]);
  });

  test("says nothing to a player none of whose characters rested", async () => {
    const t = await table(P1);
    await t.takes(rest("Bree"), rest("Thorn"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), []);
  });

  test("says it once, in the DM's words, however the lines come in", async () => {
    const t = await table(P1);
    await t.takes(rest("Thistle"), rest("Bree"));
    t.wait(REST_TOGETHER_MS - 1);
    await t.takes(rest("Thorn"));
    t.wait(REST_TOGETHER_MS - 1);
    assert.deepEqual(t.told(), [], "not before the last of them is in");
    t.wait(1);
    assert.deepEqual(t.told(), ["3 characters finished a Long Rest."]);
    t.wait(10 * REST_TOGETHER_MS);
    await t.takes(rest("Thistle"), rest("Bree"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told().slice(1), ["2 characters finished a Long Rest."], "and the next night anew");
  });

  test("never counts or names a creature that player does not see resting", async () => {
    const t = await table(P1);
    await t.takes(rest("Thistle"), rest("Strahd"), rest("Bree"));
    t.wait(REST_TOGETHER_MS);
    assert.deepEqual(t.told(), ["2 characters finished a Long Rest."]);
    const alone = await table(P1);
    await alone.takes(advance, rest("Thistle"), rest("Strahd"));
    alone.wait(REST_TOGETHER_MS);
    assert.deepEqual(alone.told(), ["Thistle finished a Long Rest."], "a party of one rests with the clock");
  });

  test("stays silent for one rest of another's character or for a DM, Short Rests, and a page with the log on screen", async () => {
    for (const [what, you, hidden, ops] of [
      ["one rest of another's", P1, false, [rest("Bree")]],
      ["one rest, for a DM", DM, false, [rest("Thistle")]],
      ["Short Rests", P1, false, [rest("Thistle", "short"), rest("Bree", "short")]],
      ["a DM with the log on screen", DM, true, [rest("Thistle"), rest("Bree")]],
      ["the log on screen", P1, true, [rest("Thistle"), rest("Bree")]],
    ] as const) {
      const t = await table(you, hidden);
      await t.takes(...ops);
      t.wait(REST_TOGETHER_MS);
      assert.deepEqual(t.told(), [], what);
    }
  });
});
