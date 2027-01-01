import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, DM, P1, room, token } from "#shared/testutil.ts";
import { theme } from "../../lib/theme.ts";
import { diceChoicesSlot } from "./useDicePanel.ts";
import { ReceiptTracker, receiptsSlot } from "./useReceipt.ts";

/*
 * The roller's part of the dice pass (docs/design/design-v1-dice-pass.md 4, 7.4
 * and 7.7): the roll modes as "Next roll" with Adv and Dis as two boxes and
 * Secret apart, the sticky line's row in the middle of its painted box,
 * and the quick dice standing on the field's edge.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { hintFor, HINTS, LastResult, ResultRest, RollModes, Roller, settleDropped, wrappedOut } = await import("./Roller.tsx");
const { PanelHere } = await import("../panels.ts");

function modes(props: Partial<Parameters<typeof RollModes>[0]> = {}): string {
  return renderToStaticMarkup(createElement(RollModes, { adv: false, dis: false, secret: false, dm: true, onPress() {}, ...props }));
}

/** Each control's opening tag, by its name: a button's, or the input under a choice. */
function controls(markup: string): Map<string, string> {
  return new Map([...markup.matchAll(/<(?:button|input)[^>]*aria-label="([^"]+)"[^>]*>/g)].map((m) => [m[1]!, m[0]]));
}

/** Each button's opening tag, by its name. */
function buttons(markup: string): Map<string, string> {
  return new Map([...markup.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>/g)].map((m) => [m[1]!, m[0]]));
}

function inRoom(viewer: Viewer, children: unknown[], scope = new RoomScope(), connection = "open", shown = true, state = room()): string {
  const view = projectState(state, viewer, { sceneId: "s1" }) as unknown as RoomState;
  const store = createStore(() => ({ view, roomId: "r1", connection, you: viewer, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1 } as never,
      ui: {} as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(PanelHere, { id: "dice", shown }, ...(children as never[])) as never }),
    }),
  );
}

describe("the roll modes: Next roll, Adv and Dis joined, Secret apart (4)", () => {
  test("one group named For the next roll, marked, with the visible words inside its name and heard once", () => {
    const markup = modes();
    assert.match(markup, /^<div role="group" aria-label="For the next roll" data-dice-modes=""/);
    const label = /<span aria-hidden="true" style="([^"]*)">Next roll<\/span>/.exec(markup);
    assert.ok(label, "the visible words, hidden from a screen reader, which hears the group's name");
    assert.match(label[1]!, new RegExp(`font-size:${theme.font.small}px;font-weight:${theme.weight.bold}`));
    assert.doesNotMatch(label[1]!, /text-transform/, "bold words, as every heading");
    assert.match(markup, /^<div[^>]*style="display:flex;flex-wrap:wrap;align-items:center;gap:8px"/, "the label centered on the controls' middle, 8 px apart");
  });

  test("three controls by their names, in reading order Adv, Dis, Secret, none on", () => {
    const named = controls(modes({ dm: true }));
    assert.deepEqual([...named.keys()], ["Adv, Advantage", "Dis, Disadvantage", "Secret, Hide from players"]);
    for (const name of ["Adv, Advantage", "Dis, Disadvantage"]) {
      assert.match(named.get(name)!, /type="radio"/);
      assert.doesNotMatch(named.get(name)!, /checked/);
    }
    assert.match(named.get("Secret, Hide from players")!, /role="switch" aria-checked="false"/);
    assert.deepEqual([...controls(modes({ dm: false })).keys()], ["Adv, Advantage", "Dis, Disadvantage", "Secret, Only the DM sees it"]);
  });

  test("Adv and Dis are one shape with a line between them and no frame, in one group of their own that Secret is not in", () => {
    const pair = /<div role="radiogroup" aria-label="Advantage or Disadvantage" style="([^"]*)">([\s\S]*?)<\/div>/.exec(modes());
    assert.ok(pair, "the pair's own group");
    assert.doesNotMatch(pair[0], /data-kind-frame/);
    assert.doesNotMatch(pair[1]!, /gap:|wrap:wrap/);
    assert.equal([...pair[2]!.matchAll(/data-divider/g)].length, 1);
    assert.equal([...pair[2]!.matchAll(/data-kind="chooseApart"/g)].length, 2);
    assert.doesNotMatch(pair[2]!, /Secret/);
  });

  test("the one that is on is marked, the other not", () => {
    for (const [on, off, props] of [["Adv, Advantage", "Dis, Disadvantage", { adv: true }], ["Dis, Disadvantage", "Adv, Advantage", { dis: true }]] as const) {
      const named = controls(modes(props));
      assert.match(named.get(on)!, /checked=""/);
      assert.doesNotMatch(named.get(off)!, /checked=""/);
    }
  });

  test("Secret's eye is open while everyone will see the roll, and crossed and lit while only the DM will", () => {
    const secret = (on: boolean) => /<span data-dice-secret=""[^>]*>([\s\S]*?)<\/span><\/div>$/.exec(modes({ secret: on }))![1]!;
    const eye = (markup: string) => /<svg[\s\S]*?<\/svg>/.exec(markup)![0];
    assert.match(eye(secret(false)), /<circle/, "an open eye");
    assert.doesNotMatch(eye(secret(true)), /<circle/, "a crossed one");
    assert.match(secret(true), /aria-checked="true"/);
    assert.ok(secret(true).includes(theme.color.accentTint) && !secret(false).includes(theme.color.accentTint));
  });
});

describe("the roller's frame (7.4, 7.7, 7.9)", () => {
  test("the sticky line gives the pane's top padding back half above its row and half below, its height unchanged", () => {
    const scope = new RoomScope();
    const choices = scope.get(diceChoicesSlot);
    choices.setState({ last: { error: "Not a dice formula", at: 1 } });
    choices.getInitialState = choices.getState;
    const markup = inRoom(DM, [createElement(LastResult, { key: "last", onOpen() {} })], scope);
    const line = /<div data-dice-last="" style="([^"]*)"/.exec(markup);
    assert.ok(line);
    assert.match(line[1]!, /margin:calc\(var\(--rvtt-roll-above, 0px\) - var\(--pane-pad-top, 0px\)\) 0 0;padding:calc\(var\(--pane-pad-top, 0px\) \/ 2\) 0/);
    assert.match(markup, new RegExp(`min-height:${theme.touch}px`), "its row one touch target tall");
  });

  test("the quick dice stand 3 px wider on each side than the column, the room their end rings keep, so the d20 starts on the field's edge", () => {
    const markup = inRoom(P1, [createElement(Roller, { key: "roller" })]);
    assert.match(markup, /<div style="position:relative;display:flex;min-width:0;margin-inline:-3px"><div aria-label="Quick dice"/, "the strip's outer box, in the pane's padding");
    assert.match(markup, /aria-label="Quick dice"[^>]*style="[^"]*padding-inline:3px/);
    const first = markup.indexOf('aria-label="Add a d20"');
    assert.ok(first > 0 && first < markup.indexOf('aria-label="Add a d4"'), "the d20 leads");
  });

  test("the field's hint is the long one, which shows that words name a roll, until the field is measured too narrow for it", () => {
    const markup = inRoom(P1, [createElement(Roller, { key: "roller" })]);
    assert.match(markup, /placeholder="1d20\+5 Stealth or 2d6\+3 fire"/);
  });

  test("an empty field's line shows the signs of a mode, and a screen reader hears the words to type instead", () => {
    const markup = inRoom(P1, [createElement(Roller, { key: "roller" })]);
    const [, id] = markup.match(/aria-label="Dice formula"[^>]*aria-describedby="([^"]+)"/)!;
    const [, line] = markup.match(new RegExp(`<span id="${id}"[^>]*>(.*?)</div>`))!;
    assert.match(line!, /<span aria-hidden="true">&gt; Advantage, &lt; Disadvantage<\/span>/);
    assert.equal(line!.replace(/<span aria-hidden="true">.*?<\/span>/, "").replace(/<[^>]*>/g, ""), "Type adv for Advantage, dis for Disadvantage");
  });

  test("before the first roll the line says what comes there, with nothing to press and its live region in place, where the panel has room for it", () => {
    const last = (props: object) => inRoom(P1, [createElement(LastResult, { key: "last", onOpen() {}, ...props })]);
    const markup = last({ empty: true });
    assert.match(markup, /^<ol data-earlier-rolls="" aria-hidden="true"[^>]*><\/ol><div data-dice-last=""/, "the list for the rolls before it is empty and no reader's");
    assert.match(markup, />Your rolls show here\.</);
    assert.match(markup, new RegExp(`min-height:${theme.touch}px`), "as tall as a result's line");
    assert.doesNotMatch(markup, /<button/);
    assert.match(markup, /<span role="status" aria-live="polite"[^>]*><\/span>/, "so the first result is heard");
    for (const props of [{ empty: false }, {}]) assert.equal(last(props), "");
  });

  test("the line under the field takes two lines at most, and a screen reader hears all of it", () => {
    const markup = inRoom(P1, [createElement(Roller, { key: "roller" })]);
    const [, note] = markup.match(/<div data-dice-note="" style="([^"]*)"/)!;
    assert.match(note!, /min-height:1\.3em;line-height:1\.3em/, "one line until the words need more");
    assert.match(note!, /-webkit-line-clamp:2/);
    assert.doesNotMatch(note!, /nowrap/);
  });

  test("the hint is the longest that fits the field whole, else the shortest", () => {
    // Measured in the app's own font: 215.2, 112.5 and 55.9 px, in fields from 437 px wide to 125.
    const widths = new Map<string, number>([[HINTS[0], 215.2], [HINTS[1], 112.5], [HINTS[2], 55.9]]);
    const at = (room: number) => hintFor(room, (text) => widths.get(text)!);
    assert.equal(at(267), "1d20+5 Stealth or 2d6+3 fire");
    assert.equal(at(215.2), "1d20+5 Stealth or 2d6+3 fire", "exactly as wide as the field still fits");
    assert.equal(at(215), "1d20+5 Stealth");
    assert.equal(at(125), "1d20+5 Stealth");
    assert.equal(at(112), "1d20+5");
    assert.equal(at(20), "1d20+5", "with room for none, the shortest");
  });

  test("the roll modes sit last in the roller, after the quick dice", () => {
    const markup = inRoom(P1, [createElement(Roller, { key: "roller" })]);
    assert.ok(markup.indexOf("Quick dice") < markup.indexOf("data-dice-modes"));
    assert.match(markup, /aria-label="Secret, Only the DM sees it"/);
  });
});

test("no line of help stands under the modes, and a quick die is no roll with options of its own", () => {
  const html = inRoom(P1, [createElement(Roller)]);
  assert.doesNotMatch(html, /one-roll options/);
  for (const button of buttons(html).values()) if (button.includes("Add a d")) assert.doesNotMatch(button, /aria-haspopup|aria-keyshortcuts/);
});
test("the result announcement names returned effective modes and secrecy once", async () => {
  const { spokenResult } = await import("./Roller.tsx");
  const dice = [{ formula: "1d20+5", faces: [10], total: 15, cancelled: true as const }];
  assert.equal(spokenResult({ total: 15, label: "Dexterity save", sums: null, dice, more: 0 }, null, undefined, true), "Rolled 15: Dexterity save, Normal: Advantage and Disadvantage cancelled, Secret.");
  assert.equal(spokenResult({ total: 15, label: "Stealth check", sums: "10 + 5", dice: [{ ...dice[0]!, mode: "adv", cancelled: undefined }], more: 0 }, "Pass"), "Rolled 15 (10 + 5), Pass: Stealth check, Advantage.");
  assert.equal(spokenResult({ total: 15, label: undefined, sums: null, dice: [{ ...dice[0]!, cancelled: undefined }], more: 0 }, null), "Rolled 15, Normal.");
});

test("offline sticky Again reaches the existing connection error handler", () => {
  const scope = new RoomScope();
  const choices = scope.get(diceChoicesSlot);
  choices.setState({ last: { tag: "previous", rolls: [{ formula: "1d20+5" }], to: "all" } });
  choices.getInitialState = choices.getState;
  scope.get(receiptsSlot).answer("previous", 0, "taken");
  type Node = { props?: { children?: unknown; icon?: string; onClick?(e: unknown): void } };
  let click: ((e: unknown) => void) | undefined;
  const find = (tree: unknown): void => {
    if (Array.isArray(tree)) { tree.forEach(find); return; }
    const node = tree as Node | null;
    if (!node?.props) return;
    if (node.props.icon === "again") click = node.props.onClick;
    find(node.props.children);
  };
  function Probe() { find(LastResult({ onOpen() {} })); return null; }
  inRoom(P1, [createElement(Probe)], scope, "closed");
  assert.ok(click);
  click({ detail: 1 });
  assert.ok(choices.getState().last && "error" in choices.getState().last!);
  assert.equal((choices.getState().last as { error: string }).error, "Rolling needs a connection.");
});

describe("one announcer per roll: the sticky line yields to the surface that sent the roll (docs/design/design-v1-stat-block-rolls.md 8)", () => {
  // Real only once the tracker holds claims. On the contract's stubs a claim changes nothing.
  const real = (() => {
    const probe = new ReceiptTracker();
    probe.claimVoice("x");
    return !probe.maySpeak("x", false);
  })();

  function sticky(settle: (tracker: ReceiptTracker) => void, before?: (tracker: ReceiptTracker) => void, more = {}): string {
    const scope = new RoomScope();
    const choices = scope.get(diceChoicesSlot);
    choices.setState({ last: { tag: "B", rolls: [{ formula: "1d20+5" }], to: "all", ...more } });
    choices.getInitialState = choices.getState;
    const tracker = scope.get(receiptsSlot);
    const log = [{ id: "1:0", at: "", kind: "event", data: { type: "dice", tag: "B", by: "dm1", to: "all", rolls: [{ formula: "1d20+5", faces: [10], total: 15, label: "Dexterity save" }] } }];
    tracker.env = { lookup: () => Promise.resolve({ parts: [] }), log: () => log as never };
    before?.(tracker);
    settle(tracker);
    return inRoom(DM, [createElement(LastResult, { key: "last", onOpen() {} })], scope);
  }
  const taken = (t: ReceiptTracker) => t.answer("B", 0, "taken");
  const refused = (t: ReceiptTracker) => t.answer("B", 0, "refused", { code: "forbidden", message: "Nope.", text: "Nope." });

  test("a block's roll shows in the line and the line says nothing", { skip: !real }, () => {
    const markup = sticky(taken, (t) => void t.claimVoice("B"));
    assert.match(markup, />15</, "the result still shows");
    assert.match(markup, /aria-live="polite"[^>]*><\/span>/, "its live region stays empty");
  });

  test("a block's refused roll shows in the line with no alert role", { skip: !real }, () => {
    const markup = sticky(refused, (t) => void t.claimVoice("B"));
    assert.match(markup, /<span style="color:[^"]*">Nope\.<\/span>/);
    assert.doesNotMatch(markup, /role="alert"/);
  });

  test("a claim released before anyone said the roll lets the line say it once", { skip: !real }, () => {
    const markup = sticky(taken, (t) => t.claimVoice("B")());
    assert.match(markup, /aria-live="polite"[^>]*>Rolled 15/);
    const refusal = sticky(refused, (t) => t.claimVoice("B")());
    assert.match(refusal, /role="alert"[^>]*>Nope\./);
  });

  test("a panel roll nobody claims is said by the line as before", () => {
    const markup = sticky(taken);
    assert.match(markup, /aria-live="polite"[^>]*>Rolled 15/);
    assert.match(sticky(refused), /role="alert"[^>]*>Nope\./);
  });

  test("Again stands beside a refused roll, but for a damage that named its critical hit (A123-04)", () => {
    const again = (markup: string) => />Again</.test(markup);
    assert.deepEqual([again(sticky(refused)), again(sticky(taken, undefined, { spent: true })), again(sticky(refused, undefined, { spent: true }))], [true, true, false]);
  });
});

test("a hidden Dice pane's sticky line shows nothing of the roll and says nothing, so the toast can (docs/design/design-v1-stat-block-rolls.md 8)", () => {
  const scope = new RoomScope();
  const choices = scope.get(diceChoicesSlot);
  choices.setState({ last: { tag: "H", rolls: [{ formula: "1d20+5" }], to: "all" } });
  choices.getInitialState = choices.getState;
  const tracker = scope.get(receiptsSlot);
  const log = [{ id: "1:0", at: "", kind: "event", data: { type: "dice", tag: "H", by: "dm1", to: "all", rolls: [{ formula: "1d20+5", faces: [10], total: 15, label: "Acrobatics" }] } }];
  tracker.env = { lookup: () => Promise.resolve({ parts: [] }), log: () => log as never };
  tracker.answer("H", 0, "taken");
  const line = (shown: boolean) => inRoom(DM, [createElement(LastResult, { key: "last", onOpen() {} })], scope, "open", shown);
  const hidden = line(false);
  assert.doesNotMatch(hidden, />15</);
  assert.doesNotMatch(hidden, /Rolled 15/);
  assert.match(line(true), /aria-live="polite"[^>]*>Rolled 15/);
});

test("an answer's line says the roll's name the option gave it, since its roll has none (LP27-A-BLOCK-3)", () => {
  const scope = new RoomScope();
  const choices = scope.get(diceChoicesSlot);
  choices.setState({ last: { tag: "N", once: true, label: "Wisdom save" } });
  choices.getInitialState = choices.getState;
  const tracker = scope.get(receiptsSlot);
  const log = [{ id: "1:0", at: "", kind: "event", data: { type: "roll", test: { kind: "save", ability: "wis" }, tag: "N", characterId: "c1", dc: 15, dcShown: true, resultShown: true, total: 23, result: "pass", dice: { formula: "1d20+6", faces: [17], total: 23 } } }];
  tracker.env = { lookup: () => Promise.resolve({ parts: [] }), log: () => log as never };
  tracker.answer("N", 0, "taken");
  const markup = inRoom(DM, [createElement(LastResult, { key: "last", onOpen() {} })], scope);
  assert.match(markup, /data-result-label=""[^>]*>Wisdom save</);
  assert.match(markup, /aria-live="polite"[^>]*>Rolled 23, Pass: Wisdom save, Normal\.<\/span>/);
});

describe("a roll nobody named goes by its dice as asked (docs/design/design-v1-roll-clarity.md A3)", () => {
  /** The newest roll's line for one stored roll, as the DM's Dice panel draws it. */
  function line(roll: object, last: object = {}): string {
    const scope = new RoomScope();
    const choices = scope.get(diceChoicesSlot);
    choices.setState({ last: { tag: "U", rolls: [{ formula: "1d20" }], to: "all", ...last } as never });
    choices.getInitialState = choices.getState;
    const tracker = scope.get(receiptsSlot);
    const log = [{ id: "1:0", at: "", kind: "event", data: { type: "dice", tag: "U", by: "dm1", to: "all", rolls: [roll] } }];
    tracker.env = { lookup: () => Promise.resolve({ parts: [] }), log: () => log as never };
    tracker.answer("U", 0, "taken");
    return inRoom(DM, [createElement(LastResult, { key: "last", onOpen() {} })], scope);
  }
  const label = (markup: string) => /<span data-result-label=""([^>]*)>([^<]*)</.exec(markup);

  test("muted where its label would stand, so the die's face beside it is no number of its own", () => {
    const got = label(line({ formula: "1d20", faces: [10], total: 10 }));
    assert.equal(got?.[2], "1d20");
    assert.ok(got![1]!.includes(`color:${theme.color.textMuted}`));
  });

  test("with Advantage as it was asked, never the two dice it stores, shown and said alike", () => {
    const markup = line({ formula: "2d20kh1+5", faces: [12, 4], total: 17, mode: "adv" });
    assert.equal(label(markup)?.[2], "1d20+5");
    assert.match(markup, /aria-live="polite"[^>]*>Rolled 17: 1d20\+5, Advantage\.</);
    assert.doesNotMatch(markup, /2d20kh1/);
    assert.match(line({ formula: "1d20+2", faces: [7], total: 9 }), />Rolled 9: 1d20\+2, Normal\.</);
  });

  test("a named roll keeps its name in the words' own color", () => {
    const markup = line({ formula: "1d20+5", faces: [10], total: 15, label: "Stealth" });
    const got = label(markup);
    assert.equal(got?.[2], "Stealth");
    assert.ok(!got![1]!.includes(theme.color.textMuted));
    assert.doesNotMatch(markup, /1d20\+5, Normal/);
  });
});

describe("what an attack roll means, under the newest roll (docs/design/design-v1-roll-clarity.md A2)", () => {
  const NB = "\u00a0";
  type Line = { face?: number; critOn?: 19; attack?: true; viewer?: Viewer; ac?: number; morganAc?: number; label?: string };
  /** Goblin 1's attack as the newest roll, with Morgan beside it on the map. */
  function newest(o: Line = {}): string {
    const face = o.face ?? 9;
    const viewer = o.viewer ?? DM;
    const morgan = token("morgan", { kind: "pc", name: "Morgan", x: 6, y: 5, disposition: "ally", actor: { inline: actor({ ac: o.morganAc ?? 15 }) } });
    const state = room({ tokens: { gob: token("gob", { name: "Goblin", x: 5, y: 5, disposition: "hostile" }), morgan } });
    const scope = new RoomScope();
    const choices = scope.get(diceChoicesSlot);
    choices.setState({ last: { tag: "K", rolls: [{ formula: "1d20+4" }], to: "all", ...("attack" in o ? (o.attack ? { attack: true } : {}) : { attack: true }) } as never });
    choices.getInitialState = choices.getState;
    const tracker = scope.get(receiptsSlot);
    const data = { type: "dice", tag: "K", by: viewer.memberId, to: "all", ...(o.ac !== undefined ? { ac: o.ac } : {}), rolls: [{ formula: "1d20+4", faces: [face], total: face + 4, tokenId: "gob", label: o.label ?? "Scimitar", ...(o.critOn ? { critOn: o.critOn } : {}) }] };
    tracker.env = { lookup: () => Promise.resolve({ parts: [] }), log: () => [{ id: "1:0", at: "", kind: "event", data }] as never };
    tracker.answer("K", 0, "taken");
    return inRoom(viewer, [createElement(LastResult, { key: "last", onOpen() {} })], scope, "open", true, state);
  }
  const under = (markup: string) => /<p data-attack-line=""[^>]*>([^<]*)<\/p>/.exec(markup)?.[1];
  const said = (markup: string) => /<span role="status" aria-live="polite"[^>]*>(Rolled[^<]*)<\/span>/.exec(markup)?.[1];

  test("the DM reads the comparison there and hears it after the result, once", () => {
    const markup = newest();
    assert.equal(under(markup), `Against Morgan (AC${NB}15):${NB}miss.`);
    assert.equal(said(markup), "Rolled 13: Scimitar, Normal. Against Morgan (AC 15): miss.");
  });

  test("a roll that came from no Attack button has no line, for either role", () => {
    for (const viewer of [DM, P1]) {
      const markup = newest({ attack: undefined, viewer });
      assert.doesNotMatch(markup, /data-attack-line/);
      assert.equal(said(markup), "Rolled 13: Scimitar, Normal.");
    }
  });

  test("a die that decides says so, and the words a wider critical range already gave are not said twice", () => {
    assert.equal(under(newest({ face: 1 })), "A miss.");
    assert.equal(said(newest({ face: 1 })), "Rolled 5, Natural 1: Scimitar, Normal. A miss.");
    assert.equal(under(newest({ face: 20 })), "Critical Hit.");
    assert.equal(said(newest({ face: 20 })), "Rolled 24, Natural 20: Scimitar, Normal. Critical Hit.");
    const wide = newest({ face: 19, critOn: 19 });
    assert.equal(under(wide), "Critical Hit.");
    assert.equal(said(wide)?.match(/Critical Hit/g)?.length, 1);
  });

  test("with nobody to compare with the DM gets no line, and a player's reads the same whatever AC is held", () => {
    assert.doesNotMatch(newest({ morganAc: 0 }), /data-attack-line/);
    for (const o of [{}, { morganAc: 0 }]) {
      const markup = newest({ viewer: P1, ...o });
      assert.equal(under(markup), "The DM decides if it hits.");
      assert.equal(said(markup), "Rolled 13: Scimitar, Normal. The DM decides if it hits.");
    }
  });

  test("its room under the line is given above the result too, so the two stay in the box's middle", () => {
    assert.match(newest(), /margin-top:4px;font-size/);
    assert.match(newest({ attack: undefined }), /margin-top:var\(--rvtt-chips-room, 0px\)/);
  });
});

test("a part of a result line's dice box is out of sight only from the line's foot down: small words centered on the first row sit a few px lower (review FU44-OPUS-2)", () => {
  // Measured in Chrome at 100% and 130%: "and 2 more" in 13 px words on the 24 px first row stands 2 px down, wrapped one row down 24. The line's top here is 100, its foot 124.
  const at = (top: number) => ({ getBoundingClientRect: () => ({ top }) });
  assert.equal(wrappedOut(at(100), 124), false, "a chip on the first row");
  assert.equal(wrappedOut(at(102), 124), false, "\"and 2 more\" centered on the first row");
  assert.equal(wrappedOut(at(123), 124), false);
  assert.equal(wrappedOut(at(124), 124), true, "the second row");
  assert.equal(wrappedOut(at(100 + 24 * 1.3), 100 + 24 * 1.3), true, "the second row at 130%");
});

describe("the \"+2\" for the chips a result line drops ends on one count (ROLLER-185-LOOP)", () => {
  /** `hiddenWith` from a table of what each count drawn hides, failing past a few dozen tries as React's update limit would. */
  const measured = (table: Record<number, number>) => {
    const tried: number[] = [];
    const hiddenWith = (n: number) => {
      tried.push(n);
      if (tried.length > 50) throw new Error(`no end: ${tried.slice(0, 8).join(", ")}…`);
      return table[n] ?? 0;
    };
    return { hiddenWith, tried };
  };

  test("nothing hidden draws none, and a count the \"+2\" holds is tried once more", () => {
    const none = measured({ 0: 0 });
    assert.equal(settleDropped(none.hiddenWith), 0);
    assert.deepEqual(none.tried, [0]);
    const two = measured({ 0: 2, 2: 2 });
    assert.equal(settleDropped(two.hiddenWith), 2);
    assert.deepEqual(two.tried, [0, 2]);
  });

  test("a \"+2\" that takes the room of another chip says the larger count", () => {
    const more = measured({ 0: 2, 2: 3, 3: 3 });
    assert.equal(settleDropped(more.hiddenWith), 3);
    assert.deepEqual(more.tried, [0, 2, 3], "it says what it drew last");
  });

  test("a count the \"+2\" brings back, as when it wraps out of sight and frees the dice's room, ends at once", () => {
    // pl3-b6 at 320 x 568 at 130%: drawn, the "+3" and the dice wrapped out together, and with neither the line had room again.
    const flips = measured({ 0: 3, 3: 0 });
    assert.equal(settleDropped(flips.hiddenWith), 3);
    assert.deepEqual(flips.tried, [0, 3]);
    const climbs = measured({ 0: 1, 1: 2, 2: 1 });
    assert.equal(settleDropped(climbs.hiddenWith), 2);
    assert.deepEqual(climbs.tried, [0, 1, 2]);
  });

  test("any table of counts ends within one try a chip, on a count it drew", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let run = 0; run < 500; run++) {
      const chips = 1 + next(12);
      const table: Record<number, number> = {};
      for (let n = 0; n <= chips; n++) table[n] = next(chips + 1);
      const { hiddenWith, tried } = measured(table);
      const said = settleDropped(hiddenWith);
      assert.ok(tried.length <= chips + 1, `run ${run}: ${tried.length} tries for ${chips} chips`);
      assert.equal(tried[tried.length - 1], said, `run ${run}: the "+2" drawn last is the count said`);
      assert.ok(said === 0 || said === table[tried[tried.length - 2]!], `run ${run}: the count said was measured`);
    }
  });
});

describe("the newest roll line's name", () => {
  /** What a screen reader reads of a line's markup: its text outside every aria-hidden box. */
  function read(markup: string): string {
    let out = "";
    let depth = 0;
    let hiddenAt = -1;
    for (const m of markup.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
      if (m[4] !== undefined) {
        if (hiddenAt < 0) out += m[4];
        continue;
      }
      const [, closing, , attrs] = m;
      if (/\/>$/.test(attrs ?? "") || /^(br|img|input|hr|svg)$/.test(m[2]!)) continue;
      if (closing) {
        depth--;
        if (depth < hiddenAt) hiddenAt = -1;
      } else {
        depth++;
        if (hiddenAt < 0 && /aria-hidden="true"/.test(attrs ?? "")) hiddenAt = depth;
      }
    }
    return out.replace(/\s+/g, " ").trim();
  }
  const dice = [{ formula: "2d20kh1+5", faces: [14, 6], total: 19 }];
  const draw = (more: number) => renderToStaticMarkup(createElement(ResultRest, { sum: null, label: "Dexterity save", dice, more, verdict: "Pass" }));

  test("is the label and the verdict, never a die, however many dice the line has room for", () => {
    const narrow = read(draw(3));
    const wide = read(draw(0));
    assert.equal(wide, "PassDexterity save", "the verdict stands first in the row, laid out from the right");
    assert.equal(narrow, wide, "dice dropped for width change no word of the name");
  });
});
