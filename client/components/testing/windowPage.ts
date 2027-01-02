import { PageInput, place, settled } from "./dom.ts";
import { createElement as h, type ReactNode } from "react";
import type { ClientOp } from "#shared/protocol.ts";
import type { Window } from "../../features/edits/testing.ts";
import { RoomScopeProvider } from "../../state/scope.ts";
import { RoomProvider } from "../../state/view.ts";

/*
 * A part of the Room page on a small live page (dom.ts), drawn for one window
 * of a room (features/edits/testing.ts), for a test that presses it while
 * another DM's changes come and go. The page knows no layout and scrolls
 * nothing, so a test that needs either says so over what is set here.
 */
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  addEventListener() {},
  removeEventListener() {},
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

const { createRoot } = await import("react-dom/client");

const ended: (() => void)[] = [];

/** Takes every page drawn since away, with its window's scope. */
export function leave(): void {
  for (const end of ended.splice(0)) end();
}

export async function windowPage(w: Window, node: ReactNode, ui: unknown = w.ui) {
  const at = place();
  const root = createRoot(at.root as never);
  ended.push(() => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  });
  root.render(h(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: ui as never, assets: { url: () => "/map.png" } as never, children: h(RoomScopeProvider, { scope: w.scope, children: node }) }));
  await settled();
  return {
    root: at.root,
    /** The other DM's changes reach the room, and this page where it is there to hear them. */
    other: async (...ops: ClientOp[]) => {
      for (const op of ops) w.server.change(op);
      w.hear();
      await settled();
    },
    /** What this page sent reaches the room, and its answers this page. */
    lands: async () => (w.answerAll(), await settled()),
  };
}
