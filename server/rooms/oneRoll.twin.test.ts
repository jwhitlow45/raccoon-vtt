import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { CRITICAL_SPENT } from "#shared/criticals.ts";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "#shared/landings.ts";
import type { Character, HpVisibility, LogEntry, RoomState, Token } from "#shared/model.ts";
import { oneRollTable } from "#shared/oneRollTestutil.ts";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { projectState } from "#shared/project.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor, chance, character, member, P1, pick, rng, token } from "#shared/testutil.ts";
import { bothAnswer, openTwins, same, together, type Answer } from "./limitsTwinTesting.ts";
import { each, liveIsFresh, Room, type Event, type Who } from "./numberingTesting.ts";
import { ScopeClient, until } from "./undoScopeTesting.ts";

/**
 * One roll lands once, through the room's actor
 * (docs/design/design-v1-one-roll-once.md 1.4): what a press hears, when its
 * batch closes, and two rooms that read alike to P1 and differ underneath,
 * which send P1 the same frames in the same order with the same numbers.
 */

const press = (roll: string, target: string, landed: string[] | null = []): Op => ({ t: "actor.hp", target: { tokenId: target }, change: { kind: "damage", amount: 1 }, roll, ...(landed ? { landed } : {}) }) as Op;
const dice = (tag: string, ...ids: (string | null)[]): Op => ({ t: "dice.roll", tag, to: "all", rolls: ids.map((id) => ({ formula: "1d8", ...(id === null ? {} : { creature: { tokenId: id } }) })) }) as Op;
const patch = (tokenId: string, over: object): Op => ({ t: "token.update", tokenId, patch: over }) as Op;

const diceLines = (state: RoomState) => state.log.filter((l) => l.data?.type === "dice" && l.copyOf === undefined);
const hpLines = (log: readonly LogEntry[]) => log.filter((l) => l.data?.type === "hp" && l.copyOf === undefined);
/** The id of the roll a member made last, as every room numbers it. */
const lastRoll = (room: Room) => diceLines(room.state).at(-1)!.id;

/** One room with a second DM's page beside the others. */
async function single(t: TestContext): Promise<Room> {
  const state = oneRollTable();
  state.members.dm2 = member("dm2", "dm");
  const room = new Room(t, "one", state);
  await room.load();
  return room;
}

async function rolled(room: Room, who: Who, op: Op): Promise<string> {
  await room.apply(who, op);
  return lastRoll(room);
}

/**
 * Members' ops that reach a room of 20 ms batches 2 ms apart within one
 * tick, and each one's answer. Null is an op the other room takes at that
 * moment and this one never hears of.
 */
async function inOneTick(room: Room, sends: readonly (readonly [Who, Op] | null)[]): Promise<Answer[]> {
  room.clock.now += 1_000;
  const ns = sends.map((send) => {
    room.clock.now += 2;
    if (!send) return null;
    const client = room.clients[send[0]];
    const n = ++client.n;
    void room.actor.op(client.conn, n, send[1]);
    return [client, n] as const;
  });
  // Past the tick, whose timer reads this clock.
  room.clock.now += 100;
  const answers: Answer[] = [];
  for (const sent of ns) {
    if (!sent) continue;
    const [client, n] = sent;
    const event = await until(() => events(client.sent, 0).find((e) => e.acks?.includes(n) || e.rejects?.some((r) => r.n === n)), `answer ${n}`);
    const refusal = event.rejects?.find((r) => r.n === n);
    answers.push(refusal ? { code: refusal.code, message: refusal.message } : "taken");
  }
  await room.settle();
  return answers;
}

/** A member's frames since `from` that hold changes or answers. */
const events = (sent: readonly unknown[], from: number): Event[] => sent.slice(from).filter((m): m is Event => (m as ServerMessage).t === "ev");
const carries = (e: Event, id: string) => e.changes.some((c) => c.key === `log:${id}`);

describe("two rooms that read alike to a player", () => {
  const hiddenHits: [string, (own: string, other: string) => [Op, Op | null]][] = [
    ["by the pressed roll or by another", (own, other) => [press(own, "shadow", null), press(other, "shadow", null)]],
    ["by the pressed roll or typed by hand", (own) => [press(own, "shadow", null), { t: "actor.hp", target: { tokenId: "shadow" }, change: { kind: "damage", amount: 1 } } as Op]],
    ["by the pressed roll, or none and a hidden note instead", (own) => [press(own, "shadow", null), patch("shadow", { notes: "n" })]],
    ["by the pressed roll, or nothing at all", (own) => [press(own, "shadow", null), null]],
  ];
  for (const [name, hits] of hiddenHits) {
    for (const beside of [[patch("g2", { rotation: 90 })], []]) {
      test(`a hidden creature's hit in the open batch, ${name}, ${beside.length > 0 ? "beside a change P1 sees" : "alone"}: the same frames, numbers and order`, async (t) => {
        const pair = await openTwins(t, oneRollTable(), oneRollTable(), {}, { batchMs: 20 });
        for (const [i, room] of pair.entries()) {
          const own = await rolled(room, "p1", dice("own", "morgan"));
          const other = await rolled(room, "p1", dice("other", "morgan", null));
          // A first hit, whose close notes whom the party met, which a room does once and not for this press.
          await room.apply("dm", press(own, "g3", null));
          const op = hits(own, other)[i] ?? null;
          const heard = await inOneTick(room, [...beside.map((b) => ["dm", b] as const), op && (["dm", op] as const), ["p1", press(own, "morgan")], ["p1", press(own, "g1")]]);
          assert.ok(heard.every((h) => h === "taken"), JSON.stringify(heard));
        }
        same(pair, name);
        for (const room of pair) liveIsFresh(room, "p1", name);
      });
    }
  }

  test("a roll with a hidden creature's die, and an attacker shown and hidden again inside one batch", async (t) => {
    const pair = await openTwins(t, oneRollTable(), oneRollTable());
    const rolls: [string, string][] = [];
    for (const [i, room] of pair.entries()) {
      const mixed = await rolled(room, "dm", dice("mixed", "sk1", ...(i === 1 ? ["shadow"] : [])));
      const sk2 = await rolled(room, "dm", dice("second", "sk2"));
      rolls.push([mixed, sk2]);
      await room.apply("dm", press(mixed, "morgan", []));
      await room.apply("dm", patch("sk2", { visibility: "dm" }));
      await together(room, [["dm", i === 1 ? patch("sk2", { visibility: "all" }) : patch("shadow", { notes: "1" })], ["dm", press(sk2, "morgan", [])], ["dm", i === 1 ? patch("sk2", { visibility: "dm" }) : patch("shadow", { notes: "2" })]]);
    }
    assert.deepEqual(rolls[0], rolls[1]);
    const [mixed, sk2] = rolls[0]!;
    assert.deepEqual(await bothAnswer(pair, "p1", press(mixed, "morgan"), "the mixed roll"), { code: "invalid", message: ALREADY_APPLIED });
    assert.deepEqual(await bothAnswer(pair, "p1", press(sk2, "morgan"), "a roll they no longer read"), { code: "invalid", message: ROLL_TOO_OLD });
    assert.equal(await bothAnswer(pair, "p1", press(mixed, "g1"), "a creature it did not land on"), "taken");
    same(pair, "all of it");
    await each(pair, (room) => room.reloadP1());
    same(pair, "after a reload");
  });
});

describe("a damage roll that spends an attack's critical hit", () => {
  const attack = (tag: string): Op => ({ t: "dice.roll", tag, to: "all", ac: 15, rolls: [{ formula: "1d20+5", label: "Longsword", creature: { tokenId: "morgan" } }] }) as Op;
  const damage = (tag: string, spends: string | null, to: "all" | "dm" = "all"): Op => ({ t: "dice.roll", tag, to, ...(spends === null ? {} : { spends }), rolls: [{ formula: "1d8+3", label: "Longsword critical damage", critical: true }] }) as Op;
  const spent = (room: Room) => diceLines(room.state).map((l) => (l.data?.type === "dice" ? l.data.spent : undefined));

  test("the DM spends a player's in secret, or rolls that damage for nothing of theirs: the same frames, numbers and answers", async (t) => {
    const pair = await openTwins(t, oneRollTable(), oneRollTable(), {}, { draw: (sides) => sides });
    let own = "";
    for (const [i, room] of pair.entries()) {
      own = await rolled(room, "p1", attack("own"));
      await room.apply("dm", damage("secret", i === 0 ? own : null, "dm"));
      await room.apply("dm", damage("open", null));
    }
    assert.deepEqual(pair.map((room) => spent(room).filter((x) => x !== undefined).length), [1, 0]);
    same(pair, "after the DM's");
    assert.equal(await bothAnswer(pair, "p1", damage("mine", own), "the player's own"), "taken");
    assert.deepEqual(await bothAnswer(pair, "p1", damage("again", own), "one more"), { code: "invalid", message: CRITICAL_SPENT });
    same(pair, "all of it");
    await each(pair, (room) => room.reloadP1());
    same(pair, "after a reload");
    for (const room of pair) liveIsFresh(room, "p1", "a reloaded page");
  });

  test("two of a player's pages at once: one rolls, the other is refused with nothing drawn, hears it again from its receipt, and spends the next one", async (t) => {
    let drawn = 0;
    const room = new Room(t, "one", oneRollTable(), { draw: (sides) => (drawn++, sides) });
    await room.load();
    const first = await rolled(room, "p1", attack("first"));
    const second = await rolled(room, "p1", attack("second"));
    drawn = 0;
    const refused = { code: "invalid", message: CRITICAL_SPENT };
    assert.deepEqual(await together(room, [["p1", damage("page-1", first)], ["p1", damage("page-2", first)]]), ["taken", refused]);
    assert.equal(drawn, 2, "the two d8s of one critical hit");
    assert.deepEqual(await together(room, [["p1", damage("page-2", first)], ["p1", damage("page-1", first)]]), [refused, "taken"], "sent again after a lost answer");
    assert.equal(diceLines(room.state).length, 3);
    assert.deepEqual(await together(room, [["p1", damage("page-2b", second)]]), ["taken"]);
    const batches = diceLines(room.state).map((l) => (l.data?.type === "dice" ? l.data.batch : undefined));
    assert.deepEqual(spent(room), [undefined, undefined, batches[0], batches[1]]);
    liveIsFresh(room, "p1", "after all of it");
  });
});

describe("a player's press closes the open batch first", () => {
  test("a hit in the open batch goes out before the answer, which then refuses, and a hit that hid again before it went out refuses nothing", async (t) => {
    const room = await single(t);
    const roll = await rolled(room, "dm", dice("first", "sk1"));
    const from = room.clients.p1.sent.length;
    const n = room.clients.p1.n + 1;
    assert.deepEqual(await together(room, [["dm", press(roll, "morgan")], ["p1", press(roll, "morgan")]]), ["taken", { code: "invalid", message: ALREADY_APPLIED }]);
    const hit = hpLines(room.state.log).at(-1)!.id;
    const got = events(room.clients.p1.sent, from);
    const shown = got.findIndex((e) => carries(e, hit));
    const answered = got.findIndex((e) => e.rejects?.some((r) => r.n === n));
    assert.ok(shown >= 0 && shown < answered, `the hit in frame ${shown}, the answer in ${answered}`);
    liveIsFresh(room, "p1", "after the refusal");

    const other = await rolled(room, "dm", dice("second", "sk2"));
    await room.apply("dm", patch("sk2", { visibility: "dm" }));
    const heard = await together(room, [["dm", patch("sk2", { visibility: "all" })], ["dm", press(other, "morgan")], ["p1", press(other, "morgan")], ["dm", patch("sk2", { visibility: "dm" })]]);
    assert.deepEqual(heard[2], { code: "invalid", message: ALREADY_APPLIED }, "shown as the press closed the batch, so they were told");
  });

  test("one that says nothing of its landings joins the open batch, as an older page's does", async (t) => {
    const room = await single(t);
    const roll = await rolled(room, "dm", dice("first", "sk1"));
    const from = room.clients.p1.sent.length;
    assert.deepEqual(await together(room, [["dm", press(roll, "morgan", null)], ["p1", press(roll, "morgan", null)]]), ["taken", "taken"]);
    assert.equal(events(room.clients.p1.sent, from).length, 1);
  });

  test("a DM's press joins it, and hears of the landing with its refusal", async (t) => {
    const room = await single(t);
    const roll = await rolled(room, "dm", dice("first", "sk1"));
    const from = room.clients.dm2.sent.length;
    const heard = await together(room, [["dm", press(roll, "g1")], ["dm2", press(roll, "g1")]]);
    assert.deepEqual(heard, ["taken", { code: "invalid", message: ALREADY_APPLIED }]);
    const got = events(room.clients.dm2.sent, from);
    assert.equal(got.length, 1);
    assert.ok(carries(got[0]!, hpLines(room.state.log).at(-1)!.id));
  });

  test("a fault in the close is not the press's: it is not refused, its socket closes, and its page sends it again", async (t) => {
    const room = await single(t);
    let armed = false;
    const clear = globalThis.clearTimeout;
    t.mock.method(globalThis, "clearTimeout", (timer: NodeJS.Timeout) => {
      if (armed && new Error("").stack!.includes("commitNow")) {
        armed = false;
        throw new Error("the close failed");
      }
      clear(timer);
    });
    const roll = await rolled(room, "dm", dice("first", "sk1"));
    const { p1, dm } = room.clients;
    const from = p1.sent.length;
    armed = true;
    void room.actor.op(dm.conn, ++dm.n, press(roll, "g2"));
    void room.actor.op(p1.conn, ++p1.n, press(roll, "morgan"));
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(armed, false, "the close was met");
    assert.equal(events(p1.sent, from).some((e) => e.rejects?.some((r) => r.n === p1.n)), false);
    assert.equal(p1.conn.closed, true);
  });
});

describe("a group save whose roll had landed", () => {
  test("is refused whole, with the lines it met to a page of this build alone, no history and no change, and a resend hears the words alone", async (t) => {
    const room = await single(t);
    const { dm, dm2 } = room.clients;
    const page = await ScopeClient.open(room.actor, room.member("dm2"), "dm", undefined, true, true);
    const roll = await rolled(room, "dm", dice("breath", null));
    await room.apply("dm", press(roll, "g1"));
    const hit = hpLines(room.state.log).at(-1)!.id;
    await room.apply("dm", { t: "roll.ask", reason: "savePage", request: { id: "ask-1", test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ tokenId: "morgan" }] } } as Op);
    const save = (plan: string, landed: string[], ...ids: string[]) => ({ t: "actor.outcome", plan, roll, landed, closes: ["ask-1"], targets: ids.map((id) => ({ target: { tokenId: id }, amount: 1 })) }) as Op;
    const before = JSON.stringify(room.state);
    const depth = dm.history().play.undo.depth;
    const refusal = async (client: ScopeClient, op: Op) => (await client.send(op)).rejects?.find((r) => r.n === client.n);
    const first = save("plan-1", [], "g1", "g2");
    assert.deepEqual(await refusal(page, first), { n: page.n, code: "invalid", message: ALREADY_APPLIED, ids: [hit] });
    assert.deepEqual(await refusal(page, first), { n: page.n, code: "invalid", message: ALREADY_APPLIED }, "from its receipt");
    assert.deepEqual(await refusal(dm, save("plan-2", [], "g1", "g2")), { n: dm.n, code: "invalid", message: ALREADY_APPLIED }, "an older page's frame takes no ids");
    assert.equal(JSON.stringify(room.state), before);
    assert.ok(room.state.rolls["ask-1"], "its request stays open");
    assert.equal(dm.history().play.undo.depth, depth);
    assert.equal((await page.send(save("plan-3", [hit], "g1", "g2"))).rejects, undefined, "the go-ahead lands for all");
    assert.equal(room.state.rolls["ask-1"], undefined, "and closes it");
    assert.equal(hpLines(room.state.log).length, 3);
    assert.ok(dm2.sent.length > 0);
  });

  test("a go-ahead for one creature while a hit on another is on its way names the other", async (t) => {
    const room = await single(t);
    const page = await ScopeClient.open(room.actor, room.member("dm2"), "dm", undefined, true, true);
    const roll = await rolled(room, "dm", dice("breath", null));
    await room.apply("dm", press(roll, "g1"));
    const told = hpLines(room.state.log).at(-1)!.id;
    await room.apply("dm", press(roll, "g2"));
    const late = hpLines(room.state.log).at(-1)!.id;
    const event = await page.send({ t: "actor.outcome", plan: "plan-1", roll, landed: [told], targets: ["g1", "g2"].map((id) => ({ target: { tokenId: id }, amount: 1 })) });
    assert.deepEqual(event.rejects?.map((r) => r.ids), [[late]]);
  });
});

describe("a gesture over two tokens", () => {
  test("of one character, a disguise between them, or of two characters: the same answers as it goes, creature by creature", async (t) => {
    const mask = (id: string, x: number, ref: string) => token(id, { kind: "npc", name: "Cloaked figure", x, y: 9, nameHidden: true, hpVisibility: "hidden", actor: { ref } });
    // Two creatures of the DM's that a player reads as tokens alone, which are one character in the second room.
    const [a, b] = (["c2", "c1"] as const).map((second) => {
      const state = oneRollTable();
      for (const id of ["c1", "c2"]) state.characters[id] = character(id, { name: "Spy", ownerIds: [] });
      state.tokens.a = mask("a", 9, "c1");
      state.tokens.b = mask("b", 11, second);
      return state;
    }) as [RoomState, RoomState];
    const pair = await openTwins(t, a, b);
    const roll = await rolled(pair[0], "p1", dice("own", "morgan"));
    await rolled(pair[1], "p1", dice("own", "morgan"));
    for (const room of pair) {
      const client = room.clients.p1;
      room.clock.now += 1_000;
      const heard = [];
      for (const id of ["a", "b"]) heard.push((await client.send(press(roll, id), "gesture-1")).rejects?.map((r) => r.message) ?? "taken");
      assert.deepEqual(heard, ["taken", "taken"], room.name);
    }
    // A gesture's second token is taken without a word where the first reached its creature, but not one the sender knows was hit.
    await each(pair, (room) => rolled(room, "p1", dice("again", "morgan")));
    const again = lastRoll(pair[0]);
    await each(pair, (room) => room.apply("dm", press(again, "b")));
    for (const room of pair) {
      const heard = [];
      for (const id of ["a", "b"]) heard.push((await room.clients.p1.send(press(again, id), "gesture-2")).rejects?.map((r) => r.message) ?? "taken");
      assert.deepEqual(heard, ["taken", [ALREADY_APPLIED]], room.name);
    }
    for (const id of ["a", "b"]) {
      const answers = [];
      for (const room of pair) answers.push((await room.clients.p1.send(press(roll, id))).rejects?.map((r) => r.message) ?? "taken");
      // The second room wrote one line for the two, which names the first, as P1 already reads in their log.
      assert.deepEqual(answers[0], [ALREADY_APPLIED], id);
    }
  });
});

/** Whether a page was told more of any op of its own than that it was taken or refused. */
const toldMore = (sent: readonly unknown[]) => events(sent, 0).some((e) => e.ackDetails !== undefined);

describe("an answer to a player's HP change, where the creature's HP is its own or a character's they are not told of (A123-01)", () => {
  const HP = { cur: 9, max: 10, temp: 0 };
  /** The same goblin twice: with HP of its own, and played by a character. `over` is what hides the character from P1. */
  function apart(hpVisibility: HpVisibility, over: Partial<Character>, shown: Partial<Token>): [RoomState, RoomState] {
    const [own, played] = [oneRollTable(), oneRollTable()];
    const goblin = { ...own.tokens.g1!, ...shown, hpVisibility };
    own.tokens.g1 = { ...goblin, actor: { inline: actor({ hp: HP }) } };
    played.tokens.g1 = { ...goblin, actor: { ref: "spy" } };
    played.characters.spy = character("spy", { name: "Korvath", ownerIds: [], actor: actor({ hp: HP }), ...over });
    // A character of the party's reads to the table by its name alone while a token of it hides one, so both rooms have it and a figure that is it.
    if (over.party) for (const state of [own, played]) {
      state.characters.spy = structuredClone(played.characters.spy!);
      state.tokens.figure = token("figure", { kind: "pc", x: 9, y: 9, nameHidden: true, hpVisibility: "hidden", actor: { ref: "spy" } });
    }
    return [own, played];
  }

  const hidden: [string, Partial<Character>, Partial<Token>][] = [
    ["the DM's own character", {}, {}],
    ["one of the party's under a hidden name", { party: true }, { nameHidden: true, publicName: "Hooded figure", fogExempt: true }],
  ];
  for (const [who, over, shown] of hidden) {
    for (const hpVisibility of ["exact", "bar", "label", "hidden"] as const) {
      test(`${who}, its HP read as ${hpVisibility}: the same frames and answers, byte for byte`, async (t) => {
        const pair = await openTwins(t, ...apart(hpVisibility, over, shown), over.party ? {} : { b: ["spy"] });
        for (const room of pair) {
          const page = await ScopeClient.open(room.actor, room.member("p1"), "player", undefined, true);
          room.clients.p1 = page;
          room.pages.push({ label: "p1, which asks what its ops changed", sent: page.sent, read: 0 });
          // Up to full, at full, down again, and past half.
          for (const [kind, amount] of [["heal", 1], ["heal", 5], ["damage", 1], ["damage", 4], ["heal", 2]] as const) {
            await room.apply("p1", { t: "actor.hp", target: { tokenId: "g1" }, change: { kind, amount } } as Op);
          }
          assert.equal(toldMore(page.sent), false);
        }
        same(pair, hpVisibility);
      });
    }
  }
});

describe("an answer to a player's HP change beside other ops in its batch tells no more than the frame (A123-06, D-270101-040)", () => {
  const heal = (amount: number): Op => ({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "heal", amount } });
  const hit = (amount: number): Op => ({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount } });
  const shows = (hpVisibility: HpVisibility): Op => patch("g1", { hpVisibility });
  /** Two rooms whose goblin has these HP of 100, with P1's page asking what its ops changed. */
  async function pairOf(t: TestContext, hp: readonly [number, number], hpVisibility: HpVisibility) {
    const [a, b] = hp.map((cur) => {
      const state = oneRollTable();
      state.tokens.g1 = { ...state.tokens.g1!, hpVisibility, actor: { inline: actor({ hp: { cur, max: 100, temp: 0 } }) } };
      return state;
    }) as [RoomState, RoomState];
    const pair = await openTwins(t, a, b);
    for (const room of pair) {
      room.clients.p1 = await ScopeClient.open(room.actor, room.member("p1"), "player", undefined, true);
      room.pages.push({ label: "p1, which asks what its ops changed", sent: room.clients.p1.sent, read: 0 });
    }
    return pair;
  }

  const cases: [string, [number, number], HpVisibility, (readonly [Who, Op])[]][] = [
    ["a bar that the room between them rounds over a step", [71, 72], "bar", [["p1", heal(1)], ["dm", hit(1)]]],
    ["exact HP shown and hidden again", [100, 99], "bar", [["dm", shows("exact")], ["p1", heal(1)], ["dm", shows("bar")]]],
    ["exact HP hidden after it", [100, 100], "exact", [["p1", heal(1)], ["dm", shows("bar")]]],
    ["exact HP shown after it", [100, 100], "bar", [["p1", heal(1)], ["dm", shows("exact")]]],
  ];
  for (const [name, hp, hpVisibility, sends] of cases) {
    test(name, async (t) => {
      const pair = await pairOf(t, hp, hpVisibility);
      const from = pair.map((room) => events(room.clients.p1.sent, 0).length);
      await each(pair, (room) => together(room, sends));
      assert.deepEqual(pair.map((room, i) => events(room.clients.p1.sent, 0).length - from[i]!), [1, 1], "the case under test: one frame for all");
      assert.ok(pair.every((room) => !toldMore(room.clients.p1.sent)));
      same(pair, name);
    });
  }

  test("random batches of a DM and P1 over goblins with different HP, wherever P1's copies end up alike: the same frames, byte for byte", async (t) => {
    const r = rng(40);
    let apart = 0;
    for (const hp of [[71, 72], [99, 100], [33, 34]] as const) {
      const pair = await pairOf(t, hp, "bar");
      for (let round = 0; round < 60; round++) {
        const sends = Array.from({ length: 2 + Math.floor(r() * 3) }, (): readonly [Who, Op] => {
          if (chance(r, 0.45)) return ["p1", chance(r, 0.6) ? heal(1 + Math.floor(r() * 3)) : hit(1)];
          return ["dm", pick(r, [hit(1 + Math.floor(r() * 3)), heal(1 + Math.floor(r() * 3)), shows("exact"), shows("bar"), shows("label")])];
        });
        if (!sends.some(([who]) => who === "p1")) continue;
        // What P1 would read of each room once the batch is through.
        const ends = pair.map((room) => {
          const copies = [room.state];
          for (const [who, op] of sends) {
            const done = applyOp(copies.at(-1)!, op, room.clients[who].conn.viewer, { seq: 900_000 + copies.length, at: new Date(0).toISOString() });
            assert.ok(done.ok);
            copies.push(done.state);
          }
          return copies.map((state) => JSON.stringify(projectState(state, P1, { sceneId: "s1" })));
        }) as [string[], string[]];
        if (ends[0].at(-1) !== ends[1].at(-1)) continue;
        if (ends[0].some((copy, i) => copy !== ends[1][i])) apart++;
        await each(pair, (room) => together(room, sends));
        same(pair, `${hp.join(" and ")}, round ${round}: ${JSON.stringify(sends)}`);
      }
    }
    assert.ok(apart >= 5, `P1 would have read the two rooms apart between two ops ${apart} times`);
  });
});
