import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHECK_HEIGHT, checkSize, humanCheck, type CheckShown, type TurnstileApi } from "./humanCheck.ts";
import { FakeTurnstile } from "./testing/fakeTurnstile.ts";

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

function start(load?: () => Promise<TurnstileApi>) {
  const script = new FakeTurnstile();
  const tokens: (string | null)[] = [];
  const shown: CheckShown[] = [];
  const check = humanCheck({
    box: {} as HTMLElement,
    siteKey: "key",
    load: load ?? (() => Promise.resolve(script)),
    onToken: (token) => tokens.push(token),
    onShown: (now) => shown.push(now),
  });
  return { script, tokens, shown, check };
}

describe("the human check's size", () => {
  test("is compact under Cloudflare's 300 px and flexible from there", () => {
    assert.equal(checkSize(299.9), "compact");
    assert.equal(checkSize(300), "flexible");
    assert.equal(checkSize(1), "compact");
    assert.deepEqual(CHECK_HEIGHT, { flexible: 65, compact: 140 });
  });

  test("a box that is not laid out decides nothing", async () => {
    assert.equal(checkSize(0), null);
    assert.equal(checkSize(Number.NaN), null);
    const { script, shown, check } = start();
    check.fit(0);
    await settled();
    assert.deepEqual([script.widgets.length, shown.length], [0, 0]);
    check.fit(244);
    await settled();
    check.fit(0);
    await settled();
    assert.deepEqual(script.standing().map((w) => w.size), ["compact"], "a form hidden for a moment keeps its widget");
  });
});

describe("the human check as its box changes width", () => {
  test("a rotation to a narrow box removes the widget, gives its token up and draws the compact one, and back again", async () => {
    const { script, tokens, shown, check } = start();
    check.fit(492);
    await settled();
    script.standing()[0]!.token("first");
    assert.deepEqual(tokens, ["first"], "the first drawing clears nothing");
    check.fit(244);
    assert.deepEqual(tokens, ["first", null], "the token goes at once, before the new widget is drawn");
    assert.deepEqual(script.standing(), []);
    await settled();
    assert.deepEqual(script.standing().map((w) => w.size), ["compact"]);
    script.standing()[0]!.token("second");
    check.fit(492);
    await settled();
    assert.deepEqual(script.standing().map((w) => w.size), ["flexible"]);
    assert.deepEqual(tokens, ["first", null, "second", null]);
    assert.deepEqual(shown.map((s) => `${s.size} ${s.phase}`), ["flexible loading", "flexible ready", "compact loading", "compact ready", "flexible loading", "flexible ready"]);
  });

  test("a width that calls for the same size keeps the widget and its token", async () => {
    const { script, tokens, shown, check } = start();
    check.fit(324);
    await settled();
    script.standing()[0]!.token("kept");
    for (const width of [308, 300, 960, 324]) check.fit(width);
    await settled();
    assert.equal(script.widgets.length, 1);
    assert.deepEqual(tokens, ["kept"]);
    assert.equal(shown.length, 2);
  });

  test("a removed widget's late answers are ignored", async () => {
    const { script, tokens, check } = start();
    check.fit(492);
    await settled();
    const first = script.standing()[0]!;
    check.fit(244);
    await settled();
    first.token("stale");
    assert.deepEqual(tokens, [null]);
    script.standing()[0]!.token("fresh");
    first.expire();
    first.fail();
    assert.deepEqual(tokens, [null, "fresh"], "an old widget's expiry does not take the new one's token");
    check.stop();
    script.widgets[1]!.token("after");
    assert.deepEqual(tokens, [null, "fresh"]);
  });

  test("the standing widget's expiry and error take its token", async () => {
    const { script, tokens, check } = start();
    check.fit(492);
    await settled();
    const widget = script.standing()[0]!;
    widget.token("one");
    widget.expire();
    widget.token("two");
    widget.fail();
    assert.deepEqual(tokens, ["one", null, "two", null]);
  });
});

describe("the human check's script", () => {
  test("a width that changed the size while the script loaded draws one widget, at the last size", async () => {
    const script = new FakeTurnstile();
    let arrive = (_: TurnstileApi) => {};
    const loaded = new Promise<TurnstileApi>((resolve) => (arrive = resolve));
    const { check } = start(() => loaded);
    check.fit(492);
    check.fit(244);
    arrive(script);
    await settled();
    assert.deepEqual(script.widgets.map((w) => w.size), ["compact"]);
  });

  test("a stop before the script arrives draws nothing", async () => {
    const { script, shown, check } = start();
    check.fit(492);
    check.stop();
    await settled();
    check.fit(244);
    await settled();
    assert.equal(script.widgets.length, 0);
    assert.deepEqual(shown, [{ size: "flexible", phase: "loading" }]);
  });

  test("a script that does not load says so, and only for the size still shown", async () => {
    const { shown, check } = start(() => Promise.reject(new Error("offline")));
    check.fit(492);
    check.fit(244);
    await settled();
    assert.deepEqual(shown.map((s) => `${s.size} ${s.phase}`), ["flexible loading", "compact loading", "compact failed"]);
  });
});
