import * as React from "react";
import type { ReactElement, ReactNode } from "react";

/**
 * Runs hooks for real with no page to draw on, for a test of what a hook
 * does over several renders, its effects included, which a render to markup
 * never reaches (drawn.ts). `mount` runs a component's own hooks and hands
 * back what it returned, such as its element tree, without rendering that.
 * A test that needs a child's hooks too calls the child inside the mounted
 * function. `providers` are provider elements, such as a RoomProvider's, whose
 * values the hooks read.
 *
 * It keeps React's order. A state set outside a render waits for `settle`,
 * which a test calls where React would render: as the event that set it
 * ends. In each commit the layout effects run before the others, and every
 * effect that goes is cleaned up before any new one runs.
 */
export type Mounted<R> = { readonly now: R; unmount(): void };

type Deps = readonly unknown[] | undefined;
type EffectCell = { kind: "layout" | "passive"; run: () => unknown; deps: Deps; due: boolean; undo: (() => void) | null };
type Fiber = { render(): unknown; result: unknown; cells: unknown[]; at: number; dirty: boolean; gone: boolean };

const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

const same = (a: Deps, b: Deps) => a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export function hookPage(...providers: readonly ReactElement[]): { mount<R>(component: () => R): Mounted<R>; settle(): void } {
  const fibers: Fiber[] = [];
  const provided = new Map(providers.map((p) => [p.type as unknown, (p.props as { value: unknown }).value]));
  let ids = 0;
  let drawing: Fiber | null = null;

  function cell<T>(make: () => T): T {
    const fiber = drawing!;
    const i = fiber.at++;
    if (i === fiber.cells.length) fiber.cells.push(make());
    return fiber.cells[i] as T;
  }
  function effect(kind: EffectCell["kind"], run: () => unknown, deps: Deps): void {
    const e = cell<EffectCell>(() => ({ kind, run, deps: undefined, due: true, undo: null }));
    if (!e.due && same(e.deps, deps)) return;
    Object.assign(e, { run, deps, due: true });
  }
  function memo<T>(make: () => T, deps: Deps): T {
    const m = cell<{ value: T; deps: Deps }>(() => ({ value: make(), deps }));
    if (!same(m.deps, deps)) Object.assign(m, { value: make(), deps });
    return m.value;
  }
  const hooks = {
    useState<S>(initial: S | (() => S)) {
      const fiber = drawing!;
      const state = cell(() => {
        const made = { value: typeof initial === "function" ? (initial as () => S)() : initial, set: (_next: S | ((was: S) => S)) => {} };
        made.set = (next) => {
          const value = typeof next === "function" ? (next as (was: S) => S)(made.value) : next;
          if (Object.is(value, made.value)) return;
          made.value = value;
          fiber.dirty = true;
        };
        return made;
      });
      return [state.value, state.set];
    },
    useRef: <T>(value: T) => cell(() => ({ current: value })),
    useMemo: memo,
    useCallback: <T>(fn: T, deps: Deps) => memo(() => fn, deps),
    useContext: (context: { _currentValue: unknown }) => (provided.has(context) ? provided.get(context) : context._currentValue),
    useId: () => cell(() => ({ id: `id${(ids += 1)}` })).id,
    // Read by each render and not watched, so a store that changes needs a state set too.
    useSyncExternalStore: <T>(_subscribe: unknown, get: () => T) => get(),
    useDebugValue() {},
    useEffect: (run: () => unknown, deps?: readonly unknown[]) => effect("passive", run, deps),
    useLayoutEffect: (run: () => unknown, deps?: readonly unknown[]) => effect("layout", run, deps),
  };

  const effects = (fiber: Fiber, kind: EffectCell["kind"]) => fiber.cells.filter((c): c is EffectCell => (c as Partial<EffectCell>).kind === kind);
  function commit(drawn: readonly Fiber[]): void {
    for (const kind of ["layout", "passive"] as const) {
      const due = drawn.flatMap((fiber) => effects(fiber, kind)).filter((e) => e.due);
      for (const e of due) {
        e.undo?.();
        e.undo = null;
      }
      for (const e of due) {
        e.due = false;
        const undo = e.run();
        e.undo = typeof undo === "function" ? (undo as () => void) : null;
      }
    }
  }
  function draw(fiber: Fiber): void {
    const before = internals.H;
    drawing = fiber;
    internals.H = hooks;
    fiber.at = 0;
    fiber.dirty = false;
    try {
      fiber.result = fiber.render();
    } finally {
      internals.H = before;
      drawing = null;
    }
  }
  function settle(): void {
    for (let left = 50; ; left--) {
      const dirty = fibers.filter((f) => f.dirty && !f.gone);
      if (dirty.length === 0) return;
      if (left === 0) throw new Error("the hooks never settle");
      dirty.forEach(draw);
      commit(dirty);
    }
  }
  return {
    settle,
    mount<R>(component: () => R): Mounted<R> {
      const fiber: Fiber = { render: component, result: undefined, cells: [], at: 0, dirty: true, gone: false };
      fibers.push(fiber);
      settle();
      return {
        get now() {
          return fiber.result as R;
        },
        unmount() {
          fiber.gone = true;
          for (const kind of ["layout", "passive"] as const) for (const e of effects(fiber, kind)) e.undo?.();
        },
      };
    },
  };
}

/** Every element in a tree as a component returned it, its props that hold elements (a footer, a status) included, in reading order. */
export function elementsIn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!React.isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Object.values(node.props).flatMap((value) => elementsIn(value as ReactNode))];
}
