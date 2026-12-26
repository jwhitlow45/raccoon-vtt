import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { diceLine, room, token } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import type { OnAnswer, OpAnswer } from "../../state/types.ts";
import { hpTargets, type HpTarget } from "../tokens/groupHp.ts";
import { applyEntry, editEntry, entryFor, fillByChip, hpDraftKey, keptDraft, pickWay, startEntry, fillByUse, type HpEntryState, type HpPlace } from "../tokens/hpDraft.ts";
import { APPLY_BUSY, applyNow, offeredChips, pressChip, rollApplied, type Applies, type ApplyEnv } from "./apply.ts";
import { askOutcome, followOutcomes, type SaveAsk } from "./groupSave/landings.ts";
import { keyedChips } from "./hpChips.ts";
import { rollChip, rollKey } from "./targets.ts";

/*
 * One roll lands on a creature once, whichever control sends it
 * (docs/design/design-v1-roll-clarity.md C8), through random orders of
 * everything a table can do with two rolls at random times: chips, a
 * toast's buttons, a token's window and panel entries, two groups'
 * entries and two group saves, their answers taken, refused or lost, the
 * connection dropped, a blackout, an Undo, a save's outcome undone and
 * redone, picks that change, and one of a roll's lines hidden and shown
 * again. The entry's steps, the presses and what follows an outcome are the
 * ones the room runs.
 *
 * The ledger here is the test's own. It never reads the roll's record. It
 * knows only what was sent, what came back and which words a press was
 * answered with, and from those says what the next press must do.
 */

const CREATURES = ["Ash", "Bree", "Cyra", "Dorn"] as const;
const holderOf = (name: string) => `token:${name}`;
/** The two rolls: three lines of one batch, each for another creature, and one bare line with no batch. Both are Pat's own at his table, and at the DM's the second is Ana's, under the tag of Pat's. */
const linesFor = (asPlayer: boolean): Record<"triple" | "single", LogEntry[]> => ({
  triple: [0, 1, 2].map((i) => diceLine(`9:${i}`, "t1", [{ formula: "1d6", faces: [i + 2], total: i + 2, label: "Scimitar damage, Slashing", type: "slashing" }], { by: "p1", batch: "b1" })),
  single: [diceLine("8:0", asPlayer ? "t2" : "t1", [{ formula: "1d8", faces: [5], total: 5, label: "Mace damage, Bludgeoning", type: "bludgeoning" }], { by: asPlayer ? "p1" : "p2" })],
});
const ROLLS = ["triple", "single"] as const;
type Roll = (typeof ROLLS)[number];

/** What an Apply's words said of each creature: that the roll landed, was on its way or was lost, and how many changes had landed, been refused or been lost by then. */
type Said = Map<string, { kind: "landed" | "going" | "lost"; news: number }>;
type Entry = { place: HpPlace; picks: string[]; state: HpEntryState; /** The roll that filled its amount, by the test's own account: nobody edited it since. */ from: Roll | null; /** What its last words said of each creature while nothing was sent. */ told: Said | null; quiet: number | null };
type Send = { roll: Roll | null; holder: string; group: number; state: OpAnswer | "waits" | "undone"; answer: OnAnswer };
/** A group save's page: whom its damage reaches, the outcome it sent last, and the words of its last Apply. */
type Save = { id: string; roll: Roll; picks: string[]; ask: SaveAsk | null; plan: string | null; group: number; covers: Said | null; at: number };

type Step = { do: (typeof DOES | typeof SAVE_DOES)[number]; a: number; b: number; wait: number };
/**
 * "again" is another Apply on the entry last pressed, so words are often
 * answered. "confirm" is one that comes late enough to be a press of its own,
 * whatever happened between, and "twice" and "savetwice" are an Apply with its
 * confirmation at once.
 */
const DOES = ["use", "use", "use", "use", "edit", "edit", "chip", "chip", "toast", "apply", "apply", "confirm", "twice", "again", "answer", "answer", "answer", "drop", "blackout", "undo", "picks", "hide", "save", "outcome"] as const;
/** The same table busy with its group saves, so an Undo often comes with other landings beside the outcome's. */
const SAVE_DOES = ["use", "chip", "toast", "toast", "apply", "twice", "confirm", "answer", "answer", "answer", "save", "save", "save", "savetwice", "resave", "outcome", "outcome", "outcome", "unsave", "unsave", "redo", "savepicks"] as const;
const stepOf = (does: readonly Step["do"][]): fc.Arbitrary<Step> => fc.record({ do: fc.constantFrom(...does), a: fc.nat(1_000), b: fc.nat(1_000), wait: fc.constantFrom(0, 40, 150, PRESS_AGAIN_MS - 1, PRESS_AGAIN_MS, 700, 2_000) });

/** The presses a step stands for. */
function pressesOf(step: Step): Step[] {
  if (step.do === "confirm") return [{ ...step, do: "again", wait: Math.max(step.wait, PRESS_AGAIN_MS) }];
  if (step.do === "twice") return [{ ...step, do: "apply" }, { ...step, do: "again", b: step.b + 1, wait: PRESS_AGAIN_MS }];
  if (step.do === "savetwice") return [{ ...step, do: "save" }, { ...step, do: "save", b: 1, wait: PRESS_AGAIN_MS }];
  return [step];
}

function play(asPlayer: boolean, steps: readonly Step[]): void {
  const LINES = linesFor(asPlayer);
  const tokens = Object.fromEntries(CREATURES.map((name, i) => [name, token(name, { name, x: i, y: 0, disposition: "neutral" })]));
  const base = room({ tokens });
  const view: RoomState = { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
  const you = asPlayer ? { role: "player" as const, memberId: "p1" } : { role: "dm" as const, memberId: "dm1" };
  let hidden = false;
  let now = 0;
  let group = 0;
  const marked = new Set<string>();
  const sends: Send[] = [];
  let source: Roll | null = null;
  let refuseQueue = false;
  const env: ApplyEnv = {
    room: () => ({ view, you }) as never,
    applies: createStore<Applies>(() => ({ rolls: {} })),
    markApplied: (ids) => ids.forEach((id) => marked.add(id)),
    actions: {
      newId: () => "g",
      dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
        assert.equal(op.t, "actor.hp");
        if (op.t !== "actor.hp") return null;
        const cites = op.roll === undefined ? null : ROLLS.find((r) => LINES[r].some((l) => l.id === op.roll))!;
        assert.equal(cites, source, "an amount from a roll cites it in the log, and a typed one cites nothing");
        if (refuseQueue) return null;
        sends.push({ roll: source, holder: holderOf((op.target as { tokenId: string }).tokenId), group, state: "waits", answer: opts?.onAnswer ?? (() => {}) });
        return sends.length;
      },
    },
  };
  const lines = (roll: Roll) => (hidden && roll === "triple" ? LINES.triple.slice(1) : LINES[roll]);
  const log = () => ROLLS.flatMap((r) => lines(r)).sort((x, y) => (x.id < y.id ? -1 : 1));
  const targetsOf = (picks: readonly string[]): HpTarget[] => hpTargets(picks.map((p) => view.tokens[p]!), { role: you.role, memberId: you.memberId, characters: {}, playersApplyDamage: true, labels: new Map() });
  const entry = (place: HpPlace, picks: string[]): Entry => ({ place, picks, state: startEntry(), from: null, told: null, quiet: null });
  const entries: [Entry, Entry, Entry, Entry] = [entry("bar", ["Ash"]), entry("panel", ["Ash"]), entry("bar", ["Ash", "Bree"]), entry("panel", ["Bree", "Cyra", "Dorn"])];
  const pages: Save[] = [
    { id: "s0", roll: "triple", picks: ["Ash", "Bree"], ask: null, plan: null, group: -1, covers: null, at: 0 },
    { id: "s1", roll: "triple", picks: ["Bree", "Cyra"], ask: null, plan: null, group: -1, covers: null, at: 0 },
  ];
  const receipts = new Map<string, "sending" | "committed" | "refused" | "unknown">();
  const heard = new Set<() => void>();
  const outcomes = createStore<{ confirmed: { saveOutcomes: Record<string, { plan: string; state: "applied" | "undone" }> } }>(() => ({ confirmed: { saveOutcomes: {} } }));
  const receipt = (plan: string, state: "sending" | "committed" | "refused" | "unknown") => {
    receipts.set(plan, state);
    heard.forEach((hear) => hear());
  };
  const recorded = (save: Save, state: "applied" | "undone") => outcomes.setState((o) => ({ confirmed: { saveOutcomes: { ...o.confirmed.saveOutcomes, [save.id]: { plan: save.plan!, state } } } }));
  const stop = followOutcomes({
    applies: env.applies,
    room: outcomes as never,
    receipts: { state: (plan: string) => (receipts.has(plan) ? { state: receipts.get(plan)! } : null), subscribe: (hear: () => void) => (heard.add(hear), () => heard.delete(hear)) } as never,
  });
  const keyOf = (e: Entry) => hpDraftKey(e.place, targetsOf(e.picks));

  // ---- the ledger
  const credits = new Map<string, number>();
  /** Whose answer never came, and from which press: a save's outcome settles only its own. */
  const lost = new Map<string, Set<number>>();
  const chipQuiet = new Map<string, number>();
  const credit = (roll: Roll, holder: string) => credits.set(at(roll, holder), (credits.get(at(roll, holder)) ?? 0) + 1);
  /** The row's last press that counted on each roll, whose second half is none. */
  const rowPress = new Map<Roll, { holder: string; at: number }>();
  const at = (roll: Roll, holder: string) => `${roll} ${holder}`;
  const of = (roll: Roll, holder: string) => sends.filter((s) => s.roll === roll && s.holder === holder);
  /** A change is on its way until every answer of its press is in. */
  const waits = (s: Send) => sends.some((x) => x.group === s.group && x.state === "waits");
  const going = (roll: Roll, holder: string) => of(roll, holder).some(waits);
  const landed = (roll: Roll, holder: string) => of(roll, holder).some((s) => s.state === "taken" && !waits(s));
  const free = (roll: Roll, holder: string) => !going(roll, holder) && !landed(roll, holder) && !lost.has(at(roll, holder));
  /** How many changes to a creature landed, were refused or were lost. */
  const news = new Map<string, number>();
  const hear = (key: string) => news.set(key, (news.get(key) ?? 0) + 1);
  /** What the words of an Apply pressed now say of each of these creatures. */
  const say = (roll: Roll, holders: readonly string[]): Said => new Map(holders.map((h) => [h, { kind: landed(roll, h) ? "landed" : going(roll, h) ? "going" : "lost", news: news.get(at(roll, h)) ?? 0 }]));
  /** Whether an Apply may go to a creature: the roll is free to, or the last words told of all that happened to it. A change they said was on its way may have landed since. */
  const may = (roll: Roll, holder: string, said: Said | null) => {
    const was = said?.get(holder);
    if (free(roll, holder) || !was) return free(roll, holder);
    const now = say(roll, [holder]).get(holder)!;
    return was.kind === "going" && now.kind === "landed" ? now.news === was.news + 1 : now.kind === was.kind && now.news === was.news;
  };
  const lose = (key: string, from: number) => lost.set(key, new Set([...(lost.get(key) ?? []), from]));
  const unlose = (key: string, from: number) => {
    const by = lost.get(key);
    by?.delete(from);
    if (by?.size === 0) lost.delete(key);
  };
  /** The press each roll's last chip sent with. */
  const chipOut = new Map<Roll, number>();
  const chipWaits = (roll: Roll) => sends.some((s) => s.group === chipOut.get(roll) && s.state === "waits");

  const settleGroup = (g: number) => {
    const its = sends.filter((s) => s.group === g);
    if (its.some((s) => s.state === "waits")) return;
    for (const s of its) {
      if (s.roll === null) continue;
      hear(at(s.roll, s.holder));
      if (s.state === "taken") lost.delete(at(s.roll, s.holder));
      if (s.state === "unknown") lose(at(s.roll, s.holder), g);
    }
  };
  const bound = () => {
    for (const roll of ROLLS) {
      for (const name of CREATURES) {
        const holder = holderOf(name);
        const changes = of(roll, holder).filter((s) => s.state !== "refused" && s.state !== "undone").length;
        const said = credits.get(at(roll, holder)) ?? 0;
        assert.ok(changes <= 1 + said, `${roll} went to ${name} ${changes} times with ${said} presses that said so`);
      }
    }
  };
  /** Runs one press and returns the holders it sent to. */
  const pressed = (roll: Roll | null, act: () => void): string[] => {
    group++;
    source = roll;
    const from = sends.length;
    act();
    source = null;
    return sends.slice(from).map((s) => s.holder);
  };

  let last: Entry = entries[0];
  for (const step of steps.flatMap(pressesOf)) {
    now += step.wait;
    const e = step.do === "again" ? last : entries[step.a % entries.length]!;
    const roll = ROLLS[step.b % 2]!;
    if (step.do === "use") {
      const targets = targetsOf(e.picks);
      const offered = offeredChips(keyedChips(log(), you.memberId, "damage", { applied: marked, nameOf: () => "Pat" }), env.applies.getState().rolls, targets);
      for (const chip of offered) {
        const its = ROLLS.find((r) => lines(r).some((l) => l.id === chip.lineId))!;
        assert.ok(!CREATURES.some((c) => going(its, holderOf(c))), "Use is not offered while the roll waits on any creature");
        assert.ok(e.picks.some((p) => !landed(its, holderOf(p))), "nor once it landed on every creature the entry holds");
      }
      const chip = offered[step.b % Math.max(1, offered.length)];
      if (chip) {
        e.state = fillByUse(e.state, chip, targets);
        e.from = ROLLS.find((r) => lines(r).some((l) => l.id === chip.lineId))!;
        e.told = e.quiet = null;
      }
    } else if (step.do === "edit") {
      e.state = editEntry(e.state, step.b % 4 === 0 ? "" : String(1 + (step.b % 9)));
      e.from = e.told = e.quiet = null;
    } else if (step.do === "picks") {
      const g = entries[2 + (step.a % 2)]!;
      const name = CREATURES[step.b % CREATURES.length]!;
      const picks = g.picks.includes(name) ? g.picks.filter((p) => p !== name) : [...g.picks, name];
      if (picks.length === 0) continue;
      g.picks = picks;
      g.state = entryFor(g.state, keyOf(g));
      assert.equal(g.state.told, null, "the words go with a change of creatures");
      g.told = g.quiet = null;
    } else if (step.do === "blackout") {
      if (!asPlayer) continue;
      for (const each of entries) {
        each.state = startEntry(keptDraft(each.state));
        each.told = each.quiet = null;
      }
    } else if (step.do === "hide") {
      if (asPlayer) hidden = !hidden;
    } else if (step.do === "savepicks") {
      const save = pages[step.a % pages.length]!;
      const name = CREATURES[step.b % CREATURES.length]!;
      const picks = save.picks.includes(name) ? save.picks.filter((p) => p !== name) : [...save.picks, name];
      if (picks.length > 0) save.picks = picks;
    } else if (step.do === "save") {
      const save = pages[step.a % pages.length]!;
      const its = sends.filter((s) => s.group === save.group);
      // The page is locked while its outcome waits, was lost or stands.
      if (asPlayer || its.some((s) => s.state !== "refused" && s.state !== "undone")) continue;
      if (its.length === 0 || step.b % 5 === 0) save.roll = ROLLS[step.b % 2]!;
      const holders = save.picks.map(holderOf);
      const about = JSON.stringify([save.roll, save.picks]);
      if (save.ask?.about !== about) save.covers = null;
      const quiet = save.covers !== null && now - save.at < PRESS_AGAIN_MS;
      const go = !quiet && holders.every((h) => may(save.roll, h, save.covers));
      const plan = `${save.id}-${++group}`;
      const next = askOutcome(env.applies, { key: rollKey(lines(save.roll)[0]!), plan, id: save.id, to: save.picks.map((name) => ({ holder: holderOf(name), name, tokenId: name })), about, at: now }, save.ask);
      assert.equal(next === null, go, "a save sends when every creature it damages is free or stands as its last words said, and else says so");
      if (quiet) assert.equal(next, save.ask, "a press just after the words is the same press");
      else if (next !== null) {
        const kept = save.picks.filter((name) => !free(save.roll, holderOf(name)));
        if (!/of these creatures/.test(next.words)) for (const name of CREATURES) assert.equal(next.words.includes(name), kept.includes(name), `${next.words} names exactly whom the roll already went to`);
        assert.match(next.words, kept.length === 1 ? new RegExp(`Press Apply again to send it anyway, or Skip ${kept[0]}\\.$`) : /Press Apply again to send it anyway, or Skip them\.$/);
        save.covers = say(save.roll, kept.map(holderOf));
        save.at = now;
      }
      save.ask = next;
      if (next !== null) continue;
      for (const h of holders) if (!free(save.roll, h)) credit(save.roll, h);
      save.covers = null;
      save.plan = plan;
      save.group = group;
      for (const holder of holders) sends.push({ roll: save.roll, holder, group, state: "waits", answer: () => {} });
      receipt(plan, "sending");
    } else if (step.do === "outcome" || step.do === "resave" || step.do === "unsave" || step.do === "redo") {
      const save = pages[step.a % pages.length]!;
      const its = sends.filter((s) => s.group === save.group);
      const was = its[0]?.state;
      if (was !== { outcome: "waits", resave: "unknown", unsave: "taken", redo: "undone" }[step.do]) continue;
      const answers = ["taken", "taken", "refused", "unknown"] as const;
      const state = step.do === "outcome" ? answers[step.b % 4]! : step.do === "resave" ? "waits" : step.do === "unsave" ? "undone" : "taken";
      for (const s of its) {
        const key = at(s.roll!, s.holder);
        // A Redo is the DM's own press, so what landed meanwhile stands beside it.
        if (step.do === "redo" && of(s.roll!, s.holder).some((x) => x !== s && x.state !== "refused" && x.state !== "undone")) credit(s.roll!, s.holder);
        s.state = state;
        unlose(key, s.group);
        if (state === "unknown") lose(key, s.group);
        if (state === "taken" || state === "unknown" || state === "refused") hear(key);
      }
      if (state === "undone") recorded(save, "undone");
      else if (step.do === "redo") recorded(save, "applied");
      else {
        // The room's record of an outcome can come before its receipt, after it, or with no receipt at all.
        if (state === "taken" && step.b % 3 !== 0) recorded(save, "applied");
        if (state !== "taken" || step.b % 3 !== 1) receipt(save.plan!, state === "waits" ? "sending" : state === "taken" ? "committed" : state);
      }
    } else if (step.do === "answer") {
      const out = sends.filter((s) => s.state === "waits" && !pages.some((save) => save.group === s.group));
      const s = out[step.a % Math.max(1, out.length)];
      if (!s) continue;
      s.state = (["taken", "taken", "refused", "unknown"] as const)[step.b % 4]!;
      s.answer(s.state, s.state === "refused" ? { code: "invalid", message: "no", text: "No." } : undefined);
      settleGroup(s.group);
    } else if (step.do === "chip" || step.do === "toast") {
      if (step.do === "toast" && asPlayer) continue;
      const name = CREATURES[step.a % CREATURES.length]!;
      const holder = holderOf(name);
      const chip = rollChip(lines(roll))!;
      const to = { tokenId: name, holder, name };
      const wasFree = free(roll, holder);
      const wasLost = !going(roll, holder) && !landed(roll, holder) && lost.has(at(roll, holder));
      const was = rowPress.get(roll);
      const twice = step.do === "chip" && was?.holder === holder && now - was.at < PRESS_AGAIN_MS;
      const quiet = twice || now - (chipQuiet.get(at(roll, holder)) ?? -Infinity) < PRESS_AGAIN_MS;
      if (step.do === "chip" && !twice && !going(roll, holder)) rowPress.set(roll, { holder, at: now });
      const other = chipWaits(roll);
      const before = rollApplied(env.applies, chip.roll!);
      let filled = false;
      let said: string | null | undefined;
      const went = pressed(roll, () => {
        if (step.do === "chip") {
          pressChip(env, chip, to, () => (filled = true), now);
          const record = rollApplied(env.applies, chip.roll!);
          said = record.again === undefined ? record.said : undefined;
        } else void applyNow(env, chip, to, now).then((words) => (said = words));
      });
      if (twice) assert.equal(rollApplied(env.applies, chip.roll!), before, "the second half of a double tap changes nothing, the words included");
      if (wasLost && !quiet && !(other && !asPlayer)) {
        assert.deepEqual([went, filled], [[], false], "a lost answer's words come before a second send");
        if (step.do === "chip") assert.equal(said, `This may have happened to ${name}. Check Chat, then press again.`);
        lost.delete(at(roll, holder));
        credit(roll, holder);
        chipQuiet.set(at(roll, holder), now);
      } else if (wasFree && !quiet && (asPlayer || !other)) {
        if (asPlayer) assert.ok(filled && went.length === 0, "a player's free chip fills their entry");
        else assert.deepEqual(went, [holder], "a free creature's chip always sends");
        if (!asPlayer) chipOut.set(roll, group);
        if (asPlayer) {
          // The press selects the creature alone, and its bar's entry takes the amount.
          const bar = entries[0];
          bar.picks = [name];
          bar.state = fillByChip(entryFor(bar.state, keyOf(bar)), chip, targetsOf(bar.picks));
          bar.from = roll;
          bar.told = bar.quiet = null;
        }
      } else assert.deepEqual([went, filled], [[], false], `${name}'s chip sent or filled though the roll landed, waits or was just told about`);
    } else if (step.do === "apply" || step.do === "again") {
      last = e;
      const targets = targetsOf(e.picks);
      const holders = e.picks.map(holderOf);
      // With Heal picked, the damage a roll filled in is a number like any other.
      const heals = step.b % 7 === 3;
      if (heals !== (e.state.mode === "heal")) {
        e.state = pickWay(e.state, heals ? "heal" : "damage", targetsOf(e.picks));
        e.told = e.quiet = null;
      }
      const linked = heals ? null : e.from;
      const before = e.state;
      const quiet = e.quiet !== null && now - e.quiet < PRESS_AGAIN_MS;
      const told = e.told;
      const expected = linked === null ? holders : holders.filter((h) => may(linked, h, told));
      const confirmed = linked === null ? [] : expected.filter((h) => !free(linked, h));
      refuseQueue = step.b % 13 === 0;
      const went = pressed(linked, () => {
        const next = applyEntry(e.state, { env, targets, access: "relative", key: keyOf(e), at: now });
        e.state = next.state;
      });
      const queue = refuseQueue;
      refuseQueue = false;
      if (quiet) {
        assert.deepEqual([went, e.state], [[], before], "a press just after the words is the same press");
        continue;
      }
      if (before.text === "" || !/^\d+$/.test(before.text)) {
        assert.deepEqual(went, []);
        e.told = null;
        e.quiet = null;
        continue;
      }
      assert.deepEqual([...went].sort(), queue ? [] : [...expected].sort(), linked === null ? "a typed amount always sends" : told !== null ? "a go-ahead sends to the free and to whom the words still hold for" : "a linked press sends to every free creature and to no other");
      if (queue && expected.length > 0) {
        assert.deepEqual(e.state, { ...before, error: null }, "nothing was queued, so everything stays for the next press");
        continue;
      }
      e.told = e.quiet = null;
      for (const h of confirmed) credit(linked!, h);
      const kept = holders.filter((h) => !expected.includes(h));
      if (kept.length === 0) {
        assert.deepEqual([e.state.text, e.state.told], ["", null]);
        e.from = null;
        continue;
      }
      assert.ok(e.state.told, `nothing says that ${kept.join(" and ")} got nothing`);
      const words = e.state.told.words;
      const names = kept.map((h) => h.slice("token:".length));
      if (!/of these creatures/.test(words)) for (const name of CREATURES) assert.equal(words.includes(name), names.includes(name), `${words} names exactly whom it did not send to`);
      e.quiet = now;
      if (expected.length === 0) {
        assert.match(words, /Press Apply again to send it anyway\.$/);
        assert.deepEqual([e.state.text, e.state.chip], [before.text, before.chip], "the amount and its link stay for the next press");
        e.told = say(linked!, kept);
      } else {
        assert.match(words, /Sent to the others only\.$/);
        assert.equal(e.state.text, "");
        e.from = null;
      }
    }
    // Neither a dropped connection, whose changes go out again, nor an Undo, which the roll's record knows nothing of, changes anything here.
    bound();
  }
  stop();
  assert.ok(APPLY_BUSY.length > 0);
}

/** A press whose `b` divides by 13 is one the room would not queue, as while a DM views it as a player. */
for (const [way, b] of [["sent", 1], ["that could not be queued", 0]] as const) {
  test(`a save's outcome and then an entry's Apply both lost, the save sent again, taken and undone: the next Apply, ${way}, still says the entry's may have happened`, () => {
    const step = (what: Step["do"], b = 0, wait = 0): Step => ({ do: what, a: 0, b, wait });
    play(false, [step("use"), step("save"), step("outcome", 3), step("again"), step("again", 1, 2_000), step("answer", 3), step("resave"), step("outcome"), step("unsave"), step("use"), step("again", b)]);
  });
}

test("an entry told that a save landed, that save undone and the next one's answer lost: the entry's next Apply says so before it sends", () => {
  const step = (what: Step["do"], b = 1, wait = 0): Step => ({ do: what, a: 0, b, wait });
  play(false, [step("use", 0), step("save"), step("outcome"), step("again"), step("unsave"), step("save"), step("outcome", 3), step("confirm"), step("confirm")]);
});

test("no roll changes one creature's HP twice without a press that said so, and nothing else is held back", () => {
  for (const [asPlayer, does] of [[false, DOES], [true, DOES], [false, SAVE_DOES]] as const) {
    fc.assert(fc.property(fc.array(stepOf(does), { minLength: 1, maxLength: 60, size: "max" }), (steps) => play(asPlayer, steps)), { numRuns: 2_500 });
  }
});
