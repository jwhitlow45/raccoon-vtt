import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import type { ActorTarget, Op } from "#shared/protocol.ts";
import { DM, P1, actor, character, entry, room, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import { createPreview } from "../dm/preview.ts";
import { NO_REST, RestController, restOutcomeText, restStep, type RestCard } from "./restCard.ts";

const MORGAN: ActorTarget = { characterId: "c1" };
const fight = (): NonNullable<RoomState["encounter"]> => ({ rev: 0, round: 1, activeEntryId: "r1", entries: [entry("r1", { tokenId: "morgan" })] });

/** P1's Morgan (c1) at 15 of 24 HP, on the token `morgan`, and a creature of theirs with no character. */
function table(overrides: Partial<RoomState> = {}): RoomState {
  return room({
    characters: { c1: character("c1", { name: "Morgan", ownerIds: ["p1"], classes: [{ id: "wizard", level: 3 }], actor: actor({ hp: { cur: 15, max: 24, temp: 0 } }) }) },
    tokens: {
      morgan: token("morgan", { kind: "pc", name: "Morgan's token", actor: { ref: "c1" } }),
      wolf: token("wolf", { name: "Wolf", ownerIds: ["p1"], actor: { inline: actor({ hp: { cur: 4, max: 11, temp: 0 } }) } }),
    },
    ...overrides,
  });
}

/** A member's page: its real store against a local server whose answers come when `deliver` is called, and the Rest card on it. */
function page(state: RoomState = table(), who: Viewer = P1, target: ActorTarget = MORGAN) {
  const clock = new FakeClock();
  const outbox = new FakeOutbox();
  const server = new LocalServer(structuredClone(state), who, "s1");
  const store = createRoomStore({ roomId: "R1", you: who, clock, random: () => 0.5, clientId: "c1" });
  store.setOutbox(outbox);
  const connect = () => store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom, sceneId: "s1" }));
  connect();
  const read = () => store.store.getState();
  let card: RestCard = NO_REST;
  const control = new RestController({ read, dispatch: (op, opts) => store.dispatch(op, opts), notify: (text, tone) => store.ui.notify(text, tone) }, (next) => (card = next));
  /** The ops sent since, out of the outbox. */
  const taken = () => {
    const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
    outbox.sent = [];
    return ops;
  };
  return {
    clock,
    outbox,
    server,
    store,
    control,
    connect,
    taken,
    card: () => card,
    choose: (kind: "short" | "long") => control.choose(target, kind),
    finish: (heal: number | null = null) => control.finish(target, heal),
    /** What the server answers to the ops sent since. */
    deliver() {
      for (const msg of server.batch(taken())) if (msg.t === "ev") store.applyEv(msg);
    },
    /** Someone else's op reaches this page. */
    external(op: Op, by: Viewer = DM) {
      const ev = server.external(op, by);
      assert.ok(ev, `${op.t} changes this page's copy`);
      store.applyEv(ev);
    },
    /** The server refuses the last op sent while the creature can still rest: it reads the op as none it knows. */
    refuse() {
      const { n } = taken().at(-1)!;
      for (const msg of server.batch([{ n, op: {} }])) if (msg.t === "ev") store.applyEv(msg);
    },
    toasts: () => read().toasts.map((t) => `${t.tone}: ${t.text}`),
  };
}

const LOST = "info: The connection dropped before the server answered, so Morgan's Short Rest may not have finished. Check Morgan's HP.";

describe("the card's steps", () => {
  const open: RestCard = { kind: "short", fromHp: 15, waiting: null, refused: null };
  test("going from Short to Long keeps the HP the card was opened at, and a card opened anew reads it again", () => {
    assert.deepEqual(restStep(open, { t: "choose", kind: "long", hp: 20 }), { ...open, kind: "long" });
    assert.deepEqual(restStep(NO_REST, { t: "choose", kind: "long", hp: 20 }), { ...open, kind: "long", fromHp: 20 });
  });

  test("while it waits, a choice, a Cancel and a second press change nothing, and only a block closes it", () => {
    const waits = restStep(open, { t: "sent", press: 1 });
    assert.equal(waits.waiting, 1);
    assert.equal(restStep(waits, { t: "choose", kind: "long", hp: 3 }), waits);
    assert.equal(restStep(waits, { t: "cancel" }), waits);
    assert.equal(restStep(waits, { t: "sent", press: 2 }), waits);
    assert.equal(restStep(waits, { t: "block" }), NO_REST);
  });

  test("a press that sent nothing leaves the card as it was, a refusal it held included", () => {
    const refused = { ...open, refused: "That op is not valid." };
    assert.deepEqual(restStep(restStep(refused, { t: "sent", press: 4 }), { t: "notSent", press: 4 }), refused);
  });

  test("an answer to another press changes nothing", () => {
    const waits = restStep(open, { t: "sent", press: 2 });
    for (const answer of ["taken", "refused", "unknown"] as const) {
      assert.equal(restStep(waits, { t: "answer", press: 1, answer, words: "x" }), waits);
      assert.equal(restStep(open, { t: "answer", press: 2, answer, words: "x" }), open);
    }
  });
});

describe("the result's words", () => {
  const short = { name: "Morgan", kind: "short" as const, fromHp: 15 };
  test("the HP now, and the HP before only where it rose", () => {
    assert.equal(restOutcomeText(short, "taken", { cur: 20, max: 24 }), "Morgan finished a Short Rest and is at 20/24 HP, up from 15.");
    assert.equal(restOutcomeText({ ...short, kind: "long" }, "taken", { cur: 24, max: 24 }), "Morgan finished a Long Rest and is at 24/24 HP, up from 15.");
    for (const cur of [15, 9]) assert.equal(restOutcomeText(short, "taken", { cur, max: 24 }), `Morgan finished a Short Rest and is at ${cur}/24 HP.`);
    assert.equal(restOutcomeText({ ...short, fromHp: null }, "taken", { cur: 20, max: 24 }), "Morgan finished a Short Rest and is at 20/24 HP.");
  });

  test("a copy with no exact HP names none", () => {
    assert.equal(restOutcomeText(short, "taken", null), "Morgan finished a Short Rest.");
  });
});

describe("Finish against the real store", () => {
  test("taken, it closes the card and tells the confirmed HP, once the server has answered and not before", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    assert.equal(p.store.store.getState().view!.characters.c1!.actor.hp!.cur, 20, "the page's own copy shows it at once");
    assert.equal(p.card().waiting !== null, true, "busy until the answer");
    assert.deepEqual(p.toasts(), []);
    p.deliver();
    assert.deepEqual(p.card(), NO_REST);
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 20/24 HP, up from 15."]);
  });

  test("a Long Rest, and one that raised no HP", () => {
    const p = page();
    p.choose("long");
    p.finish();
    p.deliver();
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Long Rest and is at 24/24 HP, up from 15."]);
    p.choose("short");
    p.finish();
    p.deliver();
    assert.equal(p.toasts()[1], "info: Morgan finished a Short Rest and is at 24/24 HP.");
  });

  test("dice spent in the card count: up from the confirmed HP before the first of them, through a switch to Long and back", () => {
    const p = page();
    p.choose("short");
    p.store.dispatch({ t: "actor.use", target: MORGAN, use: { kind: "hitDie", die: 6, heal: 4 } });
    p.deliver();
    p.choose("long");
    p.choose("short");
    p.finish();
    p.deliver();
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 19/24 HP, up from 15."]);
  });

  test("HP the server has not confirmed is not where the rest starts from", () => {
    const p = page();
    p.store.dispatch({ t: "actor.hp", target: MORGAN, change: { kind: "heal", amount: 3 } });
    p.choose("short");
    assert.equal(p.card().fromHp, 15);
  });

  test("nor what it says the rest came to", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.store.dispatch({ t: "actor.hp", target: MORGAN, change: { kind: "damage", amount: 2 } });
    for (const msg of p.server.batch(p.taken().slice(0, 1))) if (msg.t === "ev") p.store.applyEv(msg);
    assert.equal(p.store.store.getState().view!.characters.c1!.actor.hp!.cur, 18);
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 20/24 HP, up from 15."]);
  });

  test("by its token the character is named by its own name, and a creature with none by its token's label", () => {
    const p = page(table(), P1, { tokenId: "morgan" });
    p.choose("short");
    p.finish(1);
    p.deliver();
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 16/24 HP, up from 15."]);
    const state = table({ scenes: { s1: { ...room().scenes.s1!, numbers: { names: { Wolf: [1, 2] } } }, s2: room().scenes.s2! } });
    Object.assign(state.tokens.wolf!, { met: 1, number: 2 });
    const wolf = page(state, P1, { tokenId: "wolf" });
    wolf.choose("short");
    wolf.finish(3);
    wolf.deliver();
    assert.deepEqual(wolf.toasts(), ["info: Wolf 2 finished a Short Rest and is at 7/11 HP, up from 4."]);
  });

  test("refused with the card open, the server's words stay under it, the store says nothing, and Finish works again", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.refuse();
    assert.deepEqual(p.card(), { kind: "short", fromHp: 15, waiting: null, refused: "That op is not valid." });
    assert.deepEqual(p.toasts(), []);
    p.finish(5);
    p.deliver();
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 20/24 HP, up from 15."]);
  });

  test("lost to a reconnect whose snapshot settled it, it closes the card and says to check the HP", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.server.batch(p.taken());
    p.store.suspend();
    p.connect();
    assert.deepEqual(p.card(), NO_REST);
    assert.deepEqual(p.toasts(), [LOST]);
  });

  test("too old to send, it says the same and never that the rest failed", () => {
    const p = page();
    p.store.suspend();
    p.choose("short");
    p.finish(5);
    p.clock.advance(MAX_OP_AGE_MS + 1);
    p.store.prepareHello();
    assert.deepEqual(p.card(), NO_REST);
    assert.deepEqual(p.toasts(), [LOST, "info: 1 offline edit was too old to save."]);
  });

  test("with the card gone, taken, refused and lost are all told by a toast", () => {
    const told = (how: (p: ReturnType<typeof page>) => void) => {
      const p = page();
      p.choose("short");
      p.finish(5);
      p.control.block();
      how(p);
      assert.deepEqual(p.card(), NO_REST);
      return p.toasts();
    };
    assert.deepEqual(told((p) => p.deliver()), ["info: Morgan finished a Short Rest and is at 20/24 HP, up from 15."]);
    assert.deepEqual(told((p) => p.refuse()), ["error: That op is not valid."]);
    assert.deepEqual(
      told((p) => {
        p.server.batch(p.taken());
        p.store.suspend();
        p.connect();
      }),
      [LOST],
    );
  });

  test("a refusal about a fight that has just started is a toast, since the page closes the card with it", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    // The fight reaches the store first, and React has not drawn it yet when the answer comes.
    p.external({ t: "encounter.start", entries: [{ id: "r1", tokenId: "morgan", value: 12 }] });
    p.deliver();
    assert.deepEqual(p.card(), NO_REST);
    assert.deepEqual(p.toasts(), ["error: You can rest once the fight ends. The DM can rest your character before then."]);
  });

  test("so is one that comes as the creature drops to 0 HP", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.external({ t: "actor.hp", target: MORGAN, change: { kind: "damage", amount: 40 } });
    p.deliver();
    assert.deepEqual(p.card(), NO_REST);
    assert.equal(p.toasts().length, 1);
    assert.match(p.toasts()[0]!, /^error: /);
  });

  test("the DM's card stays through a fight", () => {
    const p = page(table({ encounter: fight() }), DM);
    p.choose("short");
    p.finish(5);
    p.refuse();
    assert.equal(p.card().refused, "That op is not valid.");
    p.finish(5);
    p.deliver();
    assert.deepEqual(p.toasts(), ["info: Morgan finished a Short Rest and is at 20/24 HP, up from 15."]);
  });

  test("an answer never touches a card opened since", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.control.block();
    p.choose("long");
    const open = p.card();
    p.refuse();
    assert.equal(p.card(), open);
    assert.deepEqual(p.toasts(), ["error: That op is not valid."]);
  });

  test("nor another creature's card on the same section, though the answered creature is down, gone or in a fight", () => {
    const changes: Op[] = [
      { t: "actor.hp", target: MORGAN, change: { kind: "damage", amount: 40 } },
      { t: "character.delete", characterId: "c1" },
      { t: "encounter.start", entries: [{ id: "r1", tokenId: "morgan", value: 12 }] },
    ];
    for (const change of changes) {
      const p = page();
      p.choose("short");
      p.finish(5);
      // The section draws the wolf next, and its rest is chosen.
      p.control.block();
      p.control.choose({ tokenId: "wolf" }, "long");
      const open = p.card();
      assert.equal(open.fromHp, 4);
      p.external(change);
      p.deliver();
      assert.equal(p.card(), open, `${change.t}: the wolf's card stays`);
      assert.equal(p.toasts().length, 1, "Morgan's answer is told");
      assert.match(p.toasts()[0]!, /^error: /);
    }
  });

  test("Finish pressed twice sends one op", () => {
    const p = page();
    p.choose("short");
    p.finish(5);
    p.finish(5);
    assert.equal(p.taken().length, 1);
  });

  test("a press the store cannot send leaves the card as it was, not busy, and Cancel works", (t) => {
    // The store logs the op it refuses to send.
    t.mock.method(console, "error", () => {});
    const p = page();
    p.choose("short");
    const before = p.card();
    p.finish(1e12);
    assert.deepEqual(p.card(), before);
    assert.deepEqual(p.toasts(), ["error: That change could not be sent."], "the store's words alone");
    assert.deepEqual(p.taken(), []);
    p.control.cancel();
    assert.deepEqual(p.card(), NO_REST);
  });

  test("in the view as a player the card stays usable too, and says nothing of its own", () => {
    const src = page();
    let refusals = 0;
    const preview = createPreview(src.store.store, "p1", { name: "Pat", onRefuse: () => refusals++ });
    try {
      let card: RestCard = NO_REST;
      const control = new RestController({ read: () => preview.store.getState(), dispatch: (op, opts) => preview.actions.dispatch(op, opts), notify: () => assert.fail("no words") }, (next) => (card = next));
      control.choose(MORGAN, "long");
      const before = card;
      control.finish(MORGAN, null);
      assert.equal(refusals, 1, "the preview's banner speaks");
      assert.deepEqual(card, { ...before, waiting: null });
      assert.equal(card.kind, "long");
      control.cancel();
      assert.equal(card, NO_REST);
    } finally {
      preview.dispose();
    }
  });
});
