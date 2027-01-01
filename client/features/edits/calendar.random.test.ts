import assert from "node:assert/strict";
import { mock, test } from "node:test";
import fc from "fast-check";
import type { Calendar, RoomState, Viewer } from "#shared/model.ts";
import { clientOpSchema, type ClientOp, type OpOf } from "#shared/protocol.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { DM } from "#shared/testutil.ts";
import { askWords, CHANGED_CALENDAR, CHANGED_UNDER_DATE, choicesOf, isGone, saveEdit, settleEdit, whyUnsaved, type KeptEdit, type KeptParts } from "./kept.ts";
import { partIn, samePart, type TypedDate } from "./parts.ts";
import { Device, Server, Window } from "./testing.ts";

/**
 * Two DMs save the room's calendar and dates of it from their own devices
 * while a third changes both, stops the clock and starts another, and
 * connections drop and pages reload (docs/design/design-v1-one-roll-once.md
 * 3). Every calendar and every date is one of its own, so each can be
 * followed. What always holds:
 *
 * 1. Each op is one the room can read, and names the clock its dialog was open on.
 * 2. A calendar takes the place only of one its writer was shown, as they saved it or chose it, or had made.
 * 3. A date lands only in the calendar it was typed in, in one its writer was shown as they said so, or in one they made.
 * 4. No date moves the clock twice, however often its answer is lost.
 * 5. What was saved reached the room, is in its writer's hands or went by their own hand.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const START = Date.UTC(2026, 0, 1);
mock.timers.enable({ apis: ["Date"], now: START });

type Step = readonly [number, number, number];
const met = { askedCalendar: 0, askedDate: 0, gone: 0, chose: 0, lostThere: 0, lostNot: 0, topped: 0, reloaded: 0, sentAgain: 0, stood: 0 };

class World {
  readonly server = new Server();
  windows: Window[];
  #n = 0;
  /** By the name of its first month, or a date's claim: the calendars its writer was shown as they saved or chose it. */
  readonly shownTo = new Map<string, Calendar[]>();
  /** What each DM made themselves. */
  readonly own = new Map<string, Calendar[]>([[DM.memberId, []], [DM2.memberId, []]]);
  readonly opened = new Map<Window, { id: string; calendar: Calendar }>();
  /** The clock each was saved for. */
  readonly clockOf = new Map<string, string>();
  readonly landed = new Set<string>();
  readonly dates = new Map<string, TypedDate>();
  /** Let go by a choice, or replaced by what the same person typed after it. */
  readonly let = new Set<string>();

  constructor() {
    this.server.state = { ...this.server.state, clock: { id: "c0", rev: 1, t: 0, shown: true, calendar: this.calendar() } };
    this.windows = [new Window(this.server, new Device(), DM), new Window(this.server, new Device(), DM2)];
  }

  calendar(): Calendar {
    return { kind: "months", months: [{ name: `m${++this.#n}`, days: 30 }] };
  }
  keysOf({ parts }: { parts: KeptParts }): string[] {
    return [...(parts.calendar ? [nameOf(parts.calendar.mine as Calendar)] : []), ...(parts.at ? [(parts.at.mine as TypedDate).claim] : [])];
  }
  #shows(key: string, ...calendars: Calendar[]): void {
    this.shownTo.set(key, [...(this.shownTo.get(key) ?? []), ...calendars]);
  }

  /** Typed on top of what is on its way for the clock, which if it comes back is without what this replaces. This is then made from what that was. */
  #onTop(w: Window, parts: KeptParts): void {
    for (const { edit } of w.kept.own.values()) {
      if (edit.sent === null) continue;
      met.topped++;
      for (const part of ["calendar", "at"] as const) if (parts[part] && edit.parts[part]) for (const key of this.keysOf({ parts: { [part]: edit.parts[part] } })) {
        this.let.add(key);
        for (const mine of this.keysOf({ parts: { [part]: parts[part] } })) this.#shows(mine, ...this.shownTo.get(key)!);
      }
    }
  }

  /** The dialog, which goes on showing what it was opened on. */
  open(w: Window): void {
    const clock = w.room.getState().view!.clock;
    if (clock) this.opened.set(w, { id: clock.id, calendar: clock.calendar });
  }
  save(w: Window, what: number): void {
    if (!this.opened.has(w)) this.open(w);
    const clock = this.opened.get(w);
    if (!clock) return;
    this.opened.delete(w);
    const base = clock.calendar;
    const mine = what === 1 ? base : this.calendar();
    const claim = `claim${++this.#n}`;
    const parts: KeptParts = {
      ...(what === 1 ? {} : { calendar: { base, mine } }),
      ...(what === 0 ? {} : { at: { base, mine: { at: this.#n * 60 + 7, claim, calendar: mine } satisfies TypedDate } }),
    };
    if (parts.at) this.dates.set(claim, parts.at.mine as TypedDate);
    this.#onTop(w, parts);
    this.own.get(w.who.memberId)!.push(mine);
    for (const key of this.keysOf({ parts })) {
      this.clockOf.set(key, clock.id);
      this.#shows(key, base);
    }
    saveEdit(w.kept, w, { name: "Calendar", target: { t: "clock.update", clock: clock.id }, parts });
  }

  choose(w: Window, a: number): void {
    const edits = w.unsaved();
    const edit = edits[a % (edits.length || 1)];
    const room = w.room.getState().view! as unknown as RoomState;
    if (!edit) return;
    met.chose++;
    const ways = isGone(room, edit) ? [] : choicesOf(room, edit);
    const words = askWords(room, edit);
    if (edit.parts.calendar && ways.length > 0 && partIn(room, edit, "calendar").joined === null) assert.deepEqual([ways.map(([way]) => way), words], [["mine"], CHANGED_CALENDAR], "two calendars never join, and the room's alone is a discard");
    else if (ways.length > 0 && whyUnsaved(room, edit) === null) assert.equal(words, CHANGED_UNDER_DATE);
    if (ways.length === 0 || a % 3 === 0) {
      for (const key of this.keysOf(edit)) this.let.add(key);
      return settleEdit(w.kept, w, edit, "discard");
    }
    for (const key of this.keysOf(edit)) this.#shows(key, room.clock!.calendar);
    this.#onTop(w, edit.parts);
    settleEdit(w.kept, w, edit, "mine", {}, room);
  }

  /** The oldest op reaches the room. */
  lands(w: Window): void {
    const [next] = w.waiting;
    if (!next || !w.online) return;
    const was = this.server.state.clock;
    w.lands();
    const now = this.server.state.clock;
    if (next.op.t !== "clock.update") return;
    const op = next.op as OpOf<"clock.update">;
    assert.ok(clientOpSchema.safeParse(op).success, `1: ${JSON.stringify(op)}`);
    const keys = [...(op.calendar ? [nameOf(op.calendar)] : []), ...(op.claim ? [op.claim] : [])];
    for (const key of keys) assert.equal(op.clock, this.clockOf.get(key), "1: the clock it was saved for");
    if (now === was) return;
    assert.equal(now!.id, op.clock, "1: no other clock");
    if (op.calendar) {
      assert.ok(samePart(was!.calendar, op.calendar) || this.#saw(w, nameOf(op.calendar), was!.calendar), `2: ${nameOf(op.calendar)} took the place of ${nameOf(was!.calendar)}, which its writer never saw`);
      this.landed.add(nameOf(op.calendar));
    }
    if (op.claim) {
      assert.ok(this.#saw(w, op.claim, now!.calendar), `3: ${op.claim} landed in ${nameOf(now!.calendar)}`);
      this.landed.add(op.claim);
      // A date that is the time already moves nothing and writes no line, so its writer may be asked about it once the clock has moved on.
      assert.ok(this.server.state.log.filter(({ data }) => data?.type === "clock" && data.claim === op.claim).length <= 1, `4: ${op.claim} moved the clock twice`);
    }
  }
  #saw = (w: Window, key: string, calendar: Calendar) => [...this.shownTo.get(key)!, ...this.own.get(w.who.memberId)!].some((c) => samePart(c, calendar));

  /** Each date the room stands at is there, whoever set it. */
  #stands(): void {
    const clock = this.server.state.clock;
    for (const [claim, { at, calendar }] of this.dates) {
      if (!clock || clock.t !== at || this.landed.has(claim) || !samePart(clock.calendar, calendar)) continue;
      this.landed.add(claim);
      met.stood++;
    }
  }

  step(step: Step): void {
    this.#does(step);
    this.#stands();
  }
  #does([what, who, a]: Step): void {
    const w = this.windows[who % 2]!;
    const clock = this.server.state.clock;
    if (what > 29) return this.open(w);
    if (what < 5) return this.save(w, what % 3);
    if (what < 9) return this.choose(w, a);
    if (what < 14) return this.lands(w);
    if (what < 19) return w.hear();
    if (what < 21) return void (this.lands(w), w.hear());
    if (what === 21) return w.drop();
    if (what < 24) return this.#comes(w);
    if (what === 24) {
      met.reloaded++;
      this.windows[who % 2] = w.reload();
      return;
    }
    if (what === 25 && a % 4 === 0) this.server.change(clock ? { t: "clock.stop" } : { t: "clock.start", id: `c${++this.#n}`, at: 0, shown: true, calendar: this.calendar() });
    else if (!clock) return;
    else if (what < 27) {
      // Now and then the very one that a page is saving.
      const saving = w.waiting.map(({ op }) => (op.t === "clock.update" ? op.calendar : undefined)).find((c) => c !== undefined);
      const calendar = saving && a % 3 === 0 ? saving : this.calendar();
      this.server.change({ t: "clock.update", calendar });
      if (calendar === saving) this.landed.add(nameOf(calendar));
    }
    else {
      const typed = w.waiting.map(({ op }) => (op.t === "clock.update" ? op.at : undefined)).find((at) => at !== undefined);
      const at = typed !== undefined && a % 3 === 0 ? typed : ++this.#n * 60;
      this.server.change(a % 2 ? { t: "clock.advance", by: 60 } : ({ t: "clock.set", at } as ClientOp));
    }
  }
  #comes(w: Window): void {
    if (w.online) return;
    const unheard = [...w.kept.own.values()].filter((o) => o.edit.sent !== null);
    w.connect();
    for (const { edit } of unheard) {
      if (this.keysOf(edit).some((key) => this.landed.has(key))) met.lostThere++;
      else met.lostNot++;
    }
  }

  ends(): void {
    for (const w of this.windows) this.#comes(w);
    for (let i = 0; i < 12; i++) for (const w of this.windows) (w.hear(), this.lands(w), this.#stands(), w.hear());
    const held: KeptEdit[] = this.windows.flatMap((w) => w.unsaved());
    const inHand = new Set(held.flatMap((edit) => this.keysOf(edit)));
    for (const key of this.clockOf.keys()) assert.ok(this.landed.has(key) || inHand.has(key) || this.let.has(key), `5: ${key} is nowhere`);
    for (const w of this.windows) {
      const room = w.room.getState().view! as unknown as RoomState;
      assert.equal(w.waiting.length, 0);
      for (const edit of w.unsaved()) {
        if (isGone(room, edit)) met.gone++;
        else if (edit.parts.calendar) met.askedCalendar++;
        else met.askedDate++;
      }
    }
    const claims = this.windows.flatMap((w) => w.sent.flatMap((op) => ((op as { claim?: string }).claim ? [(op as { claim: string }).claim] : [])));
    met.sentAgain += claims.length - new Set(claims).size;
  }
}
const nameOf = (calendar: Calendar): string => (calendar.kind === "months" ? calendar.months[0]!.name : "days");

const STEPS = fc.array(fc.tuple(fc.nat(31), fc.nat(1), fc.nat(60)), { minLength: 1, maxLength: 60, size: "max" });

test("calendars and dates of two DMs, in any order of events", () => {
  const { seed, runs } = runSettings(process.env);
  fc.assert(
    fc.property(STEPS, (steps) => {
      mock.timers.setTime(START);
      const world = new World();
      try {
        for (const step of steps) world.step(step);
        world.ends();
      } finally {
        for (const w of world.windows) w.close();
      }
    }),
    { seed, numRuns: runs ?? 600 },
  );
  if (runs === undefined) for (const [what, n] of Object.entries(met)) assert.ok(n >= 3, `the runs hardly met ${what}: ${n}`);
});
