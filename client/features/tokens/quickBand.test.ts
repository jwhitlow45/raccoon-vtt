import { assertFocus, page, PageElement, PageEvent, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Actor, Character, LogEntry, RoomState, Viewer } from "#shared/model.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { DM, P1, P2, actor, character, customMonster, room, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { trackNumberEntry } from "../../lib/numberEntry.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock } from "../../state/testing.ts";
import { resetAllFeatures, setModuleShown } from "../modules/store.ts";

/*
 * A creature's quick band (QuickBand.tsx) on the token panel and on a
 * character's page, live on the test page: who gets one, that HP and its
 * entry stand once and act on the one creature, when it sticks, and what it
 * tells the panel it covers. The test page lays nothing out, so `layout`
 * stands in for the few sizes the band reads. What they are in a browser is
 * e2e/fe-sheet-band.e2e.ts's to say.
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PanelHeaderHost } = await import("../panels.ts");
const { characterPageSlot, openCharacterPage } = await import("./characterPage.ts");
const { panelFoldsSlot } = await import("./panelFolds.ts");
const { default: CharactersPanel } = await import("./CharactersPanel.tsx");
const { default: TokenPanel } = await import("../../panels/TokenPanel.tsx");

trackNumberEntry(page as never, globalThis.window as never);

/** The sizes a browser would give, in layout px: a side panel 855 px tall over a band with the HP line on one line and nothing under its field. `name` stands over the band and `below` under it, with the Max HP field `field` px down in that. The entry's field and buttons are `rows` tall, its field `entry` wide, and each rolled amount `amount` wide in a line of `line`. `anchors` is a browser with scroll anchoring. */
const START = { room: 855, width: 360, hpLine: 44, under: 0, header: 0, padTop: 16, scrollPadding: 0, touch: false, line: 327, amount: 97, name: 100, below: 3000, field: 0, rows: 92, entry: 0, anchors: false };
let layout = { ...START };
const wholeBand = () => layout.hpLine + 4 + layout.rows + (layout.under > 0 ? layout.under + 4 : 0) + 8 + 1;
/** The band as drawn, cut where it scrolls inside itself. */
const bandHeight = () => Math.min(wholeBand(), (parseFloat(String((page.querySelector("[data-quick-band-body]")?.style as Record<string, unknown> | undefined)?.maxHeight)) || Infinity) + 1);

const sized = (name: string, get: (el: PageElement) => unknown) => Object.defineProperty(PageElement.prototype, name, { configurable: true, get(this: PageElement) { return get(this); } });
sized("clientHeight", (el) => (el.matches("[data-pane-body]") ? layout.room : 0));
sized("clientWidth", (el) => (el.matches("[data-hp-amounts]") ? layout.line : el.matches("[data-rest-field]") ? layout.entry : 0));
sized("offsetWidth", (el) => (el.matches("[data-pane-body]") ? layout.width : el.parentElement?.matches("[data-hp-amounts]") ? layout.amount : el.matches("[data-rest-field]") ? layout.entry + 26 : 0));
sized("offsetHeight", (el) => (el.matches("[data-quick-band]") ? bandHeight() : el.matches("[data-hp-rows]") ? layout.rows : el.matches("[data-block-header]") ? layout.header : 0));
sized("scrollHeight", (el) => (el.matches("[data-quick-band-body]") ? wholeBand() - 1 : el.matches("[data-pane-body]") ? layout.padTop + layout.name + bandHeight() + layout.below : 0));
sized("currentCSSZoom", () => 1);
// No canvas to measure words with, so they are taken by their length.
Object.assign(PageElement.prototype, { getContext: () => null });
sized("offsetTop", (el) => (el.matches("[data-hp-rows]") ? layout.hpLine + 4 : 0));
sized("offsetParent", (el) => el.closest("[data-quick-band]"));

const observers = new Set<() => void>();
Object.assign(globalThis, {
  HTMLInputElement: PageInput,
  CSS: { escape: (id: string) => id },
  ResizeObserver: class {
    readonly run: () => void;
    constructor(run: () => void) {
      this.run = run;
    }
    observe() {
      observers.add(this.run);
    }
    disconnect() {
      observers.delete(this.run);
    }
  },
  getComputedStyle: (el: PageElement) => ({
    paddingTop: `${layout.padTop}px`,
    scrollPaddingTop: layout.scrollPadding === 0 ? "auto" : `${layout.scrollPadding}px`,
    // The HP field's own sides, which `layout.entry` leaves out.
    ...(el.matches("[data-rest-field]") ? { paddingLeft: "12px", paddingRight: "12px", borderLeftWidth: "1px", borderRightWidth: "1px" } : { paddingLeft: "0px", paddingRight: "0px" }),
    // globals.css hands what the band covers to what stands after it alone.
    getPropertyValue: (name: string) => (name === "--quick-band" && el.getAttribute("aria-label") === "Max HP" ? bandParent()?.["--quick-band-covers"] ?? "" : ""),
  }),
  matchMedia: () => ({ matches: layout.touch, addEventListener() {}, removeEventListener() {} }),
});
const bandParent = () => page.querySelector("[data-quick-band]")?.parentElement?.style as Record<string, string> | undefined;
/** The panel's body from the screen's top, the band where its scroll place and stickiness put it, and the Max HP field under it. Anything else has a box all the same, since a popover closes over an anchor with none, which a hidden panel's has. */
PageElement.prototype.getBoundingClientRect = function (this: PageElement) {
  const box = (top: number, height: number) => ({ left: 0, top, right: 80, bottom: top + height, width: 80, height });
  const flow = layout.padTop + layout.name - (this.closest("[data-pane-body]")?.scrollTop ?? 0);
  if (this.matches("[data-pane-body]")) return box(0, layout.room);
  if (this.matches("[data-quick-band]")) return box(this.getAttribute("data-quick-band") === "sticks" ? Math.max(flow, parseFloat(String((this.style as Record<string, unknown>).top)) || 0) : flow, bandHeight());
  if (this.getAttribute("aria-label") === "Max HP") return box(flow + bandHeight() + layout.field, 44);
  return box(0, 44);
};
Object.assign(globalThis.window, { innerWidth: 1440, innerHeight: 900 });

/** Mira plays p1's hero: a wizard of level 3 with 21 of 27 HP. */
const mira = (over: Partial<Character> = {}, body: Partial<Actor> = {}): Character =>
  character("mira", { name: "Mira", level: 3, classes: [{ id: "wizard", level: 3 }], ...over, actor: actor({ hp: { cur: 21, max: 27, temp: 0 }, ...body }) });

let draws = 0;
let leave = async () => {};
afterEach(async () => {
  await leave();
  layout = { ...START };
  resetAllFeatures();
});

/** The token panel on `on.token`, or the Characters panel at Mira's page, for `you`, with every group open. */
async function panel(on: { token: string } | "page", you: Viewer = DM, state: Partial<RoomState> = {}) {
  const view = room({ characters: { mira: mira() }, tokens: { t1: token("t1", { kind: "pc", name: "Mira", actor: { ref: "mira" } as never }) }, encounter: null, ...state });
  const server = new LocalServer(view, you, "s1");
  const store = createRoomStore({ roomId: "R1", you, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  const sent: ClientOp[] = [];
  let waiting: { n: number; op: ClientOp }[] = [];
  const behind: NonNullable<ReturnType<LocalServer["external"]>>[] = [];
  store.setOutbox({
    send: (m) => {
      if (m.t === "op") {
        sent.push(m.op as ClientOp);
        waiting.push({ n: m.n, op: m.op as ClientOp });
      }
      return true;
    },
  });
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  applyTestHistory(store, hello.resumeFrom - 1);

  const scope = new RoomScope();
  const folds = scope.get(panelFoldsSlot);
  for (const group of ["uses", "page.uses"] as const) folds.tap(group, true, false);
  openCharacterPage(scope.get(characterPageSlot), "mira");
  const at = place();
  const pane = page.createElement("div");
  pane.setAttribute("data-pane-body", "");
  // As a browser does, a place past the content's foot reads as the last there is.
  let scrolled = 0;
  const last = () => layout.padTop + layout.name + bandHeight() + layout.below - layout.room;
  Object.defineProperty(pane, "scrollTop", { get: () => (scrolled = Math.max(0, Math.min(scrolled, last()))), set: (to: number) => void (scrolled = to) });
  const sheet = page.createElement("div");
  sheet.setAttribute("data-rvtt-sheet", "");
  at.root.appendChild(sheet);
  sheet.appendChild(pane);
  const outside = page.createElement("button");
  at.root.appendChild(outside);
  const root = createRoot(pane as never);
  const draw = (token: string | null) =>
    root.render(
      createElement(RoomProvider, {
        store: store.store,
        actions: store as never,
        ui: { notify() {}, holdReload() {} } as never,
        children: createElement(RoomScopeProvider, {
          scope,
          children: createElement(PanelHeaderHost, { onHeader() {} }, token === null ? createElement(CharactersPanel, { selectedTokenId: null, close() {}, shown: true }) : createElement(TokenPanel as never, { selectedTokenId: token, close() {}, shown: true })),
        }),
      }),
    );
  draw(on === "page" ? null : on.token);
  await settled();
  // A browser tells every size once, before the first frame paints.
  for (const run of [...observers]) run();
  await settled();
  leave = async () => {
    leave = async () => {};
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
    observers.clear();
  };
  const band = () => pane.querySelector("[data-quick-band]");
  const all = (selector: string, inside: PageElement | null = pane) => inside?.querySelectorAll(selector) ?? [];
  /** What a control says, without its unseen words, such as the reason one is off. */
  const words = (el: PageElement): string => el.childNodes.map((c) => (!(c instanceof PageElement) ? c.textContent : c.hasAttribute("hidden") || c.getAttribute("aria-hidden") === "true" ? "" : words(c))).join("");
  const named = (el: PageElement) => el.getAttribute("aria-label") ?? words(el);
  return {
    pane,
    sheet,
    outside,
    sent,
    band,
    all,
    named,
    folds,
    scope,
    buttons: (inside: PageElement | null = pane) => all("button", inside).map(named),
    button: (name: string | RegExp, inside: PageElement | null = pane) => all("button", inside).find((el) => (typeof name === "string" ? named(el) === name : name.test(named(el)))) ?? null,
    field: (label: string, inside: PageElement | null = pane) => all(`[aria-label="${label}"]`, inside).find((el) => el instanceof PageInput) as PageInput | undefined,
    sticks: () => band()?.getAttribute("data-quick-band") === "sticks",
    covers: () => (band()?.parentElement?.style as Record<string, unknown> | undefined)?.["--quick-band-covers"],
    /** The pencil: the Max HP and Temp HP fields come up under the band. */
    async edit(): Promise<void> {
      await pointer(this.button("Edit Max HP and Temp HP")!);
    },
    /** Every op is refused as it is sent, as a view as a player does. */
    queuesNothing: () => void Object.assign(store, { dispatch: () => null }),
    /** Enter in the field, which submits the form. The test page leaves that to the test. */
    async apply(): Promise<void> {
      band()!.querySelector("form")!.dispatchEvent(new PageEvent("submit"));
      await settled();
    },
    /** The sizes change, as the browser would tell. */
    async resize(next: Partial<typeof START>): Promise<void> {
      layout = { ...layout, ...next };
      for (const run of [...observers]) run();
      await settled();
    },
    /** A frame as a browser runs it after `change`, with what stands under the band's field now `under` px tall: it tells of the scrolls since the last one, its scroll anchoring moves a panel scrolled past its name, then the band's new size is told. */
    async frame(under: number, change: () => Promise<void>): Promise<void> {
      const was = bandHeight();
      layout = { ...layout, under };
      await change();
      pane.dispatchEvent(new PageEvent("scroll"));
      const by = bandHeight() - was;
      if (layout.anchors && pane.scrollTop > layout.padTop + layout.name) pane.scrollTop += by;
      if (by !== 0) for (const run of [...observers]) run();
      await settled();
    },
    /** Someone else's change draws the band again, with what stands under its field now `under` px tall. */
    async draws(under: number, beside = () => {}): Promise<void> {
      await this.frame(under, async () => {
        this.redraw();
        await settled();
        beside();
      });
    },
    /** Another token is picked, and the panel shows it before the frame ends. */
    async pick(id: string): Promise<void> {
      draw(id);
      await settled();
      for (const run of [...observers]) run();
      await settled();
    },
    /** A press on one of the band's buttons, and the frame after it, with what stands under the field then `under` px tall. */
    async presses(name: string | RegExp, under: number): Promise<void> {
      await this.frame(under, async () => {
        const el = this.button(name, band())!;
        el.dispatchEvent(new PageEvent("pointerdown"));
        el.dispatchEvent(new PageEvent("click"));
        await settled();
      });
    },
    redraw(): void {
      const event = server.external({ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "temp", amount: ++draws } } as Op, DM);
      assert.ok(event, "the change was taken");
      store.applyEv(event);
    },
    /** The person scrolls the panel. */
    scroll(to: number): void {
      pane.scrollTop = to;
      pane.dispatchEvent(new PageEvent("scroll"));
    },
    /** Someone else's change the server has and this device has not heard of, which comes with the next answer. */
    unheard(op: Op): void {
      const ev = server.external(op, DM);
      if (ev) behind.push(ev);
    },
    async deliver(): Promise<void> {
      const ops = waiting;
      waiting = [];
      for (const ev of behind.splice(0)) store.applyEv(ev);
      for (const msg of server.batch(ops)) if (msg.t === "ev") store.applyEv(msg);
      await settled();
    },
    async remote(op: Op): Promise<void> {
      const ev = server.external(op, DM);
      if (ev) store.applyEv(ev);
      await settled();
    },
  };
}


describe("who gets a quick band", () => {
  test("the DM and the character's own player, on its token and on its page, once, right under the name", async () => {
    for (const you of [DM, P1]) {
      for (const on of [{ token: "t1" }, "page"] as const) {
        const p = await panel(on, you);
        assert.equal(p.all("[data-quick-band]").length, 1, `${you.role} ${JSON.stringify(on)}`);
        const parts = p.band()!.parentElement!.childNodes.filter((n) => n instanceof PageElement && n.getAttribute("aria-hidden") !== "true") as PageElement[];
        assert.ok(parts[0]!.matches("[data-creature-header]"), "the name first");
        assert.ok(parts[1]!.matches("[data-quick-band]"), "then the band");
        const line = p.all("[data-hp-vitals]")[0]!.closest("section")!;
        assert.equal(line.querySelector("h3")?.textContent, "Hit Points", "whose first line says what the numbers are");
        assert.equal(line.querySelectorAll("[data-dead-or-back]").length, you.role === "dm" ? 1 : 0, "and holds Mark dead for the DM");
        assert.match(parts[0]!.textContent, /Healthy/, "the header says the state");
        const block = parts.findIndex((part) => /^Stat block/.test(part.textContent));
        assert.ok(block > 1 && block < parts.findIndex((part) => part.matches("[data-fight-parts]")), "the stat block stands over the conditions");
        assert.equal(p.all("[data-hp-vitals]").length, 1, "one HP line");
        assert.equal(p.all('[aria-label="HP change"]').length, 1, "one entry");
        assert.ok(p.band()!.contains(p.field("HP change")!), "in the band");
        assert.equal(p.field("Max HP"), undefined);
        await p.edit();
        assert.ok(p.field("Max HP") && !p.band()!.contains(p.field("Max HP")!), "Max HP opens under the band, which grows by nothing");
        assert.equal(p.button("Edit Max HP and Temp HP")!.getAttribute("aria-expanded"), "true");
        await p.edit();
        assert.equal(p.field("Max HP"), undefined);
        await leave();
      }
    }
  });

  test("a player who does not play it keeps Hit Points whole in one section, with what their copy holds", async () => {
    const p = await panel({ token: "t1" }, P2);
    assert.ok(p.band() === null, "it has a band");
    assert.equal(p.field("HP change"), undefined);
    assert.match(p.pane.textContent, /Hit Points21\/27/, "a party member's HP, which every player reads");
  });

  test("a player who may only apply damage keeps the entry in its section, and reads no number of a hidden HP", async () => {
    const { meta } = room();
    const ogre = token("ogre", { name: "Ogre", hpVisibility: "label", actor: { inline: actor({ hp: { cur: 83, max: 97, temp: 0 } }) } });
    const p = await panel({ token: "ogre" }, P2, { meta: { ...meta, settings: { ...meta.settings, playersApplyDamage: true } }, tokens: { ogre } });
    assert.ok(p.band() === null, "it has a band");
    assert.ok(p.field("HP change"), "the entry stands with the rest");
    assert.doesNotMatch(p.pane.textContent, /83|97/);
    await leave();
    const party = await panel({ token: "t1" }, P2, { meta: { ...meta, settings: { ...meta.settings, playersApplyDamage: true } } });
    assert.ok(party.band() === null, "nor does a party member's HP, which they read and do not run, bring a band");
    assert.ok(party.field("HP change"));
  });

  test("a player lent only a character's token gets the band, and nothing of its classes", async () => {
    const p = await panel({ token: "t1" }, P2, { tokens: { t1: token("t1", { kind: "pc", name: "Mira", ownerIds: ["p2"], actor: { ref: "mira" } as never }) } });
    assert.ok(p.band());
    assert.equal(p.button(/Slots/), null);
  });

  test("a character without spell slots has no line for them, which would keep a gap of its own", async () => {
    const slots = (p: Awaited<ReturnType<typeof panel>>) => p.band()!.querySelectorAll("[data-band-slots]").length;
    assert.equal(slots(await panel("page")), 1);
    await leave();
    assert.equal(slots(await panel("page", DM, { characters: { mira: mira({ classes: [{ id: "fighter", level: 3 }] }) } })), 0);
  });

  test("a creature with no HP has none, and gets one as its Max HP is set", async () => {
    const p = await panel({ token: "t1" }, DM, { characters: { mira: mira({}, { hp: { cur: 0, max: 0, temp: 0 } }) } });
    assert.ok(p.band() === null, "it has a band");
    assert.equal(p.all('[aria-label="Max HP"]').length, 1);
    await p.remote({ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "set", max: 12, cur: 12 } } as Op);
    assert.ok(p.band());
  });

  test("a Max HP being typed holds the band back, so nothing pushes the field (D-261222-980)", async () => {
    const p = await panel({ token: "t1" }, DM, { characters: { mira: mira({}, { hp: { cur: 0, max: 0, temp: 0 } }) } });
    const field = p.field("Max HP")!;
    field.focus();
    await settled();
    await type("30");
    await p.remote({ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "set", max: 12, cur: 12 } } as Op);
    assert.ok(p.band() === null, "not while it is typed in");
    assertFocus(p.field("Max HP")!);
    assert.equal(p.field("Max HP")!.value, "30");
    await press("Escape");
    p.outside.focus();
    await settled();
    assert.ok(p.band(), "once it settles");
  });
});

describe("the band sticks", () => {
  test("where it and the roll header's room take two fifths of the panel or less, and says what it covers", async () => {
    const p = await panel({ token: "t1" });
    assert.ok(p.sticks(), "on a computer's side panel");
    assert.equal(p.covers(), "165px", "its 149 px and the 16 px strip over it");
    assert.equal((p.band()!.style as Record<string, unknown>).position, "sticky");
    await p.resize({ room: 444 });
    assert.ok(!p.sticks(), "and not on a phone's sheet at rest");
    assert.equal(p.covers(), undefined, "nothing is covered by a band that scrolls away");
    await p.resize({ room: 523 });
    assert.ok(p.sticks(), "from 523 px up");
    await p.resize({ room: 522 });
    assert.ok(!p.sticks());
  });

  test("a preview or a rolled amount under the field counts as covered, and never changes the choice", async () => {
    layout.room = 523;
    const p = await panel({ token: "t1" });
    await p.resize({ under: 90 });
    assert.ok(p.sticks());
    assert.equal(p.covers(), "259px");
    await p.resize({ under: 0 });
    assert.equal(p.covers(), "165px");
  });

  test("a slots button on a line of its own is part of its resting height", async () => {
    layout.room = 523;
    const p = await panel({ token: "t1" });
    await p.resize({ hpLine: 69 });
    assert.ok(!p.sticks());
    await p.resize({ room: 585 });
    assert.ok(p.sticks());
  });

  test("on a computer a panel made shorter lets it go at once, typing or not", async () => {
    const p = await panel({ token: "t1" });
    p.field("HP change")!.focus();
    await p.resize({ room: 300 });
    assert.ok(!p.sticks());
  });

  test("on a touch device a keyboard under the field being typed in moves nothing, and nor does the tap on Apply", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    const field = p.field("HP change")!;
    field.focus();
    await p.resize({ room: 300 });
    assert.ok(p.sticks());
    assert.equal(p.covers(), "165px");
    p.outside.focus();
    await p.resize({ room: 310 });
    assert.ok(p.sticks(), "until the keyboard has gone");
    await p.resize({ room: 700 });
    assert.ok(p.sticks());
    await p.resize({ room: 300 });
    assert.ok(!p.sticks(), "with nothing typed a shorter panel is the size to read");
  });

  test("a sheet brought back while someone types lets it go once they stop", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    p.sheet.setAttribute("data-rvtt-sheet", "filled");
    await p.resize({});
    p.field("HP change")!.focus();
    p.sheet.setAttribute("data-rvtt-sheet", "");
    await p.resize({ room: 444 });
    assert.ok(p.sticks(), "not under the field being typed in");
    p.outside.focus();
    await settled();
    assert.ok(!p.sticks());
  });

  for (const [what, next] of [["a sheet brought back", { room: 444 }], ["a slots button gone to a line of its own", { room: 523, hpLine: 69 }]] as const)
    test(`the tap on Apply is not lost to ${what} while an amount was typed: the band lets go after its click`, async () => {
      layout = { ...START, room: 523, touch: true };
      const p = await panel({ token: "t1" });
      const field = p.field("HP change", p.band())!;
      field.focus();
      await type("7");
      p.sheet.setAttribute("data-rvtt-sheet", what);
      await p.resize(next);
      assert.ok(p.sticks(), "under the field");
      const apply = p.button("Apply", p.band())!;
      // As a tap goes: the press, then focus as the finger lifts, then the click.
      page.pointed = true;
      apply.dispatchEvent(new PageEvent("pointerdown"));
      apply.focus();
      await settled();
      assert.ok(p.sticks(), "between the press and its click");
      apply.dispatchEvent(new PageEvent("click"));
      await settled();
      assert.ok(!p.sticks(), "once the press has ended");
    });

  test("nor where the tap leaves focus nowhere, as Safari's does", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    const field = p.field("HP change", p.band())!;
    field.focus();
    await type("7");
    p.sheet.setAttribute("data-rvtt-sheet", "filled");
    await p.resize({ room: 444 });
    const apply = p.button("Apply", p.band())!;
    apply.dispatchEvent(new PageEvent("pointerdown"));
    field.blur();
    await settled();
    assert.ok(p.sticks(), "between the press and its click");
    apply.dispatchEvent(new PageEvent("pointercancel"));
    await settled();
    assert.ok(!p.sticks(), "a press the browser takes for a scroll ends too");
  });

  test("a press that has ended holds nothing: a tap into the field, then Tab out of the band lets go", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    const field = p.field("HP change", p.band())!;
    field.dispatchEvent(new PageEvent("pointerdown"));
    field.focus();
    field.dispatchEvent(new PageEvent("click"));
    p.sheet.setAttribute("data-rvtt-sheet", "filled");
    await p.resize({ room: 444 });
    assert.ok(p.sticks(), "under the field");
    p.outside.focus();
    await settled();
    assert.ok(!p.sticks());
  });

  test("Tab from the field to Apply and back holds the band, and Tab out of it lets go", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    const field = p.field("HP change", p.band())!;
    field.focus();
    p.sheet.setAttribute("data-rvtt-sheet", "filled");
    await p.resize({ room: 444 });
    p.button("Apply", p.band())!.focus();
    await settled();
    assert.ok(p.sticks());
    field.focus();
    await settled();
    assert.ok(p.sticks());
    p.outside.focus();
    await settled();
    assert.ok(!p.sticks());
  });

  test("a keyboard that leaves less than the band and 88 px makes it scroll inside itself", async () => {
    layout = { ...START, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    const body = () => p.band()!.querySelector("[data-quick-band-body]")!.style as Record<string, unknown>;
    p.field("HP change")!.focus();
    await p.resize({ room: 237 });
    assert.equal(body().overflowY ?? "", "");
    await p.resize({ room: 230 });
    assert.equal(body().maxHeight, "141px", "88 px less, and its line");
    assert.equal(body().overflowY, "auto");
  });

  test("it rests under the roll header once a roll draws one, and covers no less for it", async () => {
    const lurker = token("lurker", { name: "Lurker", actor: { inline: actor({ hp: { cur: 22, max: 22, temp: 0 }, monsterId: "lurker" } as never) } });
    const p = await panel({ token: "lurker" }, DM, { monsters: { lurker: customMonster("lurker") }, tokens: { lurker } });
    p.folds.tap("monster.statBlock", true, false);
    p.folds.tap("block.abilities", true, false);
    await settled();
    const top = () => (p.band()!.style as Record<string, unknown>).top;
    assert.equal(top(), "0");
    await pointer(p.button(/^Strength/)!);
    await pointer(page.querySelectorAll('[role="menuitem"]')[0]!);
    assert.equal(p.all("[data-block-header]").length, 1, "the roll drew its header");
    // From here focus stays where it is, so only the header's own word can move the band.
    layout.header = 61;
    layout.scrollPadding = 61;
    await p.deliver();
    assert.equal(top(), "45px");
    assert.equal(p.covers(), "149px", "the scroll padding holds the header's own part");
  });

  test("a band that goes takes back what it said it covers", async () => {
    const p = await panel({ token: "t1" });
    const parent = p.band()!.parentElement!;
    await p.remote({ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "set", max: 0, cur: 0 } } as Op);
    assert.ok(p.band() === null, "it has a band");
    assert.equal((parent.style as Record<string, unknown>)["--quick-band-covers"], undefined);
  });
});

/** One line of rolled amounts, 44 px and the gap over it. */
const AMOUNTS = 44;

describe("what shows below the band stays where it is as the band's height changes (D-261223-012)", () => {
  /** Where the content below the band starts on the screen. */
  const below = () => layout.padTop + layout.name + bandHeight() - page.querySelector("[data-pane-body]")!.scrollTop;

  for (const anchors of [false, true])
    for (const [where, from, room] of [["at the top of the panel", 0, 855], ["scrolled, with the band stuck", 400, 855], ["where the band scrolls away with the panel", 0, 444], ["and once it has", 400, 444]] as const)
      test(`a rolled amount that comes and goes moves nothing, ${where}, ${anchors ? "beside the browser's own scroll anchoring" : "in a browser without scroll anchoring"}`, async () => {
        layout = { ...layout, room, anchors };
        const p = await panel({ token: "t1" });
        p.scroll(from);
        const stood = below();
        await p.draws(AMOUNTS);
        assert.equal(below(), stood, "as it came");
        assert.equal(p.pane.scrollTop, from + 48);
        await p.draws(0);
        assert.equal(below(), stood, "as it went");
        assert.equal(p.pane.scrollTop, from);
      });

  test("nor where something else has made up for it by then, as the roll header does as it comes", async () => {
    const p = await panel({ token: "t1" });
    p.scroll(400);
    await p.draws(AMOUNTS, () => p.scroll(400 + 48 + 61));
    assert.equal(p.pane.scrollTop, 509);
  });

  test("two changes in one frame count together", async () => {
    const p = await panel({ token: "t1" });
    p.scroll(400);
    await p.draws(AMOUNTS, () => {
      layout.hpLine = 69;
      p.redraw();
    });
    assert.equal(p.pane.scrollTop, 400 + 48 + 25);
  });

  test("at the panel's foot too, where the shorter content cuts the scroll place back by itself", async () => {
    layout.under = AMOUNTS;
    const p = await panel({ token: "t1" });
    p.scroll(99_999);
    const stood = below();
    await p.draws(0);
    assert.equal(below(), stood);
  });

  /** Where the band's own top stands on the screen. */
  const bandTop = () => page.querySelector("[data-quick-band]")!.getBoundingClientRect().top;

  test("the person's own press leaves the band where it is, as a line goes and as it comes back, stuck or not", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    for (const anchors of [false, true])
      for (const [from, room] of [[0, 855], [60, 444], [110, 855], [400, 855]] as const) {
        layout = { ...START, room, anchors };
        const p = await panel({ token: "t1" });
        p.scroll(from);
        await p.draws(AMOUNTS);
        const stood = bandTop();
        await p.presses("Apply", 0);
        assert.equal(bandTop(), stood, `the line gone, from ${from} in ${room}`);
        await p.presses("Apply", AMOUNTS);
        assert.equal(bandTop(), stood, `the line back, from ${from} in ${room}`);
        await leave();
      }
  });

  test("a button held long before it is let go is the person's press all the same", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    layout.under = AMOUNTS;
    const p = await panel({ token: "t1" });
    p.scroll(60);
    const apply = p.button("Apply", p.band())!;
    apply.dispatchEvent(new PageEvent("pointerdown"));
    t.mock.timers.tick(3000);
    await p.frame(0, async () => {
      apply.dispatchEvent(new PageEvent("click"));
      await settled();
    });
    assert.equal(p.pane.scrollTop, 60);
  });

  test("a used amount takes no focus in Safari, and neither its preview, Apply nor the server's answer to it moves the band", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const p = await panel({ token: "t1" }, DM, { log: [damage(1, "dm", 42, "Fire Bolt damage")] } as never);
    await p.draws(AMOUNTS);
    assert.equal(p.pane.scrollTop, 48);
    const stood = bandTop();
    t.mock.timers.tick(5000);
    await p.presses(/^Use /, AMOUNTS + 90);
    assert.equal(bandTop(), stood, "the preview");
    t.mock.timers.tick(5000);
    await p.draws(AMOUNTS + 48 + 90);
    assert.equal(bandTop(), stood, "an amount rolled while this one waits for Apply");
    assert.ok(p.button(/^Use 42/, p.band()), "it stands while it is in the field");
    await p.frame(AMOUNTS, async () => {
      p.button("Apply", p.band())!.dispatchEvent(new PageEvent("pointerdown"));
      await p.apply();
    });
    assert.equal(p.button(/^Use 42/, p.band()), null, "its roll is on its way, so it is offered no more");
    assert.equal(bandTop(), stood, "Apply, with the used amount going");
    t.mock.timers.tick(1500);
    await p.frame(AMOUNTS, () => p.deliver());
    assert.equal(p.button(/^Use 42/, p.band()), null);
    assert.equal(bandTop(), stood, "the answer");
    t.mock.timers.tick(1000);
    const content = below();
    await p.draws(0);
    assert.equal(below(), content, "and a later change is someone else's again");
  });

  test("an answer to Apply that finds the person below the band moves nothing there", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    layout.under = AMOUNTS;
    const p = await panel({ token: "t1" }, DM, { log: [damage(1, "dm", 42, "Fire Bolt damage")] } as never);
    await p.edit();
    p.scroll(60);
    await p.presses(/^Use /, AMOUNTS + 90);
    await p.frame(AMOUNTS, async () => {
      p.button("Apply", p.band())!.dispatchEvent(new PageEvent("pointerdown"));
      await p.apply();
    });
    p.field("Max HP")!.focus();
    const content = below();
    await p.frame(0, () => p.deliver());
    assert.equal(below(), content);
  });

  test("a press elsewhere, or focus on a control below the band, ends its claim, though an amount waits in it, and a press in it takes it back", async (t) => {
    // The band is the person's own for a second after a press (QuickBand.tsx OWN_MS), and on a busy machine these frames take longer.
    const now = Date.now();
    t.mock.method(Date, "now", () => now);
    for (const [what, go] of [
      ["a press", (p: Awaited<ReturnType<typeof panel>>) => void p.field("Max HP")!.dispatchEvent(new PageEvent("pointerdown"))],
      ["focus", (p: Awaited<ReturnType<typeof panel>>) => p.field("Max HP")!.focus()],
    ] as const)
      for (const from of [0, 400]) {
        layout = { ...START };
        const p = await panel({ token: "t1" });
        await p.edit();
        p.scroll(from);
        p.field("HP change", p.band())!.focus();
        await p.frame(90, () => type("7"));
        go(p);
        const content = below();
        await p.draws(90 + 48);
        assert.equal(below(), content, `${what}, from ${from}`);
        const stood = bandTop();
        await p.presses("Apply", 90);
        assert.equal(bandTop(), stood, `${what} and a press in the band, from ${from}`);
        await p.draws(90 + 48);
        assert.equal(bandTop(), stood, "the amount waits under the person's hand again");
        await leave();
      }
  });

  test("a key in the band counts as a press, so clearing the field moves only what is below", async () => {
    const p = await panel({ token: "t1" });
    p.field("HP change", p.band())!.focus();
    await p.frame(90, () => type("7"));
    assert.equal(p.pane.scrollTop, 0, "the preview");
    await p.draws(90 + 48);
    assert.equal(p.pane.scrollTop, 0, "an amount rolled meanwhile");
    await p.frame(48, async () => {
      await press("Backspace");
      await type("");
    });
    assert.equal(p.pane.scrollTop, 0, "the preview gone");
  });

  test("an amount left waiting in a band that has scrolled out of sight holds nothing still", async () => {
    for (const anchors of [false, true]) {
      layout = { ...START, room: 444, anchors };
      const p = await panel({ token: "t1" });
      p.field("HP change", p.band())!.focus();
      await p.frame(90, () => type("7"));
      p.scroll(400);
      const stood = below();
      await p.draws(90 + 48);
      assert.equal(below(), stood);
      await p.draws(90);
      assert.equal(below(), stood);
      await leave();
    }
  });

  test("focus left in an empty field holds nothing either", async () => {
    const p = await panel({ token: "t1" });
    p.field("HP change", p.band())!.focus();
    await p.draws(AMOUNTS);
    assert.equal(p.pane.scrollTop, 48);
  });

  test("a preview under the stuck band's field is counted as covered in its own commit, before the new size is told", async () => {
    const p = await panel({ token: "t1" });
    p.scroll(400);
    p.field("HP change", p.band())!.focus();
    await p.frame(90, async () => {
      await type("7");
      assert.equal(p.covers(), "259px");
    });
  });

  test("a preview in a band that then scrolls inside itself is fitted in its own commit too, and the panel stays", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    layout = { ...layout, room: 700, touch: true };
    const p = await panel({ token: "t1" });
    p.scroll(400);
    p.field("HP change", p.band())!.focus();
    await p.resize({ room: 300 });
    await p.frame(90, async () => {
      await type("7");
      assert.equal(bandHeight(), 212, "88 px of 300 stay under it");
    });
    assert.equal(p.pane.scrollTop, 400);
    await p.frame(0, () => p.apply());
    assert.equal(p.pane.scrollTop, 400);
  });

  test("the buttons' words on two lines as a token's panel opens scroll nothing, however many are picked", async () => {
    layout = { ...layout, room: 410, touch: true, rows: 108 };
    const tokens = Object.fromEntries(["t1", "t2", "t3"].map((id) => [id, token(id, { name: id, actor: { inline: actor({ hp: { cur: 9, max: 9, temp: 0 } }) } as never })]));
    const p = await panel({ token: "t1" }, DM, { tokens });
    for (const id of ["t2", "t3", "t1"]) {
      await p.pick(id);
      // The entry's own fit may come a frame later, as after its font.
      await p.resize({});
      assert.equal(p.pane.scrollTop, 0, id);
    }
  });

  test("nor do they as a new width breaks them, in that frame or the next", async () => {
    layout = { ...layout, room: 410, touch: true };
    const p = await panel({ token: "t1" });
    p.scroll(30);
    await p.resize({ rows: 108, width: 245 });
    await p.resize({});
    assert.equal(p.pane.scrollTop, 30);
  });

  test("a new width lays the panel out afresh and scrolls nothing, then or at the next change", async () => {
    const p = await panel({ token: "t1" });
    p.scroll(400);
    await p.resize({ width: 500, hpLine: 69 });
    assert.equal(p.pane.scrollTop, 400);
    await p.draws(AMOUNTS);
    assert.equal(p.pane.scrollTop, 448);
  });

  test("nor does a new height, though it lets the band go and its amounts take a second line, or has it scroll inside itself", async () => {
    layout.under = AMOUNTS;
    const p = await panel({ token: "t1" });
    p.scroll(400);
    await p.resize({ room: 444, under: AMOUNTS + 48 });
    assert.ok(!p.sticks());
    assert.equal(p.pane.scrollTop, 400);
    await leave();

    layout = { ...START, room: 700, touch: true, under: AMOUNTS + 48 };
    const typed = await panel({ token: "t1" });
    typed.scroll(400);
    typed.field("HP change", typed.band())!.focus();
    await typed.resize({ room: 300 });
    assert.equal(bandHeight(), 212);
    await typed.resize({});
    assert.equal(typed.pane.scrollTop, 400);
  });

  test("a focused field the taller band would cover comes clear of it, and one scrolled under it stays there", async () => {
    // The field starts 12 px under the stuck band's foot, where the search lands one.
    layout.field = 400 - layout.padTop - layout.name + 12;
    const p = await panel({ token: "t1" });
    await p.edit();
    p.scroll(400);
    const max = p.field("Max HP")!;
    max.focus();
    const foot = () => p.band()!.getBoundingClientRect().bottom!;
    assert.equal(max.getBoundingClientRect().top, foot() + 12);
    await p.draws(AMOUNTS);
    assert.equal(max.getBoundingClientRect().top, foot() + 8);
    await p.draws(0);
    p.scroll(460);
    const hidden = max.getBoundingClientRect().top;
    assert.ok(hidden! < foot());
    await p.draws(AMOUNTS);
    assert.equal(max.getBoundingClientRect().top, hidden, "nothing pulls the panel back up to it");
  });
});

/** A line of the log with a damage roll by `by`, part of it cold, which the full entry breaks down under its amount. */
const damage = (seq: number, by: string, total: number, label: string): LogEntry =>
  ({
    id: `${seq}:0`,
    at: "2026-12-22T20:00:00.000Z",
    kind: "event",
    data: { type: "dice", by, to: "all", batch: `b${seq}`, rolls: [{ formula: "2d6", faces: [total - 4], total: total - 4, label, type: "fire" }, { formula: "1d4", faces: [4], total: 4, label, type: "cold" }] },
  }) as LogEntry;

describe("where focus is after the button that sends an amount", () => {
  const typed = async (text: string) => {
    const p = await panel({ token: "t1" });
    p.field("HP change")!.focus();
    await type(text);
    return p;
  };

  test("by keys it goes to the empty field, where a second Enter has nothing to send", async () => {
    const p = await typed("9");
    await press("Tab");
    assertFocus(p.button("Apply")!);
    await press("Enter");
    assert.equal(p.sent.length, 1);
    assertFocus(p.field("HP change")!);
    assert.equal(p.field("HP change")!.value, "");
    await p.apply();
    assert.equal(p.sent.length, 1);
  });

  test("an amount it refuses leaves it on the button", async () => {
    const p = await typed("abc");
    await press("Tab");
    await press("Enter");
    assert.deepEqual(p.sent, []);
    assertFocus(p.button("Apply")!);
  });

  test("one that queues nothing, as under View as a player, leaves it on the button and the amount in the field", async () => {
    const p = await typed("9");
    await press("Tab");
    p.queuesNothing();
    await press("Enter");
    assert.deepEqual(p.sent, []);
    assertFocus(p.button("Apply")!);
    assert.equal(p.field("HP change")!.value, "9");
  });

  test("a click or a tap opens no field, and so no on-screen keyboard", async () => {
    const p = await typed("9");
    await pointer(p.button("Apply")!);
    assert.equal(p.sent.length, 1);
    assert.ok(page.activeElement !== p.field("HP change"));
  });
});

describe("HP in the band is the same HP", () => {
  test("an entry that changed nobody says so once the room answers, and the focus stays where it went meanwhile", async () => {
    const p = await panel({ token: "t1" });
    p.field("HP change")!.focus();
    await type("=21");
    await press("Tab");
    await press("Enter");
    await press("Tab");
    assertFocus(p.button("Apply")!);
    const words = () => p.band()!.textContent.match(/Nothing changed: [^.]*\./)?.[0];
    assert.equal(words(), undefined, "not before the answer");
    await p.deliver();
    assert.match(words() ?? "", /had that HP already\.$/);
    assertFocus(p.button("Apply")!);
  });

  test("what is typed in it goes out once, and the band and the fields under it read the answer", async () => {
    const p = await panel({ token: "t1" });
    await p.edit();
    p.field("HP change")!.focus();
    await type("9");
    await p.apply();
    assert.equal(p.sent.length, 1);
    assert.deepEqual(p.sent[0], { t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "damage", amount: 9 } });
    await p.deliver();
    assert.match(p.all("[data-hp-vitals]")[0]!.textContent, /^12\/ 27/);
    assert.equal(p.field("HP change")!.value, "");
    await p.remote({ t: "actor.hp", target: { characterId: "mira" }, change: { kind: "temp", amount: 5 } } as Op);
    assert.match(p.all("[data-hp-vitals]")[0]!.textContent, /\+5 temp/);
    assert.equal(p.field("Temporary HP")!.value, "5");
  });

  test("a half typed amount and a half typed Max HP last while the band changes", async () => {
    const p = await panel({ token: "t1" });
    await p.edit();
    p.field("HP change")!.focus();
    await type("7 fi");
    const max = p.field("Max HP")!;
    max.focus();
    await settled();
    await type("3");
    await p.resize({ room: 300 });
    await p.remote({ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "damage", amount: 2 } } as Op);
    assert.ok(p.field("Max HP") === max, "the same field");
    assert.equal(max.value, "3");
    assert.equal(p.field("HP change")!.value, "7 fi");
    assert.equal(p.sent.length, 0);
  });

  test("a digit pressed outside every field, and a chip's fill, never reach the band", async () => {
    const { barKeysSlot } = await import("../../state/shortcuts.ts");
    const p = await panel({ token: "t1" });
    assert.equal(p.scope.get(barKeysSlot).hp ?? null, null, "only the token window takes the digits");
    const { hpFillSlot } = await import("./hpDraft.ts");
    const fill = { tokenId: "t1", chip: { lineId: "1:0", lineIds: ["1:0"], amount: 14, text: "Use 14", critical: false }, focus: true };
    p.scope.get(hpFillSlot).setState({ fill });
    await settled();
    assert.equal(p.field("HP change")!.value, "");
    assert.ok(p.scope.get(hpFillSlot).getState().fill === fill, "it waits for the token window's entry");
  });
});

test("the field's hint shows whole as soon as it has the room, also where it alone grew wider", async () => {
  // The strip on a phone gives the field what its other buttons leave, and expands at the same width.
  layout = { ...START, entry: 60 };
  const p = await panel({ token: "t1" });
  const field = () => p.field("HP change", p.band())!.getAttribute("placeholder");
  assert.equal(field(), "7");
  await p.resize({ entry: 250 });
  assert.equal(field(), "7 or 10 fire");
  // Its 12 letters are 112 px at 16, the room that is left between the field's own sides.
  await p.resize({ entry: 110 });
  assert.equal(field(), "7");
  await p.resize({ entry: 113 });
  assert.equal(field(), "7 or 10 fire");
  // At 85% the field keeps 16 px on the screen, and so its words take 132 of its own.
  const { setUiScale } = await import("../device/settings.ts");
  try {
    setUiScale(0.85);
    await settled();
    assert.equal(field(), "7");
    await p.resize({ entry: 132 });
    assert.equal(field(), "7 or 10 fire");
  } finally {
    setUiScale(1);
    await settled();
  }
});

describe("focus after a life button", () => {
  const dying = { characters: { mira: mira({}, { hp: { cur: 0, max: 27, temp: 0 }, life: "dying", deathSaves: { ok: 0, fail: 1 } }) } };

  test("goes to the band's HP line where the band sticks", async () => {
    const p = await panel({ token: "t1" }, DM, dying);
    await pointer(p.button("Stabilize")!);
    await p.deliver();
    assertFocus(p.all("[data-hp-vitals]", p.band())[0]!);
    assert.match(page.activeElement.textContent, /Stable/);
  });

  test("and to the Hit Points heading, described by the HP and state, where the band scrolls away", async () => {
    layout.room = 444;
    const p = await panel({ token: "t1" }, DM, dying);
    await pointer(p.button("Revive")!);
    await p.deliver();
    const heading = page.activeElement;
    assert.equal(heading.textContent, "Hit Points");
    const words = p.all(`#${heading.getAttribute("aria-describedby")!.replaceAll(":", "\\:")}`);
    assert.ok(words.length <= 1);
    assert.match(p.pane.querySelectorAll("span").find((el) => el.id === heading.getAttribute("aria-describedby"))!.textContent, /^1 of 27, /);
  });
});

describe("Mark dead stands in one place", () => {
  const in_ = (life: "alive" | "dying" | "stable" | "dead") => ({ characters: { mira: mira({}, { hp: { cur: life === "alive" ? 21 : 0, max: 27, temp: 0 }, life, deathSaves: { ok: 0, fail: 1 } }) } });

  test("at the end of the line with Hit Points, whatever state the creature is in, and there it offers Revive once dead", async () => {
    for (const on of [{ token: "t1" }, "page"] as const) {
      for (const [life, name] of [["alive", "Mark dead"], ["dying", "Mark dead"], ["stable", "Mark dead"], ["dead", "Revive"]] as const) {
        const p = await panel(on, DM, in_(life));
        const where = `${life} on ${JSON.stringify(on)}`;
        const line = p.all("[data-dead-or-back]");
        assert.equal(line.length, 1, where);
        assert.equal(line[0]!.parentElement!.querySelector("h3")?.textContent, "Hit Points", where);
        assert.deepEqual(line[0]!.querySelectorAll("button").map((b) => b.textContent), [name], where);
        assert.equal(p.all("button").filter((b) => b.textContent === "Mark dead").length, life === "dead" ? 0 : 1, where);
        await leave();
      }
    }
  });

  test("and a double tap on it marks the creature dead and doesn't bring it back", async () => {
    const p = await panel({ token: "t1" }, DM, in_("alive"));
    const line = () => p.all("[data-dead-or-back]")[0]!.querySelectorAll("button")[0]!;
    await pointer(line(), { at: performance.now() });
    assert.equal(line().textContent, "Revive");
    await pointer(line(), { at: performance.now() });
    assert.deepEqual(p.sent, [{ t: "actor.life", target: { tokenId: "t1" }, life: "dead" }]);
    await pointer(line(), { at: performance.now() + 1_000 });
    assert.equal(p.sent.length, 2, "a press after it does");
  });
});

test("a Death Save's options that close as someone stabilizes the creature leave focus on the band's HP line", async () => {
  const p = await panel({ token: "t1" }, DM, { characters: { mira: mira({}, { hp: { cur: 0, max: 27, temp: 0 }, life: "dying", deathSaves: { ok: 0, fail: 1 } }) } });
  const roll = p.button(/^(Roll|Death Sav)/)!;
  roll.focus();
  await press("F10", { shiftKey: true });
  assert.ok(page.querySelectorAll('[role="menuitem"]').length > 0, "its options are open");
  await p.remote({ t: "actor.life", target: { characterId: "mira" }, life: "stable" } as Op);
  assertFocus(p.all("[data-hp-vitals]", p.band())[0]!);
});

describe("the rolled amounts in the band", () => {
  const log = [damage(1, "p2", 42, "Fireball damage"), damage(2, "dm1", 44, "Longsword damage")];

  test("are short buttons on one line, this viewer's first, with the whole roll in their names", async () => {
    const p = await panel({ token: "t1" }, DM, { log });
    const line = p.all("[data-hp-amounts]", p.band())[0]!;
    assert.deepEqual(p.buttons(line).filter((n) => n !== ""), ["Use 44 (Longsword damage)", "Use p2's 42 (p2's Fireball damage)"]);
    assert.equal(p.button(/^Use 44/, line)!.textContent, "Use 44");
    assert.equal(p.button(/^Use p2/, line)!.textContent, "Use p2's 42", "bare numbers do not say whose is whose");
    assert.equal(line.style.flexWrap, "nowrap");
    assert.doesNotMatch(p.band()!.textContent, /cold/i, "no breakdown under them, nor a second row of them");
    await pointer(p.button(/^Use p2/, line)!);
    assert.equal(p.field("HP change")!.value, "42");
  });

  test("keep their whole words and their breakdown in the section, where there is no band", async () => {
    const { meta } = room();
    const p = await panel({ token: "t1" }, P2, { log, meta: { ...meta, settings: { ...meta.settings, playersApplyDamage: true } } });
    assert.ok(p.band() === null, "it has a band");
    assert.match(p.pane.textContent, /Use 42 \(Fireball damage\)[^]*cold/i);
  });

  test("another member's is the bare amount where the names do not fit on the line, and its name still says whose", async () => {
    layout.line = 213;
    const p = await panel({ token: "t1" }, DM, { log });
    const theirs = p.button("Use 42 (p2's Fireball damage)", p.band())!;
    assert.equal(theirs.textContent, "Use 42");
    await p.resize({ line: 240 });
    assert.equal(theirs.textContent, "Use p2's 42", "once they do");
  });

  test("one alone says what it is where that fits on the line, and is short beside a second one", async () => {
    // 97 px as "Use 44" stands, and 193 more for the rest of its words, which take 0.58 of 14 px a letter here.
    layout.line = 250;
    const p = await panel({ token: "t1" }, DM, { log: [log[1]!] });
    const mine = p.button(/^Use 44/, p.band())!;
    assert.equal(mine.textContent, "Use 44");
    await p.resize({ line: 327 });
    assert.equal(mine.textContent, "Use 44 (Longsword damage)");
    assert.equal(mine.getAttribute("aria-label"), "Use 44 (Longsword damage)");
  });

  test("may wrap where the band scrolls away", async () => {
    layout.room = 444;
    const p = await panel({ token: "t1" }, DM, { log });
    assert.equal(p.all("[data-hp-amounts]", p.band())[0]!.style.flexWrap, "wrap");
  });

  test("Crit stands with them at 0 HP, and sends a critical hit", async () => {
    const p = await panel({ token: "t1" }, DM, { log, characters: { mira: mira({}, { hp: { cur: 0, max: 27, temp: 0 }, life: "dying" }) } });
    const crit = p.button("Critical Hit (two failed Death Saves)", p.band())!;
    assert.equal(crit.textContent, "Crit");
    assert.equal(crit.getAttribute("aria-pressed"), "false");
    await pointer(crit);
    assert.equal(p.button("Critical Hit (two failed Death Saves)", p.band())!.getAttribute("aria-pressed"), "true");
    await pointer(p.button(/^Use 44/, p.band())!);
    await p.apply();
    assert.deepEqual(p.sent, [{ t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "damage", amount: 44, crit: true, parts: [{ amount: 40, type: "fire" }, { amount: 4, type: "cold" }] }, roll: "2:0", landed: [] }]);
  });
});

describe("the slots button", () => {
  const caster = (spent?: Character["spent"], classes: Character["classes"] = [{ id: "wizard", level: 3 }]) => ({ characters: { mira: mira({ classes, ...(spent ? { spent } : {}) }) } });
  const rows = () => page.querySelectorAll('[role="menuitem"]');
  const words = () => rows().map((el) => el.getAttribute("aria-label") ?? el.childNodes.filter((n) => !(n instanceof PageElement && n.hasAttribute("hidden"))).map((n) => n.textContent).join(""));
  const slots = (p: Awaited<ReturnType<typeof panel>>) => p.button(/^(Slots|Pact)/, p.band())!;

  test("reads what is left by level, and spends one by the op Uses sends, once, then closes", async () => {
    const p = await panel({ token: "t1" }, P1, caster({ slots: [1] }));
    assert.equal(slots(p).textContent, "Slots 3, 2");
    assert.equal(slots(p).getAttribute("aria-label"), "Slots 3, 2, left by level. Use a spell slot");
    await pointer(slots(p));
    assert.deepEqual(words(), ["Level 1, 3 left", "Level 2, 2 left"]);
    await pointer(rows()[1]!);
    assert.equal(rows()[1]!.getAttribute("aria-busy"), "true", "it waits, open");
    await pointer(rows()[1]!);
    await pointer(rows()[0]!);
    assert.deepEqual(p.sent, [{ t: "actor.use", target: { characterId: "mira" }, use: { kind: "slot", level: 2 } }], "a second tap sends nothing");
    await p.deliver();
    assert.equal(rows().length, 0, "it closes with the answer");
    assert.equal(slots(p).textContent, "Slots 3, 1");
    assertFocus(slots(p));
  });

  test("a level with none left says why it is off and sends nothing, and a key opens on the first with some", async () => {
    const p = await panel("page", P1, caster({ slots: [4] }));
    slots(p).focus();
    await press("Enter");
    assert.equal(rows()[0]!.getAttribute("aria-disabled"), "true");
    assert.match(rows()[0]!.textContent, /No level 1 spell slots left/);
    assertFocus(rows()[1]!);
    await pointer(rows()[0]!);
    assert.equal(p.sent.length, 0);
  });

  test("Pact Magic stands last, or alone", async () => {
    const both = await panel({ token: "t1" }, DM, caster(undefined, [{ id: "wizard", level: 3 }, { id: "warlock", level: 5 }]));
    assert.equal(slots(both).textContent, "Slots 4, 2, Pact 2");
    await pointer(slots(both));
    assert.deepEqual(words(), ["Level 1, 4 left", "Level 2, 2 left", "Pact Magic, level 3, 2 left"]);
    await pointer(rows()[2]!);
    assert.deepEqual(both.sent, [{ t: "actor.use", target: { characterId: "mira" }, use: { kind: "pact" } }]);
    await leave();
    const alone = await panel({ token: "t1" }, DM, caster(undefined, [{ id: "warlock", level: 5 }]));
    assert.equal(slots(alone).textContent, "Pact 2");
  });

  test("a refusal says why in the menu, which stays open and takes another pick", async () => {
    const p = await panel({ token: "t1" }, P1, caster({ slots: [0, 1] }));
    await pointer(slots(p));
    const spend = { t: "actor.use", target: { characterId: "mira" }, use: { kind: "slot", level: 2 } } as Op;
    p.unheard(spend);
    await pointer(rows()[1]!);
    await p.deliver();
    const said = page.querySelectorAll('[role="status"]').map((el) => el.textContent).filter((words) => words !== "");
    assert.deepEqual(said, ["No level 2 spell slots left."]);
    assert.deepEqual(words(), ["Level 1, 4 left", "Level 2, 0 left"]);
    await pointer(rows()[0]!);
    assert.equal(p.sent.length, 2);
    await p.deliver();
    assert.equal(rows().length, 0);
    await pointer(slots(p));
    assert.deepEqual(page.querySelectorAll('[role="status"]').filter((el) => el.textContent !== "").length, 0, "the words go with the menu");
  });

  test("a creature with no slots, and Spell slots hidden on this device, have no button", async () => {
    const fighter = await panel({ token: "t1" }, DM, caster(undefined, [{ id: "fighter", level: 3 }]));
    assert.ok(slots(fighter) === null, "it has a slots button");
    await leave();
    setModuleShown("spellSlots", "dm", false);
    const hidden = await panel({ token: "t1" });
    assert.ok(slots(hidden) === null, "it has a slots button");
    assert.ok(hidden.band());
  });
});

describe("Uses and rest while it is shut", () => {
  const rage = { id: "rage", name: "Rage", max: 3, used: 1, reset: "shortOne", preset: "barbarian-rage", level: 5, atLevel: 5 } as const;
  const LINE = '[data-search="token.uses"], [data-search="character.uses"]';

  test("what a new level asks stands above its line, on the page and on the token panel, and goes with the answer", async () => {
    for (const on of ["page", { token: "t1" }] as const) {
      const p = await panel(on, P1, { characters: { mira: mira({ level: 6, classes: undefined, resources: [rage] }) } });
      p.folds.tap(on === "page" ? "page.uses" : "uses", false, false);
      await settled();
      const group = p.pane.querySelector("[data-uses-of]")!;
      const text = group.textContent ?? "";
      assert.ok(text.includes("Your level went up. Update Barbarian resources?"), JSON.stringify(on));
      assert.ok(text.indexOf("Your level went up") < text.indexOf("Uses and rest"), "the question comes first");
      assert.equal(group.querySelector('[data-kind="openLine"]')?.getAttribute("aria-expanded"), "false");
      assert.ok(p.button("Update", group), "answered with one tap");
      await leave();
    }
  });

  test("a creature with no character says what it has", async () => {
    const legendary = { actionsMax: 3, actionsUsed: 1, resistMax: 3, resistUsed: 0 };
    const p = await panel({ token: "d1" }, DM, { tokens: { d1: token("d1", { name: "Dragon", actor: { inline: actor({ legendary }) } }) } });
    p.folds.tap("uses", false, false);
    await settled();
    assert.match(p.pane.querySelector(LINE)?.textContent ?? "", /Legendary Actions 2\/3, Legendary Resistance 3\/3/);
  });
});

describe("Remove in a condition's form", () => {
  const conditions = { effects: [{ id: "plain", key: "poisoned" }, { id: "saved", key: "restrained", save: { ability: "str", dc: 13 } }] } as Partial<Actor>;
  const removes = (sent: readonly ClientOp[]) => sent.flatMap((op) => (op.t === "actor.effect.remove" ? [op.effectId] : []));

  test("asks a player where a save goes with it, and takes a plain one off at once, as the DM's does with either", async () => {
    for (const [you, name, asks] of [[P1, "Poisoned", false], [P1, "Restrained", true], [DM, "Restrained", false]] as const) {
      const p = await panel({ token: "t1" }, you, { characters: { mira: mira({}, conditions) } });
      await pointer(p.button(name)!);
      await pointer(p.button("Remove")!);
      const how = `${you.role}, ${name}`;
      assert.equal(removes(p.sent).length, asks ? 0 : 1, how);
      if (asks) {
        await pointer(p.button("Remove?")!, { at: performance.now() + 1_000 });
        assert.deepEqual(removes(p.sent), ["saved"], how);
      }
      await leave();
    }
  });
});
