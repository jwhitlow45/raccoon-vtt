import { page, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createStore } from "zustand/vanilla";
import { P1, room } from "#shared/testutil.ts";

// A device that keeps nothing starts every fold open, so this one keeps what it is given.
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useFailFold } = await import("./cardFolds.ts");

function Fold(props: { row: string }) {
  const fold = useFailFold(props.row);
  return createElement("button", { type: "button", "aria-expanded": fold.open, onClick: fold.onToggle }, props.row);
}

/** One page, on which the cards' rows are drawn and drawn again. */
function onPage(t: TestContext) {
  const store = createStore(() => ({ view: room({}), you: P1, roomId: "r1", sceneId: "s1", connection: "open", local: { selectedIds: [], multi: false } }));
  kept.clear();
  const scope = new RoomScope();
  const at = place();
  const root = createRoot(at.root as never);
  t.after(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  return {
    async draw(...rows: string[]) {
      root.render(
        createElement(RoomProvider, {
          store: store as never,
          actions: {} as never,
          ui: {} as never,
          assets: { url: () => "" } as never,
          children: createElement(RoomScopeProvider, { scope, children: rows.map((row) => createElement(Fold, { key: row, row })) }),
        }),
      );
      await settled();
    },
    tap: (row: string) => pointer(page.body.querySelectorAll("button").find((b) => b.textContent === row)!),
    open: () => page.body.querySelectorAll("button").filter((b) => b.getAttribute("aria-expanded") === "true").map((b) => b.textContent),
  };
}

test("Fail instead opens for one creature of one request, and stays so as the card goes and comes", async (t) => {
  const p = onPage(t);
  await p.draw("r1:thorn", "r1:bob");
  assert.deepEqual(p.open(), []);
  await p.tap("r1:thorn");
  assert.deepEqual(p.open(), ["r1:thorn"]);
  await p.draw();
  await p.draw("r1:thorn", "r1:bob");
  assert.deepEqual(p.open(), ["r1:thorn"]);
});

test("a new request starts as this device last left one", async (t) => {
  const p = onPage(t);
  await p.draw("r1:thorn");
  await p.tap("r1:thorn");
  await p.draw("r1:thorn", "r2:thorn");
  assert.deepEqual(p.open(), ["r1:thorn", "r2:thorn"]);
  await p.tap("r2:thorn");
  assert.deepEqual(p.open(), ["r1:thorn"]);
  await p.draw("r1:thorn", "r2:thorn", "r3:thorn");
  assert.deepEqual(p.open(), ["r1:thorn"]);
});
