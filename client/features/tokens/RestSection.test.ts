import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Viewer } from "#shared/model.ts";
import { REST_IN_FIGHT } from "#shared/permissions.ts";
import { projectState } from "#shared/project.ts";
import { DM, P1, actor, character, entry, room, token } from "#shared/testutil.ts";
import type { RoomView } from "../../state/types.ts";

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
  /** Morgan's section as `who` reads it, with a rest chosen first where `choose` names one. */
  function draw(state: RoomState, who: Viewer, choose?: "short" | "long") {
    const view = projectState(state, who, { sceneId: "s1" });
    const store = createStore(() => ({ roomId: "room", view, confirmed: view, floorView: view, you: who, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }) as unknown as RoomView);
    const props: Props = { actor: view.characters.c1!.actor as Props["actor"], target: { characterId: "c1" } };
    let pressed = choose === undefined;
    // A press inside the first render, which a render to markup draws again before it writes.
    const Section = () => {
      const tree = RestSection(props);
      if (!pressed) {
        pressed = true;
        const group = (isValidElement(tree) ? [(tree.props as { children: unknown }).children].flat() : []).find((c) => isValidElement(c) && (c.props as { label?: string }).label === "Rest");
        (group as unknown as { props: { onChange(kind: string): void } }).props.onChange(choose!);
      }
      return tree;
    };
    const html = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Section) }) })).replaceAll("&#x27;", "'");
    const radios = [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]);
    return { html, off: radios.map((r) => /\sdisabled=""/.test(r)), described: /role="radiogroup"[^>]*aria-describedby="([^"]*)"/.exec(html)?.[1] };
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
      const { html, off, described } = draw(state, P1, "short");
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
    const chosen = draw(state, DM, "long");
    assert.ok(chosen.html.includes(DM_LINE));
    assert.match(chosen.html, /Finish the Long Rest/);
    assert.ok(!draw(table(), DM, "long").html.includes(DM_LINE), "no line without a fight");
  });

  test("at 0 HP the choice is off for the DM too, with its own line", () => {
    const state = table();
    state.characters.c1!.actor = { ...state.characters.c1!.actor, hp: { cur: 0, max: 24, temp: 0 }, life: "stable" };
    const { html, off } = draw(state, DM, "short");
    assert.deepEqual(off, [true, true]);
    assert.match(html, /A rest needs at least 1 Hit Point\./);
    assert.doesNotMatch(html, /Finish the/);
  });
});
