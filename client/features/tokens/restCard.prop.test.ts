import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, chance, character, entry, int, pick, rng, room } from "#shared/testutil.ts";
import type { OnAnswer, RoomView } from "../../state/types.ts";
import { fightStopsRest, NO_REST, RestController, type RestCard, type RestKind } from "./restCard.ts";

/**
 * Random sequences on one Rest section that draws Morgan and Bree by turns:
 * rests chosen and cancelled, fights that come and go, creatures that fall
 * to 0 HP, are removed and come back, the section closed and opened again,
 * and Finish presses whose answers come in any order, before or after React
 * has drawn the change that came with them. The invariants are D-261222-326,
 * 327 and 338's:
 *
 * - a card sends nothing while it waits, and waits only on a press of its
 *   own that was sent and is not answered,
 * - an answer changes only the card of its own press, whatever became of
 *   the creature it is about,
 * - a player's card never shows with a fight in their copy,
 * - every press that was sent is told once, by a toast or by the line under
 *   the card that still shows it, and one that was not sent never is,
 * - "up from" names the confirmed HP the card was opened at, a switch
 *   between the rests included, and only where the HP now is above it.
 */

const NAMES = { c1: "Morgan", c2: "Bree" } as const;
type Who = keyof typeof NAMES;

/** One Finish that was sent: the controller and the card it was pressed on, waiting, and what its words must read. */
type Press = { control: RestController; who: Who; kind: RestKind; from: number; answer: OnAnswer; card: RestCard };

function run(seed: number, role: "dm" | "player", coverage: Set<string>): void {
  const r = rng(seed);
  const make = (who: Who) => character(who, { name: NAMES[who], ownerIds: ["p1"], actor: actor({ hp: { cur: 10, max: 24, temp: 0 } }) });
  const s = room({ characters: { c1: make("c1"), c2: make("c2") } });
  /** The creature the section draws. */
  let at: Who = "c1";
  let fight = false;
  /** A creature's HP, and null once it is removed. */
  const hpOf = (who: Who): number | null => s.characters[who]?.actor.hp?.cur ?? null;
  const setHp = (who: Who, cur: number) => {
    const c = s.characters[who];
    if (c) s.characters[who] = { ...c, actor: { ...c.actor, hp: { cur, max: 24, temp: 0 }, life: cur > 0 ? "alive" : "dying" } };
  };
  const read = () => ({ view: { ...s, encounter: fight ? { rev: 0, round: 1, activeEntryId: null, entries: [entry("r1")] } : null }, confirmed: s, you: { memberId: role === "dm" ? "dm1" : "p1", role } }) as unknown as RoomView;

  const told: { text: string; tone: string }[] = [];
  const pending: Press[] = [];
  let dispatched = 0;
  /** What the next dispatch does: sends, sends nothing, or answers before it returns. */
  let next: "sent" | "null" | "sync" = "sent";
  let n = 0;
  let control: RestController;
  /** The section as React last drew it: whether it is on the page, and its card. */
  let drawn: { card: RestCard } | null = null;
  /** The confirmed HP the open card was opened at, kept beside the card's own. */
  let from: number | null = null;

  const open = () => {
    const shown = { card: NO_REST };
    control = new RestController(
      {
        read,
        dispatch: (_op, opts) => {
          dispatched++;
          if (next === "null") return null;
          if (next === "sync") opts!.onAnswer!("unknown");
          else pending.push({ control, who: at, kind: control.card.kind!, from: from!, answer: opts!.onAnswer!, card: control.card });
          return ++n;
        },
        notify: (text, tone) => told.push({ text, tone }),
      },
      (card) => (shown.card = card),
    );
    drawn = shown;
  };
  const stopped = (who: Who) => fightStopsRest(read()) || (hpOf(who) ?? 0) < 1;
  const closed = () => stopped(at);
  /** React draws: a card whose rest cannot be chosen any more closes, as RestSection's effect has it. */
  const draw = () => {
    if (drawn && closed()) control.block();
    if (control.card.kind === null) from = null;
  };
  /** The card on the screen. */
  const showing = (): RestCard => (drawn === null || closed() ? NO_REST : drawn.card);

  const answer = (press: Press, how: "taken" | "refused" | "unknown") => {
    if (how === "taken" && press.kind === "long") setHp(press.who, 24);
    const cur = hpOf(press.who);
    const name = NAMES[press.who];
    const others = press.control.card;
    const mine = others.waiting !== null && others === press.card;
    const before = told.length;
    const stays = mine && press.control === control && drawn !== null && !closed();
    press.answer(how, how === "refused" ? { code: "invalid", message: `no ${n}`, text: `Not saved. No ${n}.` } : undefined);
    const toasts = told.slice(before);
    const after = press.control.card;
    if (!mine) {
      assert.equal(after, others, "an answer changes only the card of its own press");
      if (press.control === control && press.who !== at && after.kind !== null && stopped(press.who)) coverage.add("another creature's card, with the answered one stopped");
    }
    if (how === "refused" && stays) {
      assert.deepEqual(toasts, [], "the line under the card tells it");
      assert.deepEqual(after, { ...others, waiting: null, refused: `No ${n}.` });
      coverage.add("line");
      return;
    }
    assert.equal(toasts.length, 1, "told once, by a toast");
    const { text, tone } = toasts[0]!;
    if (how === "refused") {
      assert.deepEqual(toasts[0], { text: `No ${n}.`, tone: "error" });
      coverage.add("refusal toast");
      return;
    }
    assert.equal(tone, "info");
    const words = press.kind === "short" ? "Short Rest" : "Long Rest";
    if (how === "unknown") assert.equal(text, `The connection dropped before the server answered, so ${name}'s ${words} may not have finished. Check ${name}'s HP.`);
    else if (cur === null) assert.equal(text, `${name} finished a ${words}.`);
    else assert.equal(text, `${name} finished a ${words} and is at ${cur}/24 HP${cur > press.from ? `, up from ${press.from}` : ""}.`);
    coverage.add(how === "taken" ? (cur === null ? "gone" : cur > press.from ? "up from" : "no rise") : "unknown");
    if (mine) assert.equal(after, NO_REST, "its card closes");
    if (!mine) coverage.add("answer with no card of its own");
  };

  open();
  for (let step = 0; step < 60; step++) {
    const toldBefore = told.length;
    const roll = int(r, 0, 10);
    if (drawn && roll <= 2 && !closed()) {
      const kind = pick(r, ["short", "long"] as const);
      const was = control!.card;
      control!.choose({ characterId: at }, kind);
      if (was.waiting !== null) assert.equal(control!.card, was, "no choice while it waits");
      else {
        if (was.kind === null) from = hpOf(at);
        else if (was.kind !== kind) coverage.add("switch");
        assert.equal(control!.card.kind, kind);
        assert.equal(control!.card.fromHp, from, "from the HP it was opened at");
      }
    } else if (drawn && roll === 3) {
      const was = control!.card;
      control!.cancel();
      assert.equal(control!.card, was.waiting !== null ? was : NO_REST);
    } else if (drawn && roll <= 5 && showing().kind !== null) {
      const was = control!.card;
      const sent = dispatched;
      next = pick(r, ["sent", "sent", "sent", "null", "sync"] as const);
      control!.finish({ characterId: at }, null);
      if (was.waiting !== null) {
        assert.equal(dispatched, sent, "nothing goes while it waits");
        assert.equal(control!.card, was);
        coverage.add("second press");
      } else {
        assert.equal(dispatched, sent + 1, "one op for a press");
        if (next === "sent") assert.notEqual(control!.card.waiting, null);
        if (next === "null") {
          assert.deepEqual(control!.card, was, "as it was before a press that sent nothing");
          assert.equal(told.length, toldBefore);
          coverage.add("not sent");
        }
        if (next === "sync") {
          assert.equal(control!.card, NO_REST);
          assert.equal(told.length, toldBefore + 1);
          coverage.add("answered inside the dispatch");
        }
      }
      next = "sent";
    } else if (roll === 6) {
      // A fight, a hit or a heal arrives, or a creature goes or comes back.
      const who = pick(r, ["c1", "c2"] as const);
      if (chance(r, 0.4)) fight = !fight;
      else if (!s.characters[who]) s.characters[who] = make(who);
      else if (chance(r, 0.15)) delete s.characters[who];
      else setHp(who, chance(r, 0.2) ? 0 : int(r, 1, 24));
    } else if (roll === 7 && chance(r, 0.5)) {
      if (drawn) {
        control!.block();
        drawn = null;
        from = null;
      } else open();
    } else if (drawn && roll === 8 && chance(r, 0.5)) {
      // The section draws the other creature, and its card goes with the one before, as RestSection's effect has it.
      control!.block();
      from = null;
      at = at === "c1" ? "c2" : "c1";
    } else if (pending.length > 0) {
      const [press] = pending.splice(int(r, 0, pending.length - 1), 1);
      // The answer may come in one commit with a change React has not drawn.
      if (chance(r, 0.2)) {
        fight = !fight;
        coverage.add("with a change not drawn yet");
      }
      answer(press!, pick(r, ["taken", "refused", "unknown"] as const));
    }
    draw();
    if (role === "player" && fight) assert.equal(showing().kind, null, "no player's card shows in a fight");
    const { waiting } = control!.card;
    assert.equal(waiting !== null, pending.some((p) => p.control === control && p.card === control!.card), "it waits only on its own press, sent and not answered");
  }
  for (const press of pending.splice(0)) answer(press, "unknown");
}

test("a Rest card and its presses through random sequences (D-261222-326, 327, 338)", () => {
  const coverage = new Set<string>();
  for (let seed = 1; seed <= 2000; seed++) run(seed, seed % 3 === 0 ? "dm" : "player", coverage);
  assert.deepEqual([...coverage].sort(), ["another creature's card, with the answered one stopped", "answer with no card of its own", "answered inside the dispatch", "gone", "line", "no rise", "not sent", "refusal toast", "second press", "switch", "unknown", "up from", "with a change not drawn yet"]);
});
