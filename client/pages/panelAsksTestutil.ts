import { fakeWindow, page, PageElement, PageEvent, type PageInput, type PageNode, place, pointer, press, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { DM } from "#shared/testutil.ts";
import { LocalServer } from "../dev/localServer.ts";
import { leaveFieldFirst } from "../lib/fieldFirst.ts";
import { createRoomStore } from "../state/store.ts";
import { applyTestHistory, FakeClock } from "../state/testing.ts";

// The Menu's About page reads a text file, as the build gives it.
registerHooks({ load: (url, context, next) => (/\.md(\?|$)/.test(url) ? { format: "module", source: 'export default "";', shortCircuit: true } : next(url, context)) });

const { createElement, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomUi, useRoomView } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { panelById, subpageBack } = await import("../features/panels.ts");
const { useBackClose } = await import("../lib/backClose.ts");
const { Sheet } = await import("../components/Sheet.tsx");
const { SheetHeader } = await import("../components/SheetHeader.tsx");
const { PanelBody } = await import("../panels/Panels.tsx");
const { useBackAnswers, useEscape } = await import("./RoomChrome.tsx");
const { usePanelAsks } = await import("./panelAsks.ts");
const { LostForms } = await import("../components/heldForms.ts");
const { AutoRollWatch } = await import("../features/encounter/autoState.ts");
const { CharacterFormHold } = await import("../features/tokens/characterFormHold.ts");

// The test page lays nothing out, and a phone's sheet watches its own size.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", getPropertyValue: () => "" }),
  CSS: { escape: (id: string) => id },
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
// A press keeps a copy of the page for a swipe back to draw (lib/backSwipe.ts).
Object.assign(page, { createDocumentFragment: () => page.createElement("div") });
Object.assign(Node.prototype, {
  cloneNode(this: PageNode): PageNode {
    if (!(this instanceof PageElement)) return page.createTextNode(this.nodeValue ?? "");
    const copy = page.createElement(this.nodeName.toLowerCase());
    for (const [name, value] of this.attributes) copy.setAttribute(name, value);
    for (const child of this.childNodes) copy.appendChild((child as PageNode & { cloneNode(): PageNode }).cloneNode());
    return copy;
  },
});
// What reads how wide words are.
Object.assign(HTMLElement.prototype, { getContext: () => ({ measureText: (text: string) => ({ width: text.length * 7 }) }) });
// What listens on the page itself, as the browser's own name for the window does.
Object.assign(globalThis, { Event: PageEvent, addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) });
// As the page itself does as it starts (main.tsx).
leaveFieldFirst(window);

type Header = import("../features/panels.ts").PanelHeader;

/** The Room page's own wiring of a phone's sheet and of the side panel (Room.tsx), around the real panels, sheet, header and store. */
function Panels(props: { wide: boolean; full: boolean; note: { current: string | null } }) {
  const { wide, note } = props;
  const ui = useRoomUi();
  const local = useRoomView((s) => s.local);
  const selected = local.selectedIds[0] ?? null;
  const [subpages, setSubpages] = useState<Readonly<Record<string, Header | null>>>({});
  const sheetRef = useRef<HTMLElement | null>(null);
  const sideRef = useRef<HTMLElement | null>(null);
  const open = !wide && local.panel !== null && !local.sheetHidden;
  const backAnswers = useBackAnswers();
  useBackClose(open, () => (backAnswers(sheetRef.current) ? undefined : ui.closeSheets()), "room");
  useEscape(open, () => ui.closeSheets(), true, () => {});
  const drafts = usePanelAsks({ wide, sheetOpen: open, notes: [note], answers: () => backAnswers(sideRef.current), page: (id) => subpages[id]?.id ?? null });
  const body = (id: string, shown: boolean) =>
    createElement(PanelBody, { id, shown, selectedTokenId: selected, close: () => (wide ? undefined : ui.closePanel()), onHeader: (header: Header | null) => setSubpages((all) => (all[id] === header ? all : { ...all, [id]: header })) });
  if (!wide) {
    const { panel } = local;
    if (panel === null) return null;
    return createElement(Sheet, {
      key: panel,
      ref: sheetRef as never,
      title: panelById(panel)!.title,
      mode: props.full ? "full" : "bottom",
      shown: open,
      inset: { top: 0, bottom: 0 },
      headerWidth: 390,
      drafts: drafts.of(panel),
      subpage: subpages[panel] ?? null,
      onClose: () => ui.closePanel(),
      onBack: () =>
        drafts.leaveFirst(panel, () => {
          ui.closePanel();
          ui.showPanelList(true);
        }),
      backLabel: "All panels",
      children: body(panel, open),
    });
  }
  return createElement(
    "aside",
    { ref: sideRef as never, hidden: local.sidePanelHidden },
    // Where a short window has no room for two, the lower one stays mounted and hidden.
    [local.tab, ...(local.below === null ? [] : [local.below])].map((id, i) => createElement("div", { key: id, "data-pane": id, hidden: i === 1 && local.splitFits !== true }, subpages[id] ? createElement(SheetHeader, { title: subpages[id].title, back: subpageBack(subpages[id]) }) : null, body(id, !local.sidePanelHidden))),
  );
}

export const ASKS = "Throw away your changes?";

/** The room `state` on the test page, a phone's or a computer's, with `panel` open. */
export async function panelsPage(state: RoomState, panel: string, options: { wide?: boolean; full?: boolean; you?: Viewer; selected?: string } = {}) {
  const wide = options.wide ?? false;
  const you = options.you ?? DM;
  const server = new LocalServer(state, you, "s1");
  const store = createRoomStore({ roomId: "R1", you, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  const sent: ClientOp[] = [];
  let wire: { n: number; op: unknown }[] = [];
  store.setOutbox({
    send: (m) => {
      if (m.t === "op") {
        sent.push(m.op as ClientOp);
        wire.push({ n: m.n, op: m.op });
      }
      return true;
    },
  });
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  applyTestHistory(store, hello.resumeFrom - 1);
  const scope = new RoomScope();
  /** What a press notes for the render that follows it, as Room does for where the focus goes. */
  const note: { current: string | null } = { current: null };
  // Loaded before it is drawn, as the room does in the background (RoomChrome.tsx usePreloadAndReopen).
  if (options.selected) store.ui.select(options.selected);
  store.ui.openPanel(panel);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store.store,
      actions: store as never,
      ui: store.ui,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: [createElement(Panels, { key: "panels", wide, full: options.full ?? false, note }), createElement(CharacterFormHold, { key: "form" }), createElement(LostForms, { key: "lost" }), you.role === "dm" ? createElement(AutoRollWatch, { key: "rolls" }) : null] }),
    }),
  );
  await settled();
  let left = false;
  // Presses a second apart, on the page's own clock, or the second would be the other half of a double tap.
  let now = performance.now();
  const clock = performance.now.bind(performance);
  let ahead = 0;
  performance.now = () => clock() + ahead;
  const later = () => {
    ahead += 1_000;
    now = performance.now();
  };
  const named = (b: PageElement) => b.getAttribute("aria-label") ?? b.textContent;
  const shows = (el: PageElement) => el.closest("[hidden]") === null;
  /** The pane of the side panel that the test works in, or null for the page. */
  let pane: string | null = null;
  const all = (tags: string) => (pane === null ? at.root : (at.root.querySelector(`[data-pane="${pane}"]`) ?? at.root)).querySelectorAll(tags).filter(shows);
  const button = (name: string | RegExp): PageElement => {
    const found = all("button").find((b) => (typeof name === "string" ? named(b).startsWith(name) : name.test(named(b))));
    assert.ok(found, `${String(name)} among ${all("button").map(named).join(" | ")}`);
    return found;
  };
  const r = {
    store,
    scope,
    sent,
    note,
    ui: store.ui,
    local: () => store.store.getState().local,
    /** Until the panels drawn have their code, which each loads as it first opens. */
    loaded: async () => {
      const bodies = () => at.root.querySelectorAll("[data-pane-body],[data-pane]");
      const waits = () => bodies().length === 0 || bodies().some((b) => /^(.{0,40})?$/.test(b.textContent) && !b.querySelector("button,input") || /Loading/.test(b.textContent));
      for (let i = 0; i < 600 && waits(); i++) {
        await new Promise((done) => setTimeout(done, 5));
        await settled();
      }
    },
    /** The room as others change it, or who this page is in it, as a reconnect brings it. `press` comes before the page has drawn it. */
    elsewhere: async (change: (state: RoomState) => RoomState, viewer: Viewer = server.viewer, press?: () => void) => {
      server.state = change(server.state);
      server.viewer = viewer;
      const { resumeFrom } = store.prepareHello();
      later();
      store.applySnapshot(server.hello({ resumeFrom, sceneId: "s1" }));
      press?.();
      await settled();
    },
    /** Another DM's change, as it reaches this page. */
    other: async (op: ClientOp) => {
      const ev = server.external(op as Op, DM);
      if (ev) store.applyEv(ev);
      await settled();
    },
    /** The room takes what this page sent and answers it. */
    answer: async () => {
      const ops = wire;
      wire = [];
      for (const m of server.batch(ops)) if (m.t === "ev") store.applyEv(m);
      await settled();
    },
    room: () => server.state,
    /** What the page has told, in a notice each. */
    told: () => store.store.getState().toasts.map((t) => t.text),
    text: () => all("[data-pane-body],[data-pane]").map((el) => el.textContent).join("\n"),
    /** The heading of the page that shows, and its panel's words. */
    page: () => all("h2").map((h) => h.textContent).join(" | "),
    /** Whether the question stands where it can be seen. */
    asks: () => all('[role="group"],[role="alert"]').some((el) => el.textContent.includes(ASKS)),
    questions: () => all("button").filter((b) => named(b) === "Discard").length,
    /** The questions on the whole page, those out of sight too. */
    standing: () => at.root.querySelectorAll("button").filter((b) => named(b) === "Discard").length,
    /** Which of these words or numbers the page's fields hold, in sight or not. */
    held: (values: readonly string[]) => {
      const now = new Set(at.root.querySelectorAll("input").map((i) => (i as PageInput).value));
      return values.filter((value) => now.has(value));
    },
    /** The ones in the form that the question in sight stands in: the nearest box around it that holds any. */
    asked: (values: readonly string[]) => {
      for (let box = all("button").find((b) => named(b) === "Discard")?.parentElement ?? null; box; box = box.parentElement) {
        const now = new Set(box.querySelectorAll("input").map((i) => (i as PageInput).value));
        const held = values.filter((value) => now.has(value));
        if (held.length > 0) return held;
      }
      return [];
    },
    /** Works in one pane of the side panel from here on, or in the whole page. */
    within: (id: string | null) => void (pane = id),
    has: (name: string) => all("button").some((b) => named(b).startsWith(name)),
    button,
    tap: async (name: string | RegExp) => {
      later();
      await pointer(button(name), { at: now });
    },
    field: (name: string) => all("input,textarea").find((i) => i.getAttribute("aria-label") === name || all("label").some((l) => l.getAttribute("for") === i.id && i.id !== "" && l.textContent.startsWith(name))) as PageInput | undefined,
    type: async (name: string, text: string) => {
      const field = r.field(name);
      assert.ok(field, `${name} among ${all("input,textarea").map((i) => i.getAttribute("aria-label")).join(" | ")}`);
      field.focus();
      field.setSelectionRange(0, field.value.length);
      field.typed(text);
      await settled();
    },
    tick: async (name: string) => {
      later();
      const box = all("label").find((l) => l.textContent.startsWith(name))?.querySelector("input") ?? all("input").find((i) => (i.getAttribute("aria-label") ?? "").startsWith(name));
      assert.ok(box, `${name} among ${all("label").map((l) => l.textContent).join(" | ")}`);
      await pointer(box, { at: now });
    },
    choose: async (label: string, value: string) => {
      const select = all("select").find((s) => s.getAttribute("aria-label") === label) as (PageElement & { value: string }) | undefined;
      assert.ok(select, label);
      select.value = value;
      select.dispatchEvent(new PageEvent("change"));
      await settled();
    },
    /** What something else on the page does, such as a tab, a link or a tap on the map. */
    act: async (run: () => void) => {
      later();
      run();
      await settled();
    },
    /** The second half of a double press. */
    again: async (run: () => void) => {
      ahead += 100;
      run();
      await settled();
    },
    escape: async () => {
      later();
      page.focused?.blur();
      await press("Escape");
    },
    /** The browser closes a dialog over the page by itself, as Chrome does for an Escape that follows another with no tap between. */
    closedByBrowser: async () => {
      later();
      (at.root.querySelector("dialog") as unknown as HTMLDialogElement).close();
      await settled();
    },
    open: () => at.root.querySelector("dialog")?.hasAttribute("open") ?? false,
    browserBack: async () => {
      later();
      fakeWindow.history.back();
      await settled();
    },
    /** Takes the page away, once. */
    leave: async () => {
      if (left) return;
      left = true;
      root.unmount();
      at.remove();
      performance.now = clock;
      await settled();
      store.dispose();
    },
  };
  await r.loaded();
  return r;
}
