import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, chance, character, entry, int, pick, rng, room } from "#shared/testutil.ts";
import type { OnAnswer, RoomView } from "../../state/types.ts";
import { fightStopsRest, NO_REST, RestController, type RestCard, type RestKind } from "./restCard.ts";

/**
 * Random sequences on one Rest section: rests chosen and cancelled, fights
 * and falls to 0 HP that come and go, the section closed and opened again,
 * and Finish presses whose answers come in any order, before or after React
 * has drawn the change that came with them. The invariants are D-261222-326,
 * 327 and 338's:
 *
 * - a card sends nothing while it waits, and waits only on a press of its
 *   own that was sent and is not answered,
 * - an answer changes only the card of its own press,
 * - a player's card never shows with a fight in their copy,
 * - every press that was sent is told once, by a toast or by the line under
 *   the card that still shows it, and one that was not sent never is,
 * - "up from" names the confirmed HP the card was opened at, a switch
 *   between the rests included, and only where the HP now is above it.
 */

/** One Finish that was sent: the controller and the card it was pressed on, waiting, and what its words must read. */
type Press = { control: RestController; kind: RestKind; from: number; answer: OnAnswer; card: RestCard };

function run(seed: number, role: "dm" | "player", coverage: Set<string>): void {
  const r = rng(seed);
  const s = room({ characters: { c1: character("c1", { name: "Morgan", ownerIds: ["p1"], actor: actor({ hp: { cur: 10, max: 24, temp: 0 } }) }) } });
  const target = { characterId: "c1" };
  let cur = 10;
  let fight = false;
  const setHp = (to: number) => {
    cur = to;
    s.characters.c1 = { ...s.characters.c1!, actor: { ...s.characters.c1!.actor, hp: { cur, max: 24, temp: 0 }, life: cur > 0 ? "alive" : "dying" } };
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
          else pending.push({ control, kind: control.card.kind!, from: from!, answer: opts!.onAnswer!, card: control.card });
          return ++n;
        },
        notify: (text, tone) => told.push({ text, tone }),
      },
      (card) => (shown.card = card),
    );
    drawn = shown;
  };
  const closed = () => fightStopsRest(read()) || cur < 1;
  /** React draws: a card whose rest cannot be chosen any more closes, as RestSection's effect has it. */
  const draw = () => {
    if (drawn && closed()) control.block();
    if (control.card.kind === null) from = null;
  };
  /** The card on the screen. */
  const showing = (): RestCard => (drawn === null || closed() ? NO_REST : drawn.card);

  const answer = (press: Press, how: "taken" | "refused" | "unknown") => {
    if (how === "taken" && press.kind === "long") setHp(24);
    const others = press.control.card;
    const mine = others.waiting !== null && others === press.card;
    const before = told.length;
    const stays = mine && press.control === control && drawn !== null && !closed();
    press.answer(how, how === "refused" ? { code: "invalid", message: `no ${n}`, text: `Not saved. No ${n}.` } : undefined);
    const toasts = told.slice(before);
    const after = press.control.card;
    if (!mine && !closed()) assert.equal(after, others, "an answer changes only the card of its own press");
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
    if (how === "unknown") assert.equal(text, `The connection dropped before the server answered, so Morgan's ${words} may not have finished. Check Morgan's HP.`);
    else assert.equal(text, `Morgan finished a ${words} and is at ${cur}/24 HP${cur > press.from ? `, up from ${press.from}` : ""}.`);
    coverage.add(how === "taken" ? (cur > press.from ? "up from" : "no rise") : "unknown");
    if (mine) assert.equal(after, NO_REST, "its card closes");
    if (!mine) coverage.add("answer with no card of its own");
  };

  open();
  for (let step = 0; step < 60; step++) {
    const toldBefore = told.length;
    const roll = int(r, 0, 9);
    if (drawn && roll <= 2 && !closed()) {
      const kind = pick(r, ["short", "long"] as const);
      const was = control!.card;
      control!.choose(target, kind);
      if (was.waiting !== null) assert.equal(control!.card, was, "no choice while it waits");
      else {
        if (was.kind === null) from = cur;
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
      control!.finish(target, null);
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
      // A fight, a hit or a heal arrives.
      if (chance(r, 0.4)) fight = !fight;
      else setHp(chance(r, 0.2) ? 0 : int(r, 1, 24));
    } else if (roll === 7 && chance(r, 0.5)) {
      if (drawn) {
        control!.block();
        drawn = null;
        from = null;
      } else open();
    } else if (pending.length > 0) {
      const at = int(r, 0, pending.length - 1);
      const [press] = pending.splice(at, 1);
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
  assert.deepEqual([...coverage].sort(), ["answer with no card of its own", "answered inside the dispatch", "line", "no rise", "not sent", "refusal toast", "second press", "switch", "unknown", "up from", "with a change not drawn yet"]);
});
