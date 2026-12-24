import { place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test, type TestContext } from "node:test";
import { resolveDiceOp } from "#shared/dice/resolve.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { DM, P1, castAsk, castTable } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock } from "../../state/testing.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { BATCH_REMEMBERED_MS, useRollToasts } = await import("./useRollToasts.ts");
const { useCastAlerts } = await import("./cast/alerts.ts");

/*
 * What a player's device says as lines come into the log: the toast for
 * someone else's roll and the one as the DM ends the player's ask, over the
 * real store, whose own ops on their way borrow the ids the server gives
 * next.
 */

let leave = async () => {};
afterEach(() => leave());

/** Pat's device at a table with their ask open. What it sends reaches the server only at `deliver`. */
async function pats() {
  const table = castTable();
  table.casts = { ask1: castAsk("ask1") };
  const server = new LocalServer(table, P1, "s1");
  const store = createRoomStore({ roomId: "R1", you: P1, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  let waiting: { n: number; op: ClientOp }[] = [];
  store.setOutbox({ send: (m) => (m.t === "op" && waiting.push({ n: m.n, op: m.op as ClientOp }), true) });
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  applyTestHistory(store, hello.resumeFrom - 1);
  const toasts: string[] = [];
  const Alerts = () => (useRollToasts(false), useCastAlerts(), null);
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  root.render(createElement(RoomProvider, { store: store.store, actions: store as never, ui: { notify: (text: string) => void toasts.push(text) } as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Alerts) }) }));
  await settled();
  leave = async () => {
    leave = async () => {};
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
  };
  const theirs = async (op: Op) => {
    const ev = server.external(op, DM);
    assert.ok(ev, `${op.t} was taken`);
    store.applyEv(ev);
    await settled();
  };
  let rolls = 0;
  return {
    toasts,
    ids: () => store.store.getState().view!.log.map((e) => e.id),
    async writes(text: string) {
      assert.notEqual(store.dispatch({ t: "log.chat", text }), null);
      await settled();
    },
    async deliver() {
      const ops = waiting;
      waiting = [];
      for (const msg of server.batch(ops)) if (msg.t === "ev") store.applyEv(msg);
      await settled();
    },
    async dmRolls(label: string, tokenId?: string) {
      const asked = { t: "dice.roll", tag: `roll-${++rolls}`, to: "all", rolls: [{ formula: "1d20", label, ...(tokenId ? { creature: { tokenId } } : {}) }] } as never;
      const rolled = resolveDiceOp(asked, table, { draw: () => 0, batch: `b${rolls}` });
      assert.ok(rolled.ok);
      await theirs(rolled.op);
    },
    dmEnds: () => theirs({ t: "cast.close", castId: "ask1", end: "done" }),
    goblin: (visibility: "all" | "dm") => theirs({ t: "token.update", tokenId: "g1", patch: { visibility } } as never),
    pause: (blackout: boolean) => theirs({ t: "view.blackout", blackout } as never),
  };
}

describe("a line that takes the id a message of one's own had borrowed on its way", () => {
  test("someone else's roll still toasts, once", async () => {
    const p = await pats();
    await p.writes("On its way");
    const borrowed = p.ids().at(-1);
    await p.dmRolls("Stealth");
    assert.equal(p.ids().at(-2), borrowed, "the roll has the id now, and the message the next");
    assert.equal(p.toasts.length, 1);
    assert.match(p.toasts[0]!, /Stealth/);
    await p.deliver();
    await p.dmRolls("Arcana");
    assert.equal(p.toasts.length, 2);
    assert.match(p.toasts[1]!, /Arcana/);
  });

  test("the end of an ask still toasts, once", async () => {
    const p = await pats();
    await p.writes("One");
    await p.writes("Two");
    await p.dmEnds();
    await p.deliver();
    assert.deepEqual(p.toasts, ["The DM resolved Fireball."]);
  });
});

describe("a newest line that leaves the player's copy and comes back says nothing again", () => {
  const comesBack = async (t: TestContext, say: (p: Awaited<ReturnType<typeof pats>>) => Promise<void>, hide: (p: Awaited<ReturnType<typeof pats>>, on: boolean) => Promise<void>) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const p = await pats();
    await say(p);
    const newest = p.ids().at(-1)!;
    assert.equal(p.toasts.length, 1);
    await hide(p, true);
    assert.ok(!p.ids().includes(newest), "it is gone");
    // Longer than a batch that toasted is remembered.
    t.mock.timers.tick(BATCH_REMEMBERED_MS + 1);
    await hide(p, false);
    assert.ok(p.ids().includes(newest), "it is back");
    assert.equal(p.toasts.length, 1);
  };

  test("a roll of a creature hidden and shown", (t) => comesBack(t, (p) => p.dmRolls("Scimitar", "g1"), (p, on) => p.goblin(on ? "dm" : "all")));

  test("the end of an ask, over a pause", (t) => comesBack(t, (p) => p.dmEnds(), (p, on) => p.pause(on)));
});
