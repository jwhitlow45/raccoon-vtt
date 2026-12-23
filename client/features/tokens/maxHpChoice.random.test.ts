import { assertFocus, page, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { LifeState } from "#shared/model.ts";
import { runSettings } from "#shared/propertyTestutil.ts";
import { ogre } from "./maxHpTestutil.ts";

/*
 * The Max HP field and its choice under any order of what a person and
 * everyone else may do. Two things may never happen: HP changing without
 * the person's choice, and a number they typed being lost.
 */

const typing = fc.record({ do: fc.constant("type" as const), text: fc.constantFrom("3", "5", "12", "24", "30") });
const leaving = fc.record({ do: fc.constant("leave" as const), by: fc.constantFrom("Enter", "Tab", "tap") });
const step = fc.oneof(
  { weight: 2, arbitrary: typing },
  { weight: 1, arbitrary: leaving },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("answer" as const), name: fc.constantFrom("Fill" as const, "Keep" as const, "Cancel" as const), by: fc.constantFrom("click", "tap without focus", "Enter") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("Escape" as const), on: fc.constantFrom("field", "row") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("focus" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("deliver" as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote max" as const), max: fc.constantFrom(0, 5, 12, 24, 40) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote cur" as const), cur: fc.constantFrom(0, 1, 5) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("remote life" as const), life: fc.constantFrom<LifeState>("alive", "dying", "dead") }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("away and back" as const) }) },
);
/** A number typed is mostly entered next, so the runs meet the row often. */
const steps = fc.array(fc.oneof({ weight: 1, arbitrary: fc.tuple(typing, leaving) }, { weight: 2, arbitrary: fc.tuple(step) }), { maxLength: 14 }).map((parts) => parts.flat());

test("no order of typing, answering, leaving and changes from elsewhere changes HP unasked or loses a typed number", async () => {
  const seen = { rows: 0, fills: 0, keeps: 0, sentAlone: 0, closedElsewhere: 0 };
  const run = fc.asyncProperty(fc.constantFrom([10, 10], [7, 10], [0, 0]), steps, async ([cur, max], order) => {
    const m = await ogre({ cur: cur!, max: max! });
    /** What the person typed and has not entered, or null. */
    let typed: string | null = null;
    const why = () => `${JSON.stringify(order)} at ${JSON.stringify(m.now())}, sent ${JSON.stringify(m.sent)}`;
    try {
      for (const s of order) {
        const before = { sent: m.sent.length, now: m.now(), row: m.row()?.getAttribute("aria-label") ?? null };
        let may = 0;
        let fill = false;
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
          case "focus":
            m.field().focus();
            await settled();
            break;
          case "leave":
            if (page.activeElement !== m.field()) break;
            // A number entered is sent, or asked about, and never both.
            may = typed === null ? 0 : 1;
            if (s.by === "tap") await pointer(m.elsewhere);
            else await press(s.by);
            if (typed !== null && m.row() !== null && m.sent.length > before.sent) assert.fail(`sent and asked: ${why()}`);
            if (typed !== null && m.row() === null && Number(typed) !== before.now.max) {
              assert.deepEqual(m.sent.at(-1), { kind: "set", max: Number(typed) }, `the number typed was lost: ${why()}`);
              seen.sentAlone++;
            }
            typed = null;
            break;
          case "answer": {
            const button = m.button(s.name);
            if (!button) break;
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
            const on = s.on === "field" ? m.field() : m.words();
            if (!on || (s.on === "field" && page.activeElement !== on)) break;
            on.focus();
            await settled();
            await press("Escape");
            typed = null;
            break;
          }
          case "deliver":
            await m.deliver();
            break;
          case "remote max":
            await m.remoteHp({ kind: "set", max: s.max });
            break;
          case "remote cur":
            await m.remoteHp({ kind: "set", cur: s.cur });
            break;
          case "remote life":
            await m.remoteLife(s.life);
            break;
          case "away and back":
            may = typed === null ? 0 : 1;
            await m.takeAway();
            if (typed !== null && Number(typed) !== before.now.max) assert.deepEqual(m.sent.at(-1), { kind: "set", max: Number(typed) }, `the number typed was lost: ${why()}`);
            typed = null;
            await m.bringBack();
            break;
        }
        const now = m.now();
        const sent = m.sent.slice(before.sent);
        assert.ok(sent.length <= may, `${s.do} sent ${JSON.stringify(sent)}: ${why()}`);
        for (const change of sent) {
          assert.ok(change.kind === "set");
          assert.equal(change.cur, fill ? change.max : undefined, `current HP is sent by Fill alone: ${why()}`);
        }
        // Lowering a maximum lowers HP to it, as ever. Nothing but Fill raises HP, and nothing brings a creature back.
        if (sent.length > 0) {
          assert.equal(now.cur, fill ? now.max : Math.min(before.now.cur, now.max), why());
          assert.equal(now.life, before.now.life, why());
        }
        const row = m.row();
        if (row) {
          seen.rows++;
          assert.equal(row.getAttribute("aria-label"), `Max HP ${m.field().value}`, `the row asks about the number in the field: ${why()}`);
          assert.ok(Number(m.field().value) > now.max && now.life === "alive", why());
          assert.equal(typed, null, why());
          assert.equal(m.button("Fill")!.textContent, `Fill: ${m.field().value} / ${m.field().value}`);
          if (now.max > 0) assert.equal(m.button("Keep")!.textContent, `Keep: ${now.cur} / ${m.field().value}`, why());
          else assert.ok(m.button("Keep") === null, why());
        } else {
          if (before.row !== null && s.do.startsWith("remote")) seen.closedElsewhere++;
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
  await fc.assert(run, { seed, numRuns: runs ?? 400 });
  for (const [what, n] of Object.entries(seen)) assert.ok(n >= 5, `the runs hardly met ${what}: ${n}`);
});
