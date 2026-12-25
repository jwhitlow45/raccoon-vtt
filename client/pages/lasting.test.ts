import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import type { FunctionComponent } from "react";
import type { RoomState } from "#shared/model.ts";
import { actor, character, P1, room, scene, token } from "#shared/testutil.ts";
import { quietFailures, reportQuietFailure } from "../lib/quietFailures.ts";
import { RoomScope } from "../state/scope.ts";

/*
 * The count the next step's notice gives way by. Server rendering runs no
 * effects, so the ones lasting.ts sets are caught as they render and run
 * here, as React runs them after a commit.
 */

const captureKey = Symbol.for("room-lasting-layout");
type Effect = () => (() => void) | void;
let effects: Effect[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: Effect) => void effects.push(run);
/** What the count's reader was told since it drew, whose state is caught too. */
let told: number[] = [];
const stateKey = Symbol.for("room-lasting-state");
(globalThis as Record<symbol, unknown>)[stateKey] = (first: () => number) => [first(), (count: number) => void told.push(count)];
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/pages/lasting.ts")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const replaced = source.replaceAll("useLayoutEffect(", 'globalThis[Symbol.for("room-lasting-layout")](');
    assert.ok(replaced !== source, `${url}: the count is a layout effect to catch`);
    const read = replaced.replaceAll("useState(", 'globalThis[Symbol.for("room-lasting-state")](');
    assert.ok(read !== replaced, `${url}: its reader holds the count in a state to catch`);
    return { ...result, source: read };
  },
});

/** The window the notices' layout is read from, a laptop's. */
(globalThis as { window?: unknown }).window = { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) };

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScopeProvider } = await import("../state/scope.ts");
const { lastingSlot, stand, useLasting, useLastingCount } = await import("./lasting.ts");
const { LifeNotice } = await import("../features/announce/LifeNotice.tsx");
const { ViewingNotice } = await import("../features/floors/ViewingNotice.tsx");
const { QuietLoadNotice } = await import("./QuietLoadNotice.tsx");
const { HistoryLoading } = await import("./RoomChrome.tsx");
const { UpdateNotice } = await import("./UpdateNotice.tsx");
const { NOTICE_URGENT } = await import("./noticesFit.ts");

/** The markup of one notice on P1's page and how many it says stand, before and after it leaves. */
function drawn(notice: FunctionComponent, state: Record<string, unknown> = {}, view: RoomState = room()): { markup: string; count: number; left: number } {
  const scope = new RoomScope();
  const s = { view, confirmed: view, you: P1, roomId: "R1", sceneId: "s1", connection: "open", pending: [], ...state };
  const store = { getState: () => s, getInitialState: () => s, subscribe: () => () => {} };
  effects = [];
  const markup = renderToStaticMarkup(
    createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(notice) }) }),
  );
  const stops = effects.map((run) => run());
  const { count } = scope.get(lastingSlot).getState();
  for (const stop of stops) stop?.();
  return { markup, count, left: scope.get(lastingSlot).getState().count };
}

/** Each notice counts exactly while it draws. */
function counts(shows: { markup: string; count: number; left: number }, hides: { markup: string; count: number }): void {
  assert.notEqual(shows.markup, "");
  assert.deepEqual([shows.count, shows.left], [1, 0]);
  assert.deepEqual([hides.markup, hides.count], ["", 0]);
}

describe("which lasting notices say they stand", () => {
  test("a life notice", () => {
    const life = (l: "alive" | "dying") => room({ characters: { thistle: character("thistle", { name: "Thistle", actor: actor({ life: l }) }) } });
    counts(drawn(LifeNotice, {}, life("dying")), drawn(LifeNotice, {}, life("alive")));
  });

  test("a character who is dying is urgent, and one who is stable or dead can wait for a tool", () => {
    const urgent = (l: "dying" | "stable" | "dead") => drawn(LifeNotice, {}, room({ characters: { thistle: character("thistle", { name: "Thistle", actor: actor({ life: l }) }) } })).markup.includes(`${NOTICE_URGENT}=""`);
    assert.deepEqual([urgent("dying"), urgent("stable"), urgent("dead")], [true, false, false]);
  });

  test("the Viewing notice, on a floor other than the one followed", () => {
    const view = room({
      scenes: { s1: scene("s1", { floor: { of: "s1", name: "Ground floor", level: 0 } } as never), up: scene("up", { floor: { of: "s1", name: "Upper floor", level: 1 } } as never) },
      tokens: { thi: token("thi", { name: "Thistle" }) },
    });
    const floorFollow = { sceneId: "s1", tokenId: "thi" };
    counts(drawn(ViewingNotice, { sceneId: "up", floorFollow }, view), drawn(ViewingNotice, { sceneId: "s1", floorFollow }, view));
    assert.equal(drawn(ViewingNotice, { sceneId: "up", floorFollow, you: { memberId: "dm1", role: "dm" } }, view).count, 0, "a DM has none");
  });

  test("a map layer that did not load", () => {
    // A render to markup reads a store's first state, so this one hands over its state now.
    quietFailures.getInitialState = quietFailures.getState;
    const hides = drawn(QuietLoadNotice);
    reportQuietFailure("weather", { subject: "Weather", failure: "failed", retry: () => undefined });
    try {
      counts(drawn(QuietLoadNotice), hides);
    } finally {
      reportQuietFailure("weather", null);
    }
  });

  test("the update's notice, while something on the page waits", () => {
    const waits = { updateWaiting: true, reloadHeld: "typed" };
    counts(drawn(UpdateNotice, waits), drawn(UpdateNotice, { ...waits, reloadHeld: null }));
    assert.equal(drawn(UpdateNotice, { ...waits, viewingAs: true }).count, 0);
  });

  test("the history line, while it is slow and no review stands over it", () => {
    const History = () => createElement(HistoryLoading, { slot: null });
    counts(drawn(History, { history: { slow: true } }), drawn(History, { history: { slow: true }, historyReview: { scope: "play" } }));
    assert.equal(drawn(History).count, 0);
  });

  test("the connection banner and Sound's ask, which live in Room.tsx, by the tests they draw by", () => {
    const source = readFileSync(new URL("./Room.tsx", import.meta.url), "utf8");
    const body = (name: string) => source.slice(source.indexOf(`function ${name}(`)).split("\n}\n")[0]!;
    assert.match(body("Banner"), /const shows = due && !held;\s+useLasting\(shows\);[^]*if \(!shows\) return null;/);
    assert.match(body("SoundAskNotice"), /useLasting\(ask\.asking\);\s+if \(!ask\.asking\) return null;/);
  });
});

test("a notice that comes in the same commit as the count's reader is counted before the page paints, and so is each after it", () => {
  const scope = new RoomScope();
  const Standing = () => (useLasting(true), null);
  const Reader = () => createElement("b", null, useLastingCount());
  effects = [];
  told = [];
  const markup = renderToStaticMarkup(createElement(RoomScopeProvider, { scope, children: [createElement(Standing, { key: "a" }), createElement(Reader, { key: "b" })] }));
  assert.equal(markup, "<b>0</b>");
  const stops = effects.map((run) => run());
  assert.deepEqual(told, [1]);
  stops[0]?.();
  assert.deepEqual(told, [1, 0]);
  stops[1]?.();
  stand(scope.get(lastingSlot));
  assert.deepEqual(told, [1, 0], "a reader that left hears no more");
});

test("two notices count as two, and one's stop run twice takes only its own away", () => {
  const lasting = new RoomScope().get(lastingSlot);
  const first = stand(lasting);
  const second = stand(lasting);
  assert.equal(lasting.getState().count, 2);
  first();
  first();
  assert.equal(lasting.getState().count, 1);
  second();
  assert.equal(lasting.getState().count, 0);
});
