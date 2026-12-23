import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import type { CustomMonster, SavedEncounterMonster } from "#shared/model.ts";
import { customMonster } from "#shared/testutil.ts";
import { SAID_MS, SaidWords, type Said } from "../../lib/said.ts";
import type { Draft } from "./draft.ts";

/*
 * What a press on an encounter's Add one row does beside adding: the count
 * on the row, the words, the row held still, and where focus goes once the
 * press filled the encounter. Server rendering runs no effects and keeps no
 * state, so the layout effects, the refs and the region's words are caught
 * as the list renders, and run here as a commit would.
 */

const captureKey = Symbol.for("encounters-panel-hooks");
let effects: { run(): void; deps: readonly unknown[] }[] = [];
let refs: { current: unknown }[] = [];
let said: Said[] = [];
const words = new SaidWords((next) => said.push(next));
(globalThis as Record<symbol, unknown>)[captureKey] = {
  layout: (run: () => void, deps: readonly unknown[]) => void effects.push({ run, deps }),
  ref(initial: unknown) {
    const made = { current: initial };
    refs.push(made);
    return made;
  },
  said: () => [said.at(-1) ?? { key: 0, text: "" }, (text: string) => words.say(text)],
};
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/encounters/EncountersPanel.tsx")) return result;
    let source = String(result.source);
    for (const [hook, name] of [["useLayoutEffect(", "layout("], ["useRef(", "ref("], ["useSaid(", "said("]] as const) {
      assert.ok(source.includes(hook), `the list still uses ${hook}`);
      source = source.replaceAll(hook, `globalThis[Symbol.for("encounters-panel-hooks")].${name}`);
    }
    return { ...result, source };
  },
});

const page = globalThis as { localStorage?: unknown; document?: unknown; getComputedStyle?: unknown };
page.localStorage = { getItem: () => null, setItem: () => {} };

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { drawn } = await import("../../components/testing/drawn.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { AddMonsters, AddRow } = await import("./EncountersPanel.tsx");

const ROOM = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`m${i}`, customMonster(`m${i}`, { name: `Warden ${String(i).padStart(2, "0")}` })])) as Record<string, CustomMonster>;

type Candidate = Parameters<typeof AddRow>[0]["candidate"];
type AddRowProps = Parameters<typeof AddRow>[0];

function draftWith(monsters: SavedEncounterMonster[]): Draft {
  return { name: "", monsters, party: null };
}

/** `n` kinds, the first with whatever count makes `creatures` in all. */
function horde(n: number, creatures = n): Draft {
  return draftWith(Array.from({ length: n }, (_, i) => ({ monsterId: `m${i}`, count: i === 0 ? creatures - n + 1 : 1 })));
}

function each(node: ReactNode, visit: (el: ReactElement<Record<string, unknown>>) => void): void {
  if (Array.isArray(node)) return node.forEach((child) => each(child as ReactNode, visit));
  if (!isValidElement<Record<string, unknown>>(node)) return;
  visit(node);
  each(node.props.children as ReactNode, visit);
}

/**
 * The list over one draft, in a pane 400 px tall scrolled to 700, with the
 * pressed row 800 px down its content and the 50 creature limit's line at
 * 100. A press draws `adds` px above the row, in `content` px in all.
 */
function list(draft: Draft, adds = 0, content = 3000) {
  effects = [];
  refs = [];
  let above = 0;
  let sent: Draft | null = null;
  const style = { overflowAnchor: "auto", overflowY: "auto", scrollPaddingTop: "", scrollPaddingBottom: "" };
  const scroller = { style, scrollTop: 700, scrollHeight: content, clientHeight: 400, offsetHeight: 400, offsetWidth: 300, currentCSSZoom: 1, parentElement: null, getBoundingClientRect: () => ({ top: 0, bottom: 400, left: 0, right: 300, width: 300 }) };
  const at = (y: () => number, height: number) => () => ({ top: y() - scroller.scrollTop, bottom: y() + height - scroller.scrollTop, left: 0, right: 300, width: 300 });
  const doc = { activeElement: null as unknown, body: {} };
  doc.activeElement = doc.body;
  page.document = doc;
  page.getComputedStyle = (el: { style?: unknown }) => el.style ?? {};
  const row = { closest: () => scroller, getBoundingClientRect: at(() => 800 + above, 56) };
  const limit = { tagName: "DIV", parentElement: scroller, getBoundingClientRect: at(() => 100, 20), focus: () => void (doc.activeElement = limit) };
  const foot = { current: { style: { height: "" } } as unknown as HTMLDivElement };
  const store = createStore(() => ({ roomId: "R1" }));
  const tree = drawn(AddMonsters, { srd: { list: [], byId: new Map(), failed: false }, monsters: ROOM, draft, foot, onAdd: (next) => void (sent = next) }, (child) =>
    createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: child }) }),
  );
  const rows: AddRowProps[] = [];
  each(tree, (el) => void (el.type === AddRow && rows.push(el.props as unknown as AddRowProps)));
  const rowOf = (id: string) => {
    const found = rows.find((r) => r.candidate.key === `room:${id}`);
    assert.ok(found, `no row for ${id}`);
    return found;
  };
  const settle = effects.find((e) => e.deps.includes(draft));
  assert.ok(settle, "a layout effect follows each draft");
  return {
    tree,
    rowOf,
    scroller,
    doc,
    row,
    limit,
    foot: () => foot.current.style.height,
    /** A commit an edit elsewhere in the editor brings, such as a count's own buttons. */
    commit: () => settle.run(),
    /** The commit after the DM types another search or changes a filter. */
    search: () => effects.find((e) => e.deps.includes(""))!.run(),
    top: () => row.getBoundingClientRect().top,
    /** A press on a monster's row, then the commit it brings, if the draft changed. Answers the draft the editor heard. */
    press(id: string, opts: { focused?: boolean } = {}): Draft {
      if (opts.focused) doc.activeElement = row;
      sent = null;
      const { candidate, onAdd } = rowOf(id);
      onAdd(candidate, row as unknown as HTMLElement);
      const next = sent as Draft | null;
      assert.ok(next, "the editor hears each press");
      if (next !== draft) {
        above = adds;
        // The line is drawn, and its ref set, only in a commit whose encounter is full.
        if (next.monsters.reduce((n, m) => n + m.count, 0) >= 50) refs.find((r) => r.current === null)!.current = limit;
        settle.run();
      }
      return next;
    },
  };
}

const markup = (candidate: Candidate, count: number) => renderToStaticMarkup(createElement(AddRow, { candidate, count, disabled: false, onAdd() {} }));

describe("a press on an Add one row", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
    said = [];
  });
  afterEach(() => {
    words.stop();
    mock.timers.reset();
    delete page.document;
    delete page.getComputedStyle;
  });

  test("it adds one, says the monster and how many of it there are, and the row stands still while its card goes in above", () => {
    const l = list(draftWith([]), 94);
    const before = l.top();
    assert.deepEqual(l.press("m1", { focused: true }).monsters, [{ monsterId: "m1", count: 1 }]);
    assert.equal(said.at(-1)?.text, "Warden 01 added. 1 in this encounter.");
    assert.equal(l.top(), before);
    assert.equal(l.scroller.scrollTop, 794);
    assert.equal(l.scroller.style.overflowAnchor, "auto");
    assert.equal(l.doc.activeElement, l.row, "focus stays on it");
  });

  test("where the content is too short to scroll that far the editor's foot makes room, until another search or filter", () => {
    const l = list(draftWith([]), 94, 1100);
    l.press("m1");
    assert.equal(l.foot(), "94px");
    l.search();
    assert.equal(l.foot(), "0px");
  });

  test("a row's own press hands over the row it was made on", () => {
    const heard: unknown[] = [];
    const { candidate } = list(draftWith([])).rowOf("m1");
    refs = [];
    const row = drawn(AddRow, { candidate, count: 0, disabled: false, onAdd: (...args) => void heard.push(args) }) as ReactElement<{ onClick(): void }>;
    const button = {};
    refs[0]!.current = button;
    row.props.onClick();
    assert.deepEqual(heard, [[candidate, button]]);
  });

  test("the count leads the row's detail, for every line of the monster, in its lair and out", () => {
    const l = list(draftWith([{ monsterId: "m1", count: 2, inLair: true }, { monsterId: "m1", count: 1 }]));
    assert.equal(l.rowOf("m1").count, 3);
    assert.ok(markup(l.rowOf("m1").candidate, l.rowOf("m1").count).includes(">×3 · CR 2 · 450 XP<"));
    assert.ok(markup(l.rowOf("m2").candidate, l.rowOf("m2").count).includes(">CR 2 · 450 XP<"), "none in the encounter, no count");
    l.press("m1");
    assert.equal(said.at(-1)?.text, "Warden 01 added. 4 in this encounter.");
  });

  test("the words go after ten seconds, from the node that held them, and the same words again start another", () => {
    const region = (tree: ReactNode) => {
      const found: { key: unknown; text: unknown }[] = [];
      each(tree, (el) => {
        if (el.props.role !== "status") return;
        const node = el.props.children as ReactElement<{ children: unknown }>;
        found.push({ key: node.key, text: node.props.children });
      });
      assert.equal(found.length, 1, "one region of its own");
      return found[0]!;
    };
    assert.equal(region(list(draftWith([])).tree).text, "", "there from the start, so a reader hears it change");
    list(draftWith([])).press("m1");
    const spoken = region(list(draftWith([])).tree);
    assert.equal(spoken.text, "Warden 01 added. 1 in this encounter.");
    mock.timers.tick(SAID_MS);
    assert.deepEqual(region(list(draftWith([])).tree), { key: spoken.key, text: "" });
    list(draftWith([])).press("m1");
    assert.notEqual(region(list(draftWith([])).tree).key, spoken.key);
  });

  test("Enter on the row that adds the 50th creature says the encounter is full and moves focus to the limit's line, scrolled into view", () => {
    const l = list(horde(2, 49), 20);
    assert.equal(l.limit.getBoundingClientRect().top, -600, "out of sight above the results");
    l.press("m1", { focused: true });
    assert.equal(said.at(-1)?.text, "Warden 01 added. 2 in this encounter. The encounter is full.");
    assert.equal(l.doc.activeElement, l.limit);
    const line = l.limit.getBoundingClientRect();
    assert.ok(line.top >= 0 && line.bottom <= 400, `the line shows: ${line.top} to ${line.bottom}`);
    assert.equal(l.scroller.style.overflowAnchor, "auto");
    l.doc.activeElement = l.row;
    l.commit();
    assert.equal(l.doc.activeElement, l.row, "a later edit of the full encounter keeps focus where it is");
  });

  test("a tap that focused nothing adds the 50th creature with the same words, moves no focus, and the row stands still", () => {
    const l = list(horde(2, 49), 20);
    const before = l.top();
    l.press("m1");
    assert.equal(said.at(-1)?.text, "Warden 01 added. 2 in this encounter. The encounter is full.");
    assert.equal(l.doc.activeElement, l.doc.body);
    assert.equal(l.top(), before);
  });

  test("a full encounter turns every row off and says why in a line that can take focus", () => {
    const l = list(horde(2, 50));
    assert.ok(l.rowOf("m1").disabled && l.rowOf("m5").disabled);
    const lines: ReactElement<Record<string, unknown>>[] = [];
    each(l.tree, (el) => void (el.props.tabIndex === -1 && lines.push(el)));
    assert.equal(lines.length, 1);
    assert.ok(renderToStaticMarkup(lines[0]!).includes("An encounter holds at most 50 creatures."));
  });

  test("the press that adds the 20th kind says so and keeps focus on its row, which adds another", () => {
    const l = list(horde(19));
    const next = l.press("m19", { focused: true });
    assert.equal(said.at(-1)?.text, "Warden 19 added. 1 in this encounter. This encounter holds the most kinds of monster.");
    assert.equal(l.doc.activeElement, l.row);
    const after = list(next);
    assert.deepEqual([after.rowOf("m19").disabled, after.rowOf("m0").disabled, after.rowOf("m20").disabled], [false, false, true]);
    assert.equal(after.press("m19", { focused: true }).monsters.at(-1)!.count, 2);
    assert.equal(said.at(-1)?.text, "Warden 19 added. 2 in this encounter.");
  });

  test("one press that reaches both limits speaks and moves focus for the 50 creatures alone", () => {
    const l = list(horde(19, 49));
    l.press("m19", { focused: true });
    assert.equal(said.at(-1)?.text, "Warden 19 added. 1 in this encounter. The encounter is full.");
    assert.equal(l.doc.activeElement, l.limit);
  });

  test("a press the draft refuses says nothing, moves no focus and leaves the scrolling as it was", () => {
    const full = horde(2, 50);
    const l = list(full);
    assert.equal(l.press("m1", { focused: true }), full);
    assert.deepEqual(said, []);
    assert.equal(l.doc.activeElement, l.row);
    assert.equal(l.scroller.style.overflowAnchor, "auto");
  });
});
