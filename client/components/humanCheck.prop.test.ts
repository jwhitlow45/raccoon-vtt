import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { runSettings } from "#shared/propertyTestutil.ts";
import { checkSize, humanCheck, type CheckShown, type CheckSize, type TurnstileApi } from "./humanCheck.ts";
import { FakeTurnstile, type FakeWidget } from "./testing/fakeTurnstile.ts";

/*
 * Random sequences of widths, script loads and failures, tokens, expiries,
 * late answers of removed widgets, resets and stops. Named invariants:
 * - ONE_WIDGET: at most one widget stands, and none after a stop.
 * - FITS: the widget that stands has the size of the last width above 0.
 * - OWN_TOKEN: a token the form holds is one the standing widget gave.
 * - KEPT: a width that keeps the size neither draws nor clears.
 * - TOLD: an error of the standing widget shows as a check that failed, and a form with a token never shows one.
 * - PLACE: focus in the check stays in it through every redraw, and focus anywhere else is left there.
 */

type Step =
  | { t: "width"; width: number }
  | { t: "script"; ok: boolean }
  | { t: "token" | "expire" | "fail"; of: "standing" | "removed"; nth: number }
  | { t: "focus"; on: "widget" | "elsewhere" | "nothing" }
  | { t: "reset" }
  | { t: "stop" };

const width = fc.oneof(fc.constantFrom(0, 244, 299, 299.5, 300, 308, 492), fc.integer({ min: 1, max: 960 }));
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ t: fc.constant("width" as const), width }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("script" as const), ok: fc.boolean() }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constantFrom("token" as const, "expire" as const, "fail" as const), of: fc.constantFrom("standing" as const, "removed" as const), nth: fc.nat(8) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("focus" as const), on: fc.constantFrom("widget" as const, "elsewhere" as const, "nothing" as const) }) },
  { weight: 1, arbitrary: fc.constant({ t: "reset" as const }) },
  { weight: 1, arbitrary: fc.constant({ t: "stop" as const }) },
);

/** The form's side, as useTurnstile holds it: the token, and a fresh check at each reset. */
class Form {
  readonly script = new FakeTurnstile();
  token: string | null = null;
  clears = 0;
  stopped = false;
  size: CheckSize | null = null;
  shown: CheckShown | null = null;
  given = 0;
  readonly gaveIt = new Map<string, FakeWidget>();
  private loads: { arrive(api: TurnstileApi): void; fail(err: Error): void }[] = [];
  private lastWidth = 0;
  private readonly check = this.start();

  private start() {
    return humanCheck({
      box: {} as HTMLElement,
      siteKey: "key",
      load: () => new Promise<TurnstileApi>((arrive, fail) => this.loads.push({ arrive, fail })),
      onToken: (token) => {
        this.token = token;
        if (token === null) this.clears++;
      },
      onShown: (shown) => (this.shown = shown),
      hasFocus: () => this.script.hasFocus(),
      takeFocus: () => this.script.takeFocus(),
    });
  }

  async run(step: Step): Promise<void> {
    const focus = this.script.focus;
    const inside = this.script.hasFocus();
    await this.take(step);
    if (step.t === "focus" || step.t === "stop") return;
    if (inside) assert.ok(this.script.hasFocus(), "PLACE");
    else assert.equal(this.script.focus, focus, "PLACE");
  }

  private async take(step: Step): Promise<void> {
    if (step.t === "width") {
      const next = checkSize(step.width);
      const before = { drawn: this.script.widgets.length, loads: this.loads.length, clears: this.clears, token: this.token, shown: this.shown };
      this.check.fit(step.width);
      if (next !== null) this.lastWidth = step.width;
      if (next === null || next === this.size || this.stopped) {
        assert.deepEqual({ drawn: this.script.widgets.length, loads: this.loads.length, clears: this.clears, token: this.token, shown: this.shown }, before, "KEPT");
      } else {
        if (this.size !== null) assert.equal(this.token, null, "a redraw gives the token up");
        this.size = next;
      }
    } else if (step.t === "script") {
      for (const load of this.loads.splice(0)) step.ok ? load.arrive(this.script) : load.fail(new Error("offline"));
    } else if (step.t === "reset") {
      if (this.stopped) return;
      const drawn = this.script.widgets.length;
      this.check.again();
      assert.deepEqual({ standing: this.script.standing(), drawn: this.script.widgets.length }, { standing: [], drawn }, "a fresh check waits for its script");
      if (this.size !== null) assert.equal(this.token, null, "a fresh check gives the spent token up");
    } else if (step.t === "focus") {
      this.script.focus = step.on === "widget" ? (this.script.standing()[0] ?? this.script.focus) : step.on === "nothing" ? null : step.on;
    } else if (step.t === "stop") {
      this.check.stop();
      this.token = null;
      this.stopped = true;
    } else {
      const from = this.script.widgets.filter((w) => w.removed === (step.of === "removed"));
      const widget = from[step.nth % Math.max(1, from.length)];
      if (!widget) return;
      if (step.t !== "token") widget[step.t]();
      else {
        const token = `t${++this.given}`;
        this.gaveIt.set(token, widget);
        widget.token(token);
      }
      if (step.t === "fail" && !widget.removed) assert.equal(this.shown?.phase, "failed", "TOLD");
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  holds(): void {
    const standing = this.script.standing();
    assert.ok(standing.length <= (this.stopped ? 0 : 1), "ONE_WIDGET");
    if (standing[0]) assert.equal(standing[0].size, checkSize(this.lastWidth), "FITS");
    if (this.shown && !this.stopped && this.size) assert.equal(this.shown.size, this.size, "FITS: the height held");
    if (this.token !== null) assert.equal(this.gaveIt.get(this.token), standing[0], "OWN_TOKEN");
    if (this.token !== null) assert.ok(standing[0], "OWN_TOKEN: its widget stands");
    if (this.token !== null) assert.equal(this.shown?.phase, "ready", "TOLD");
  }
}

describe("the human check over random play", () => {
  test("one widget stands, at its box's size, and the form's token is always its own", async () => {
    const { seed, runs } = runSettings(process.env);
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
        const form = new Form();
        for (const s of steps) {
          await form.run(s);
          form.holds();
        }
      }),
      { seed, numRuns: runs ?? 400 },
    );
  });
});
