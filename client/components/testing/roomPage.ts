import { page, PageElement, PageInput, place, settled } from "./dom.ts";
import type { ReactNode } from "react";
import type { RoomState } from "#shared/model.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { RoomScope, RoomScopeProvider } from "../../state/scope.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";
import type { You } from "../../state/types.ts";
import { RoomProvider } from "../../state/view.ts";

/*
 * Parts of the Room page on a small live page (dom.ts), in a room of their
 * own, for a test that has to press them. The page knows no layout:
 * everything is 44 px tall and as wide as `widths` says, which is nothing
 * unless the test gives a slot of a tool's options a width of its own. A
 * tool's options have `room` for all they hold.
 */

/** The width of a slot's copy, by its id and form as the strip measures them ("shape:compact"). */
export const widths: Record<string, number> = {};

Object.assign(globalThis, { HTMLInputElement: PageInput, CSS: { escape: (id: string) => id }, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
// No canvas measures a text here (canvas/measureText.ts goes by a width a letter then).
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });

PageElement.prototype.getBoundingClientRect = function (this: PageElement) {
  const width = widths[this.getAttribute("data-measure") ?? ""] ?? 0;
  return { left: 0, top: 0, right: width, bottom: 44, width, height: 44 };
};

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { OptionsFrameContext } = await import("../../features/measure/controls.tsx");

const ended: (() => void)[] = [];

/** Takes every page drawn since away, for afterEach. */
export function endPages(): void {
  for (const end of ended.splice(0)) end();
}

/** The buttons or fields of a name, as they are drawn and not as the hidden copies that are measured. */
export function named(root: PageElement, tag: "button" | "input", name: RegExp): PageElement[] {
  return root.querySelectorAll(tag).filter((el) => name.test(el.getAttribute("aria-label") ?? el.textContent) && !measures(el));
}

function measures(el: PageElement): boolean {
  for (let at: PageElement | null = el; at; at = at.parentElement) if (at.hasAttribute("data-measure")) return true;
  return false;
}

export function roomPage(state: RoomState, you: You) {
  const store = createRoomStore({ roomId: "R1", you, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  store.applySnapshot(new LocalServer(state, you).hello({ resumeFrom: store.prepareHello().resumeFrom }));
  const scope = new RoomScope();
  const sent: unknown[] = [];
  const actions = { dispatch: (op: unknown) => (sent.push(op), 1), newId: () => "new", sendEph: () => {} };
  const at = place();
  // The tool's own button, where focus goes when nothing in the row is left to take it.
  const bar = place();
  const toolButton = page.createElement("button");
  bar.root.appendChild(toolButton);
  const root = createRoot(at.root as never);
  ended.push(() => {
    root.unmount();
    at.remove();
    bar.remove();
  });
  /** The room as another device has changed it. */
  const changes = async (next: RoomState) => {
    store.applySnapshot(new LocalServer(next, you).hello({ resumeFrom: store.prepareHello().resumeFrom }));
    await settled();
  };
  const draw = async (node: ReactNode, room = 4000) => {
    const frame = { room, arrangement: "row", popover: { bound: () => ({ left: 0, top: 0, right: 1000, bottom: 1000 }), rise: null, gap: () => 8 }, line: null, tucked: false, covered: false, show() {}, raise() {}, task() {}, rowless() {}, describe() {}, toolButton: () => toolButton };
    root.render(
      h(RoomProvider, {
        store: store.store,
        actions: actions as never,
        ui: store.ui,
        assets: { url: () => "" } as never,
        children: h(RoomScopeProvider, { scope, children: h(OptionsFrameContext.Provider, { value: frame as never }, node) }),
      }),
    );
    await settled();
  };
  return { store, scope, sent, actions, root: at.root, toolButton, changes, draw };
}
