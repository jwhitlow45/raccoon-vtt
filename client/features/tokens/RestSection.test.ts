import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Viewer } from "#shared/model.ts";
import { REST_IN_FIGHT } from "#shared/permissions.ts";
import { projectState } from "#shared/project.ts";
import { DM, P1, actor, character, entry, room, token } from "#shared/testutil.ts";
import type { Op } from "#shared/protocol.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";

const { createElement, isValidElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RestSection } = await import("./RestSection.tsx");

/** P1's Morgan (c1) at 15 of 24 HP. */
function table(overrides: Partial<RoomState> = {}): RoomState {
  return room({
    characters: { c1: character("c1", { name: "Morgan", ownerIds: ["p1"], actor: actor({ hp: { cur: 15, max: 24, temp: 0 } }) }) },
    tokens: { morgan: token("morgan", { kind: "pc", actor: { ref: "c1" } }) },
    ...overrides,
  });
}
const fight = (): NonNullable<RoomState["encounter"]> => ({ rev: 0, round: 1, activeEntryId: "r1", entries: [entry("r1", { tokenId: "morgan" })] });

describe("the Rest section's drawing", () => {
  const WAITS = "You can rest once the fight ends. The DM can rest your character before then.";
  const DM_LINE = "A fight is running, so players cannot rest until it ends. You can still rest any creature.";

  type Props = Parameters<typeof RestSection>[0];
  type Tree = Record<string, unknown>;
  /** The props of the first element under `node` that `test` takes. */
  const find = (node: unknown, test: (props: Tree) => boolean): Tree | null => {
    if (Array.isArray(node)) return node.reduce<Tree | null>((found, child) => found ?? find(child, test), null);
    if (!isValidElement(node)) return null;
    const props = node.props as Tree;
    // A row of actions takes its buttons as props of their own.
    return test(props) ? props : find([props.children, props.main, props.leave], test);
  };
  const chooses = (kind: "short" | "long") => (tree: unknown) => (find(tree, (p) => p.label === "Rest")!.onChange as (kind: string) => void)(kind);
  const typesHp = (how: "onPending" | "onCommit", hp: number) => (tree: unknown) => (find(tree, (p) => p.label === "HP regained from Hit Point Dice")![how] as (hp: number) => void)(hp);
  type Spot = { closest(selector: string): unknown };
  /** A place focus can stand, by the marked box around it, in the Rest section or another. */
  const spot = (box: string | null, section: object): Spot => ({ closest: (selector) => (selector === "section" ? section : box !== null && selector.split(", ").includes(box) ? { closest: () => section } : null) });
  const HERE = {};
  /** Presses Finish while focus stands on `at`, and `onFocus` hears Finish take it. */
  const finishesFrom = (at: Spot | null | "finish", onFocus: (tree: unknown, opts: unknown) => void) => (tree: unknown) => {
    const button: Record<string, unknown> = { ...spot("[data-rest-card]", HERE), focus: (opts: unknown) => onFocus(tree, opts) };
    button.ownerDocument = { activeElement: at === "finish" ? button : at };
    (find(tree, (p) => /^Finish the /.test(String(p.children)))!.onClick as (e: object) => void)({ currentTarget: button });
  };
  const finishes = finishesFrom("finish", () => assert.fail("Finish has the focus already"));

  /** Morgan's section as `who` reads it, after `presses`, one a drawing. */
  function draw(state: RoomState, who: Viewer, presses: readonly ((tree: unknown) => void)[] = [], dispatch: (op: Op, opts: Parameters<RoomActions["dispatch"]>[1]) => number | null = () => null, playing = false) {
    const view = projectState(state, who, { sceneId: "s1" });
    const store = createStore(() => ({ roomId: "room", view, confirmed: view, floorView: view, you: who, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }) as unknown as RoomView);
    const props: Props = { actor: view.characters.c1!.actor as Props["actor"], target: { characterId: "c1" }, ...(playing ? { character: view.characters.c1 as Props["character"] } : {}) };
    let pressed = 0;
    // A press inside the render, which a render to markup draws again before it writes.
    const Section = () => {
      const tree = RestSection(props);
      const press = presses[pressed++];
      press?.(tree);
      return tree;
    };
    const html = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch } as never, ui: { notify() {} } as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Section) }) })).replaceAll("&#x27;", "'");
    /** The controls that take a press or a key, by name. */
    const on = [...html.matchAll(/<(?:input|button)\b[^>]*>(?:<(?!input|button)[^>]*>)*([^<]*)/g)].filter((m) => !/\sdisabled=""|\saria-disabled="true"/.test(m[0])).map((m) => /aria-label="([^"]*)"/.exec(m[0])?.[1] ?? m[1]!);
    const radios = [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]);
    return { html, on, off: radios.map((r) => /\sdisabled=""/.test(r)), described: /role="radiogroup"[^>]*aria-describedby="([^"]*)"/.exec(html)?.[1] };
  }

  test("a player in a fight reads why over a choice that is off, and the line describes the choice and can take focus", () => {
    for (const started of [fight(), { ...fight(), activeEntryId: null }]) {
      const { html, off, described } = draw(table({ encounter: started }), P1);
      assert.deepEqual(off, [true, true]);
      assert.ok(html.indexOf(WAITS) > 0 && html.indexOf(WAITS) < html.indexOf('role="radiogroup"'), "the line stands over the choice");
      assert.ok(described);
      const line = new RegExp(`<div id="${described}"[^>]*>`).exec(html)![0];
      assert.match(line, /tabindex="-1"/i);
      assert.match(line, /data-focus-home=""/);
      assert.doesNotMatch(html, /Finish the/);
      assert.ok(!html.includes(DM_LINE));
    }
    assert.equal(REST_IN_FIGHT.replace(/^y/, "Y") + ".", WAITS, "the server's own words");
  });

  test("a player with no fight, and one behind a blackout with a fight running, chooses as ever", () => {
    const dark = table({ encounter: fight() });
    dark.meta.view.blackout = true;
    for (const state of [table(), dark]) {
      const { html, off, described } = draw(state, P1, [chooses("short")]);
      assert.deepEqual(off, [false, false]);
      assert.equal(described, undefined);
      assert.ok(!html.includes(WAITS) && !html.includes(DM_LINE));
      assert.match(html, /Finish the Short Rest/);
    }
  });

  test("the DM in a fight still chooses, and reads what players cannot do once a rest is chosen", () => {
    const state = table({ encounter: fight() });
    const before = draw(state, DM);
    assert.deepEqual(before.off, [false, false]);
    assert.ok(!before.html.includes(DM_LINE));
    const chosen = draw(state, DM, [chooses("long")]);
    assert.ok(chosen.html.includes(DM_LINE));
    assert.match(chosen.html, /Finish the Long Rest/);
    assert.ok(!draw(table(), DM, [chooses("long")]).html.includes(DM_LINE), "no line without a fight");
  });

  test("at 0 HP the choice is off for the DM too, with its own line", () => {
    const state = table();
    state.characters.c1!.actor = { ...state.characters.c1!.actor, hp: { cur: 0, max: 24, temp: 0 }, life: "stable" };
    const { html, off } = draw(state, DM, [chooses("short")]);
    assert.deepEqual(off, [true, true]);
    assert.match(html, /A rest needs at least 1 Hit Point\./);
    assert.doesNotMatch(html, /Finish the/);
  });

  const HP = "HP regained from Hit Point Dice";
  const FINISH = "Finish the Short Rest";
  /** Morgan as a Wizard 3 with a die spent, whose card has its dice. */
  const wizard = (): RoomState => {
    const state = table();
    Object.assign(state.characters.c1!, { level: 3, classes: [{ id: "wizard", level: 3 }], spent: { dice: { d6: 1 } } });
    return state;
  };
  const DICE = ["Constitution modifier", "Roll a d6 Hit Point Die plus 0, 2 of 3 left", "Type a roll for a d6 Hit Point Die", "Restore a d6 Hit Point Die"];

  test("while Finish waits, everything else in the card is off, and the typed HP that was sent still reads", () => {
    const ops: Op[] = [];
    const typed = [chooses("short"), typesHp("onCommit", 3)];
    const send = (op: Op) => ops.push(op);
    assert.deepEqual(draw(table(), P1, typed, send).on, ["Short Rest", "Long Rest", HP, "Cancel", FINISH]);
    const waits = draw(table(), P1, [...typed, finishes], send);
    assert.deepEqual(ops, [{ t: "actor.rest", target: { characterId: "c1" }, kind: "short", heal: 3 }]);
    assert.deepEqual(waits.on, [FINISH], "the button that waits keeps its focus, and nothing else takes one");
    assert.match(waits.html, /<button[^>]*aria-busy="true"[^>]*>(?:<[^>]*>)*Finish the Short Rest/);
    const field = new RegExp(`<input[^>]*aria-label="${HP}"[^>]*>`).exec(waits.html)![0];
    assert.match(field, /\svalue="3"/);
    assert.match(field, /\sdisabled=""/, "off for keys and screen readers, not only in its look");
  });

  test("so are the dice: Constitution, Roll, Type a roll and Restore", () => {
    const before = draw(wizard(), P1, [chooses("short")], () => 1, true);
    assert.deepEqual(before.on.slice(2), [...DICE, "Cancel", FINISH]);
    const waits = draw(wizard(), P1, [chooses("short"), finishes], () => 1, true);
    assert.deepEqual(waits.on, [FINISH]);
    for (const name of DICE) assert.ok(waits.html.includes(`aria-label="${name}"`), `${name} is still drawn`);
  });

  test("they come back with a press that sent nothing, and with a refusal, whose words stand under the buttons", () => {
    const typed = [chooses("short"), typesHp("onCommit", 3), finishes];
    const all = ["Short Rest", "Long Rest", HP, "Cancel", FINISH];
    assert.deepEqual(draw(table(), P1, typed, () => null).on, all);
    const refused = draw(table(), P1, typed, (_op, opts) => {
      opts!.onAnswer!("refused", { code: "quota", message: "the room is full", text: "Not saved. The room is full." });
      return 1;
    });
    assert.deepEqual(refused.on, all);
    assert.match(refused.html, /\svalue="3"/, "the typed HP is kept for another try");
    assert.match(refused.html.slice(refused.html.indexOf(`>${FINISH}<`)), /<div role="status">.*The room is full\./);
  });

  test("Finish sends the HP in the field, also one typed and not yet committed", () => {
    const sent = (...presses: ((tree: unknown) => void)[]) => {
      const ops: Op[] = [];
      draw(table(), P1, [chooses("short"), ...presses], (op) => ops.push(op));
      assert.equal(ops.length, 1);
      return (ops[0] as { heal?: number }).heal;
    };
    assert.equal(sent(finishes), undefined);
    assert.equal(sent(typesHp("onCommit", 3), finishes), 3);
    // In one press, as where a tap on Finish leaves focus in the field.
    const together = (hp: number) => (tree: unknown) => (typesHp("onPending", hp)(tree), finishes(tree));
    assert.equal(sent(typesHp("onCommit", 3), together(7)), 7);
  });

  test("Finish takes focus from what its wait turns off, before it is sent, and sends the HP that focus leaving the field commits", () => {
    for (const box of ["[data-rest-card]", '[role="radiogroup"]']) {
      const order: unknown[] = [];
      const { html } = draw(
        table(),
        P1,
        [
          chooses("short"),
          (tree) => {
            typesHp("onPending", 7)(tree);
            finishesFrom(spot(box, HERE), (drawnTree, opts) => {
              order.push(opts);
              // The field's own blur: it commits, and holds nothing more to commit.
              typesHp("onCommit", 7)(drawnTree);
              (find(drawnTree, (p) => p.label === HP)!.onPending as (hp: undefined) => void)(undefined);
            })(tree);
          },
        ],
        (op) => order.push((op as { heal?: number }).heal),
      );
      assert.deepEqual(order, [{ preventScroll: true }, 7], box);
      assert.match(html, /\svalue="7"/, "the field shows what was sent");
      // The marks it goes by, around the field and the buttons, and on the choice.
      const card = html.slice(html.indexOf('data-rest-card=""'));
      assert.ok(card.includes(HP) && card.includes(FINISH) && !card.includes('role="radiogroup"'));
      assert.ok(html.includes('role="radiogroup"'));
    }
  });

  test("focus anywhere else stays where it is: another section's rest, this section's foot, or nowhere", () => {
    for (const at of [spot("[data-rest-card]", {}), spot('[role="radiogroup"]', {}), spot(null, HERE), null]) {
      const ops: Op[] = [];
      draw(table(), P1, [chooses("short"), finishesFrom(at, () => assert.fail("Finish took it"))], (op) => ops.push(op));
      assert.equal(ops.length, 1);
    }
  });
});
