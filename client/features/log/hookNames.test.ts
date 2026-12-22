import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, LogEvent, RoomState } from "#shared/model.ts";
import { DM, room, token } from "#shared/testutil.ts";

/*
 * The area reminder and teleport toasts name a creature as the board does,
 * a DM's bracketed number included (the Names contract, N1), read by the
 * hooks themselves, so a hook that drops the label map fails here. Server
 * rendering runs no effects and keeps no refs, so each hook's effects are
 * caught as they render and run here, and its refs live across renders, as
 * a mounted component's would.
 */

const HOOKS = ["/areas/useAreaReminders.ts", "/movement/toasts.ts"];
let effects: (() => void)[] = [];
const refs: { current: unknown }[] = [];
let refAt = 0;
const g = globalThis as Record<symbol, unknown>;
g[Symbol.for("names-effect")] = (run: () => void) => effects.push(run);
g[Symbol.for("names-ref")] = (initial: unknown) => (refs[refAt++] ??= { current: initial });
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!HOOKS.some((end) => url.endsWith(end))) return result;
    // A .ts file comes as bytes.
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const replaced = source.replaceAll("useEffect(", 'globalThis[Symbol.for("names-effect")](').replaceAll("useRef<Set<string> | null>(", "useRef(").replaceAll("useRef(", 'globalThis[Symbol.for("names-ref")](');
    assert.ok(replaced.includes("names-effect") && replaced.includes("names-ref"), `${url}: the hook's effect and ref are caught`);
    return { ...result, source: replaced };
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useAreaReminders } = await import("../areas/useAreaReminders.ts");
const { useTeleportToasts } = await import("../movement/toasts.ts");

/** The DM's copy: three Goblin Warriors the party has not met, read (1), (2) and (3) on the board. */
function warriors(log: LogEntry[]): RoomState {
  const warrior = (id: string, x: number) => token(id, { name: "Goblin Warrior", x });
  return room({ tokens: { w1: warrior("w1", 1), w2: warrior("w2", 2), w3: warrior("w3", 3) }, log });
}

const line = (id: string, data: LogEvent): LogEntry => ({ id, at: "2026-12-22T20:00:00.000Z", kind: "event", data });

/** The toasts the hooks give once the lines arrive after the first look, which learns the log as history. */
function toasts(arrived: LogEntry[]): string[] {
  const notes: string[] = [];
  const ui = { notify: (text: string) => notes.push(text) };
  let state = { view: warriors([]), floorView: warriors([]), you: DM, sceneId: "s1", local: { selectedIds: [], multi: false } };
  const store = createStore(() => state);
  function Hooks() {
    useAreaReminders();
    useTeleportToasts("dm");
    return null;
  }
  const draw = () => {
    effects = [];
    refAt = 0;
    // A render to markup reads a store's initial state, so the store is handed over reading its state now.
    const now = { getState: store.getState, getInitialState: store.getState, subscribe: store.subscribe };
    renderToStaticMarkup(createElement(RoomProvider, { store: now as never, actions: {} as never, ui: ui as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Hooks) }) }));
    for (const run of effects) run();
  };
  draw();
  state = { ...state, view: warriors(arrived), floorView: warriors(arrived) };
  store.setState(state, true);
  draw();
  return notes;
}

test("an area reminder toast names an unmet creature by its bracketed number", () => {
  assert.deepEqual(toasts([line("1:0", { type: "area", templateId: "sg", tokenId: "w3", trigger: "turnEnd", area: "Spirit Guardians" })]), ["Goblin Warrior (3) ended its turn in Spirit Guardians."]);
});

test("a teleport toast names an unmet creature by its bracketed number", () => {
  assert.deepEqual(toasts([line("1:0", { type: "teleport", tokenId: "w2", past: "wall" })]), ["Goblin Warrior (2) teleported past a wall."]);
});
