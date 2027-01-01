import { fakeWindow, page, PageInput, place, settled, type PageElement } from "../../components/testing/dom.ts";
import { createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { trackNumberEntry } from "../../lib/numberEntry.ts";
import { RoomScopeProvider } from "../../state/scope.ts";
import { RoomProvider } from "../../state/view.ts";
import type { Window } from "./testing.ts";

/** Fields and editors drawn over a window's room (testing.ts), pressed and typed in as a person does. Nothing here runs in the app. */

trackNumberEntry(page as never, fakeWindow as never);
Object.assign(globalThis, { HTMLInputElement: PageInput });

let drawn: (() => Promise<void>)[] = [];
/** Takes all that was drawn off the page, for the end of a test. */
export async function clear(): Promise<void> {
  for (const go of drawn) await go();
  drawn = [];
}

/** Draws `what` over the window's room. The answer takes it off the page again. */
export async function draw(w: Window, what: FunctionComponent): Promise<() => Promise<void>> {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(what) }) }));
  await settled();
  let on = true;
  const go = async () => {
    if (!on) return;
    on = false;
    root.unmount();
    await settled();
    at.remove();
  };
  drawn.push(go);
  return go;
}

export const button = (words: string) => page.querySelectorAll("button").find((b) => b.textContent.startsWith(words)) as PageElement | undefined;
/** The field its label names, by the label's `for`. */
export const field = (label: string) => {
  const id = page.querySelectorAll("label").find((l) => l.textContent === label)?.getAttribute("for");
  return [...page.querySelectorAll("input"), ...page.querySelectorAll("textarea")].find((i) => (id ? i.getAttribute("id") === id : i.getAttribute("aria-label") === label)) as PageInput;
};
/** Puts `text` in a field in place of all it holds, as a person does who selects it first. */
export async function write(field: PageInput, text: string): Promise<void> {
  field.focus();
  field.setSelectionRange(0, field.value.length);
  field.typed(text);
  await settled();
}
/** The versions shown to choose from. */
export const figures = () => page.querySelectorAll("figure").map((f) => f.textContent);
/** What the page's status lines say. */
export const words = () => page.querySelectorAll('[role="status"]').map((e) => e.textContent).filter((t) => t !== "");
