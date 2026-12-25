import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, RoomClock, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, character } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { markup, tower, words } from "../party/table.testutil.ts";

const { createElement, isValidElement, useState } = await import("react");
const { partyBarCharacters } = await import("../party/party.ts");
const { PartyLongRest } = await import("./CharactersPanel.tsx");

const OPEN = "Long Rest for the party";
const FINISH = "Finish the Long Rest";
const STAY = "Characters outside the party don't rest.";
const EMPTY = "No one is in the party yet. Characters players play, and ones you put in the party, rest here.";
const DOWN = "Everyone in the party is at 0 HP. A rest needs at least 1 Hit Point.";

const at = (cur: number) => actor({ hp: { cur, max: 10, temp: 0 }, life: cur > 0 ? "alive" : "dying" });
const clock: RoomClock = { id: "k1", rev: 0, t: 86_400, shown: true, calendar: { kind: "days" } };

/** Ana's Bree, Thorn and Moss whom the DM put in the party, Moss at 0 HP, and Vexmora whom the DM kept out of it. */
function table(over: (characters: Record<string, Character>) => void = () => {}, withClock = false): RoomState {
  return tower((s) => {
    const characters: Record<string, Character> = {
      vexmora: character("vexmora", { name: "Vexmora", ownerIds: [], actor: at(6), longRest: { at: 80_000, clock: "k1" } }),
      thorn: character("thorn", { name: "Thorn", ownerIds: [], party: true, actor: at(4) }),
      moss: character("moss", { name: "Moss", ownerIds: ["dm1"], party: true, actor: at(0) }),
      bree: character("bree", { name: "Bree", ownerIds: ["ana"], actor: at(7), longRest: { at: 80_000, clock: "k1" } }),
    };
    over(characters);
    s.characters = characters;
    if (withClock) s.clock = clock;
  });
}

type Props = { children?: unknown; main?: unknown; leave?: unknown; onClick?(e?: { timeStamp: number }): void };

/** The button under `node` that reads `name`. */
function button(node: unknown, name: string): Props | null {
  if (Array.isArray(node)) return node.reduce<Props | null>((found, child) => found ?? button(child, name), null);
  if (!isValidElement(node)) return null;
  const props = node.props as Props;
  return props.children === name && props.onClick ? props : button([props.children, props.main, props.leave], name);
}

/** Its words after each of `presses` in turn, and the ops they send. */
function draw(view: RoomState, ...presses: ((tree: unknown) => void)[]): { text: string; sent: ClientOp[] } {
  const sent: ClientOp[] = [];
  let pressed = 0;
  // A press inside the render, which a render to markup draws again before it writes. Each press has a drawing of its own, also after one that changed the room alone.
  const Pressed = () => {
    const [, redraw] = useState(0);
    const tree = PartyLongRest();
    const press = presses[pressed++];
    press?.(tree);
    if (press) redraw(pressed);
    return tree;
  };
  const text = words(markup(view, { dispatch: (op) => sent.push(op) }, createElement(Pressed)));
  return { text, sent };
}

const opens = (tree: unknown) => button(tree, OPEN)!.onClick!();
const finishes = (tree: unknown) => button(tree, FINISH)!.onClick!({ timeStamp: PRESS_AGAIN_MS });
const rested = (sent: readonly ClientOp[]) => sent.flatMap((op) => (op.t === "actor.rest" && "characterId" in op.target ? [op.target.characterId] : []));

describe("the DM's Long Rest for the party", () => {
  test("rests the characters the party bar lists, and says that one at 0 HP stays as it is and one outside the party does not rest", () => {
    const view = table();
    const { text } = draw(view, opens);
    const { sent } = draw(view, opens, finishes);
    assert.deepEqual(rested(sent), ["bree", "thorn"], "a player's and one the DM put in the party");
    assert.equal(sent.length, 2);
    assert.deepEqual(partyBarCharacters(view).map((c) => c.id), ["bree", "moss", "thorn"]);
    assert.ok(text.includes(`2 characters get all HP back and lose Temporary HP and one Exhaustion level. 1 character at 0 HP stays as they are. ${STAY}`), text);
  });

  test("names no one outside the party when the last Long Rests are listed", () => {
    const { text } = draw(table(undefined, true), opens);
    assert.match(text, /Bree finished a Long Rest at /);
    assert.doesNotMatch(text, /Vexmora/);
  });

  test("says nothing of others where every character is in the party, and counts one character as one", () => {
    const view = table((c) => {
      for (const id of ["vexmora", "thorn", "moss"]) delete c[id];
    });
    const { text } = draw(view, opens);
    assert.deepEqual(rested(draw(view, opens, finishes).sent), ["bree"]);
    assert.match(text, /^1 character gets all HP back and loses Temporary HP and one Exhaustion level\./);
    assert.ok(!text.includes(STAY));
  });

  test("is off, and says why, while no one is in the party or everyone in it is at 0 HP", () => {
    const cases: [string, RoomState][] = [
      [EMPTY, table((c) => { for (const id of ["thorn", "moss", "bree"]) delete c[id]; })],
      [DOWN, table((c) => { for (const id of ["thorn", "bree"]) c[id] = { ...c[id]!, actor: at(0) }; })],
    ];
    for (const [why, view] of cases) {
      const html = markup(view, {}, createElement(PartyLongRest));
      const button = /<button[^>]*>/.exec(html)![0];
      assert.match(button, /\sdisabled=""/, why);
      const reason = /aria-describedby="([^"]*)"/.exec(button)![1];
      assert.ok(html.includes(`id="${reason}"`));
      assert.equal(words(html), OPEN + why);
    }
    const on = markup(table(), {}, createElement(PartyLongRest));
    assert.doesNotMatch(on, /disabled|aria-describedby/);
    assert.equal(words(on), OPEN);
  });

  test("an open card goes once no one is left to rest, so Finish never moves the clock alone", () => {
    const view = table(undefined, true);
    const { text } = draw(view, (tree) => {
      opens(tree);
      // Another DM's change comes with the card open.
      for (const id of ["thorn", "moss", "bree"]) delete view.characters[id];
    });
    assert.equal(text, OPEN + EMPTY);
  });

  test("a card that closed by itself stays closed once someone can rest again, and opens with the clock's box ticked", () => {
    const CLOCK = "Move the clock on 8 hours";
    type Box = { label?: unknown; checked?: boolean; onChange?(on: boolean): void; children?: unknown };
    const clockBox = (node: unknown): Box | null => {
      if (Array.isArray(node)) return node.reduce<Box | null>((found, child) => found ?? clockBox(child), null);
      if (!isValidElement(node)) return null;
      const props = node.props as Box;
      return props.label === CLOCK ? props : clockBox(props.children);
    };
    const goneAndBack = (view: RoomState): ((tree: unknown) => void)[] => {
      const all = { ...view.characters };
      return [
        opens,
        (tree) => clockBox(tree)!.onChange!(false),
        (tree) => {
          assert.equal(clockBox(tree)!.checked, false);
          for (const id of ["thorn", "moss", "bree"]) delete view.characters[id];
        },
        // The drawing that finds no one left, and the closed one after it.
        () => {},
        () => Object.assign(view.characters, all),
      ];
    };
    const closed = table(undefined, true);
    assert.equal(draw(closed, ...goneAndBack(closed)).text, OPEN);
    const again = table(undefined, true);
    const { sent } = draw(again, ...goneAndBack(again), opens, finishes);
    assert.deepEqual(sent.map((op) => op.t), ["clock.advance", "actor.rest", "actor.rest"]);
  });
});
