import { assertFocus, page, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import fc from "fast-check";
import type { LifeState } from "#shared/model.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { ogre, tap } from "./maxHpTestutil.ts";

/*
 * The Max HP field and its choice under any order of what a person and
 * everyone else may do. Two things may never happen: HP changing without
 * the person's choice, and a number they typed being lost. Only Cancel,
 * Escape and a newer maximum from someone else end a question with nothing
 * sent.
 */

const typing = fc.record({ do: fc.constant("type" as const), text: fc.constantFrom("3", "5", "12", "24", "30") });
const leaving = fc.record({ do: fc.constant("leave" as const), by: fc.constantFrom("Enter", "Tab", "tap", "tap that ends on Fill") });
const given = fc.constant({ do: "remote both" as const, hp: [12, 12] });
const step = fc.oneof(
  { weight: 2, arbitrary: typing },
  { weight: 1, arbitrary: leaving },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("answer" as const), name: fc.constantFrom("Fill" as const, "Keep" as const, "Cancel" as const), by: fc.constantFrom("click", "tap without focus", "Enter") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("Escape" as const), on: fc.constantFrom("field", "row", "another panel", "nothing") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("zero before" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("focus" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("deliver" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote max" as const), max: fc.constantFrom(0, 5, 12, 24, 40) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote cur" as const), cur: fc.constantFrom(0, 1, 5) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("remote both" as const), hp: fc.constantFrom([12, 12], [5, 20], [0, 20], [0, 0]) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote life" as const), life: fc.constantFrom<LifeState>("alive", "dying", "dead") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("away and back" as const) }) },
);
/** A number typed is mostly entered next, so the runs meet the row often. HP given in between is what redraws the field under the typist. */
const steps = fc.array(fc.oneof({ weight: 2, arbitrary: fc.tuple(typing, leaving) }, { weight: 1, arbitrary: fc.tuple(typing, given, leaving) }, { weight: 1, arbitrary: fc.tuple(typing, leaving, fc.constant({ do: "zero before" as const }), step) }, { weight: 4, arbitrary: fc.tuple(step) }), { maxLength: 14 }).map((parts) => parts.flat());

test("no order of typing, answering, leaving and changes from elsewhere changes HP unasked or loses a typed number", async (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const seen = { rows: 0, fills: 0, keeps: 0, sentAlone: 0, unanswered: 0, closedByNewer: 0, givenWhileTyping: 0, escapes: 0, sameNumberKept: 0 };
  const run = fc.asyncProperty(fc.constantFrom([10, 10], [7, 10], [0, 0]), steps, async ([cur, max], order) => {
    const m = await ogre({ cur: cur!, max: max! });
    /** What the person typed and has not entered, or null. */
    let typed: string | null = null;
    /** A maximum sent from here is still on its way, and stands over whatever someone else sets until it arrives. */
    let onItsWay = false;
    const why = () => `${JSON.stringify(order)} at ${JSON.stringify(m.now())}, sent ${JSON.stringify(m.sent)}`;
    try {
      for (const s of order) {
        const before = { sent: m.sent.length, now: m.now(), row: m.row()?.getAttribute("aria-label") ?? null };
        let may = 0;
        let fill = false;
        /** The number a row asks about, which one of three things ends: an answer, dropping it, or sending it alone. */
        const askedOf = before.row === null ? null : Number(before.row.slice("Max HP ".length));
        /** Someone else's change of the maximum, or null. */
        let theirMax: number | null = null;
        switch (s.do) {
          case "type":
            m.field().focus();
            await settled();
            // Over the whole number, as someone who starts again does.
            m.field().setSelectionRange(0, m.field().value.length);
            // One digit over the same digit changes nothing, so it is no typing.
            if (m.field().value === s.text && s.text.length === 1) break;
            typed = s.text;
            for (const digit of s.text) await press(digit);
            break;
          case "zero before": {
            // The same number typed another way, which leaves the row standing.
            const was = m.field().value;
            m.field().focus();
            await settled();
            m.field().setSelectionRange(0, 0);
            await press("0");
            assert.equal(m.field().value, `0${was}`);
            typed = `0${was}`;
            break;
          }
          case "focus":
            m.field().focus();
            await settled();
            break;
          case "leave":
            if (page.activeElement !== m.field()) break;
            // A number entered is sent, or asked about, and never both.
            may = typed === null ? 0 : 1;
            if (s.by === "Enter" || s.by === "Tab") await press(s.by);
            else await tap(m.elsewhere, { lands: () => (s.by === "tap" ? null : m.button("Fill")) });
            if (typed !== null && m.row() !== null && m.sent.length > before.sent) assert.fail(`sent and asked: ${why()}`);
            if (typed !== null && m.row() === null && Number(typed) !== before.now.max) {
              assert.deepEqual(m.sent.at(-1), { kind: "set", max: Number(typed) }, `the number typed was lost: ${why()}`);
              seen.sentAlone++;
            }
            typed = null;
            break;
          case "answer": {
            const button = m.button(s.name);
            // A press with the number typed anew leaves the field first, which asks anew.
            if (!button || typed !== null) break;
            may = s.name === "Cancel" ? 0 : 1;
            fill = s.name === "Fill";
            if (s.by === "Enter") {
              button.focus();
              await press("Enter");
            } else await pointer(button, { focuses: s.by === "click" });
            assert.equal(m.sent.length - before.sent, may, `an answer sends its one op: ${why()}`);
            assert.ok(m.row() === null, why());
            // A press on a button is the way out of a field too, so nothing typed is left by then.
            assertFocus(m.field(), `focus after ${s.name}: ${why()}`);
            if (fill) seen.fills++;
            else if (may) seen.keeps++;
            break;
          }
          case "Escape": {
            const on = s.on === "field" ? m.field() : s.on === "row" ? m.words() : s.on === "nothing" ? null : m.elsewhere;
            if ((s.on === "row" && !on) || (s.on === "field" && page.activeElement !== on) || (s.on !== "field" && typed !== null)) break;
            if (on) on.focus();
            else page.focused?.blur();
            await settled();
            const selected = m.selected();
            await press("Escape");
            typed = null;
            assert.ok(m.row() === null, `Escape is Cancel: ${why()}`);
            if (askedOf !== null) {
              assert.equal(m.selected(), selected, `the key closes nothing else: ${why()}`);
              seen.escapes++;
            }
            break;
          }
          case "deliver":
            await m.deliver();
            break;
          case "remote max":
            theirMax = s.max;
            await m.remoteHp({ kind: "set", max: s.max });
            break;
          case "remote both":
            theirMax = s.hp[1]!;
            if (typed !== null && before.now.max === 0 && theirMax > 0) seen.givenWhileTyping++;
            await m.remoteHp({ kind: "set", cur: s.hp[0]!, max: theirMax });
            break;
          case "remote cur":
            await m.remoteHp({ kind: "set", cur: s.cur });
            break;
          case "remote life":
            await m.remoteLife(s.life);
            break;
          case "away and back":
            may = typed === null && askedOf === null ? 0 : 1;
            await m.takeAway();
            if (askedOf !== null) {
              assert.deepEqual(m.sent.slice(before.sent), [{ kind: "set", max: askedOf }], `the number asked about was lost: ${why()}`);
              seen.unanswered++;
            }
            if (typed !== null && Number(typed) !== before.now.max) assert.deepEqual(m.sent.at(-1), { kind: "set", max: Number(typed) }, `the number typed was lost: ${why()}`);
            typed = null;
            await m.bringBack();
            break;
        }
        const now = m.now();
        const sent = m.sent.slice(before.sent);
        if (s.do.startsWith("remote") && askedOf !== null && m.row() === null) {
          const newer: boolean = theirMax !== null && theirMax !== before.now.max && !onItsWay;
          may = newer || typed !== null ? 0 : 1;
          assert.deepEqual(sent, may === 0 ? [] : [{ kind: "set", max: askedOf }], `a question closed from elsewhere: ${why()}`);
          // What is typed since stays in the field, checked below.
          if (typed !== null) seen.sameNumberKept++;
          else if (newer) seen.closedByNewer++;
          else seen.unanswered++;
          assert.ok(newer || now.life !== "alive" || now.cur === 0, why());
        }
        assert.ok(sent.length <= may, `${s.do} sent ${JSON.stringify(sent)}: ${why()}`);
        for (const change of sent) {
          assert.ok(change.kind === "set");
          assert.equal(change.cur, fill ? change.max : undefined, `current HP is sent by Fill alone: ${why()}`);
        }
        // Lowering a maximum lowers HP to it, as ever. Nothing but Fill raises HP, and nothing brings a creature back.
        if (sent.length > 0 && !s.do.startsWith("remote")) {
          assert.equal(now.cur, fill ? now.max : Math.min(before.now.cur, now.max), why());
          assert.equal(now.life, before.now.life, why());
        }
        onItsWay = s.do === "deliver" ? false : onItsWay || sent.length > 0;
        const row = m.row();
        if (row) {
          seen.rows++;
          assert.equal(row.getAttribute("aria-label"), `Max HP ${Number(m.field().value)}`, `the row asks about the number in the field: ${why()}`);
          assert.ok(Number(m.field().value) > now.max && now.life === "alive", why());
          const to = Number(m.field().value);
          assert.ok(typed === null || Number(typed) === to, why());
          assert.equal(m.button("Fill")!.textContent, `Fill: ${to} / ${to}`);
          if (now.max > 0) assert.equal(m.button("Keep")!.textContent, `Keep: ${now.cur} / ${to}`, why());
          else assert.ok(m.button("Keep") === null, why());
        } else {
          assert.equal(m.field().value, typed ?? String(now.max), `the field with no row: ${why()}`);
        }
        if (page.activeElement === m.field() && typed === null && !row) {
          assert.deepEqual([m.field().selectionStart, m.field().selectionEnd], [0, m.field().value.length], `the next key replaces the number: ${why()}`);
        }
      }
    } finally {
      await m.leave();
    }
  });
  const { seed, runs } = runSettings(process.env);
  await fc.assert(run, { seed, numRuns: runs ?? 600 });
  for (const [what, n] of Object.entries(seen)) assert.ok(n >= 5, `the runs hardly met ${what}: ${n}`);
});
