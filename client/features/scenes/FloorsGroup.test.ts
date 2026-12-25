import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { shallow } from "zustand/shallow";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import { drawing, member, scene } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { tower, TOWER, UPPER } from "../floors/testing.ts";
import { fileHexReason, FLOOR_MAP_HELP, playersAt } from "./floorWords.ts";
import { SCENES_FULL } from "./floorSource.ts";

/*
 * The Floors group's rows read only what their marks read (floorWords.ts
 * playersAt), so the group, which stays mounted while folded, draws no row
 * again for an op on anything else.
 */

const { floorRowParts, FloorsGroup } = await import("./FloorsGroup.tsx");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { setModuleShown } = await import("../modules/store.ts");

/** What the DM on `shown` has around the group. */
function inRoom(state: RoomState, shown: string, child: ReactElement): string {
  const store = createStore(() => ({
    view: { ...state, members: { ...state.members, dm1: member("dm1", "dm") } },
    you: { memberId: "dm1", role: "dm" },
    roomId: "r1",
    sceneId: shown,
    projectedSceneId: TOWER,
    connection: "open",
    pending: [],
    local: { selectedIds: [], multi: false },
  }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x", switchScene: () => {}, showFloor: () => {} } as never,
        ui: { setTool: () => {}, notify: () => {} } as never,
        assets: { url: () => "" } as never,
        children: child,
      }),
    }),
  );
}

const group = (state: RoomState, shown: string) => ({ scene: state.scenes[shown]!, fold: { open: true, onToggle: () => {} } });

/** The group, open, as the DM sees it on `shown`. */
const draw = (state: RoomState, shown: string) => inRoom(state, shown, createElement(FloorsGroup, group(state, shown)));

/** The opening tag of the button with this search anchor. */
function button(html: string, anchor: string): string {
  const tag = html.match(new RegExp(`<button[^>]*data-search="${anchor.replaceAll(".", "\\.")}"[^>]*>`))?.[0];
  assert.ok(tag, anchor);
  return tag;
}

/** The radio of a Map option, as drawn. */
function radio(html: string, label: string): string {
  const at = html.indexOf(`>${label}<`);
  assert.ok(at > 0, label);
  const start = html.lastIndexOf("<label", at);
  return html.slice(start, at);
}

describe("the Floors group's rows", () => {
  test("an op on what no mark reads leaves the rows' parts as they were, and a creature taken to another floor changes them", () => {
    const before = tower();
    const drawn = { ...before, drawings: { d1: drawing("d1", { sceneId: TOWER }) } };
    assert.ok(shallow(floorRowParts(before), floorRowParts(drawn)));
    const moved = { ...before, tokens: { ...before.tokens, thorn: { ...before.tokens.thorn!, sceneId: UPPER } } };
    assert.ok(!shallow(floorRowParts(before), floorRowParts(moved)));
  });

  test("each floor's mark reads the same from the parts as from the whole view", () => {
    const state = { ...tower(), openFloors: { [UPPER]: { sceneId: UPPER, rev: 0 } } };
    const parts = floorRowParts(state)!;
    for (const id of Object.keys(state.scenes)) assert.equal(playersAt(parts, { id }), playersAt(state, { id }), id);
    assert.equal(floorRowParts(null), null);
  });
});

/*
 * Map (docs/design/design-v1-floors.md phase 3, 3.5): Blank, VTT file and
 * Dungeon over the adds, the two that bring square walls off on hexes with
 * their reasons, and a room at its scene limit taking no floor whatever the
 * pick.
 */
describe("the Floors group's Map", () => {
  const escaped = (text: string) => text.replaceAll("'", "&#x27;");

  test("on squares it offers all three, Blank chosen, with Blank's help under it, and the adds stay on", () => {
    const html = draw(tower(), TOWER);
    assert.match(html, /data-search="scenes\.floors\.map"/);
    assert.match(radio(html, "Blank"), /checked=""/);
    for (const label of ["VTT file", "Dungeon"]) assert.doesNotMatch(radio(html, label), /disabled=""/, label);
    assert.ok(html.includes(FLOOR_MAP_HELP.blank));
    assert.ok(!html.includes(escaped(fileHexReason("Tower"))));
    for (const add of ["scenes.floors.add-above", "scenes.floors.add-below"]) assert.doesNotMatch(button(html, add), /disabled/, add);
    assert.match(html, /data-floor-file=""/);
  });

  test("on hexes VTT file is off with its reason on the dim line, and Dungeon and Blank still add (dungeon phase 3)", () => {
    const state = tower();
    for (const id of Object.keys(state.scenes)) if (state.scenes[id]!.name === "Tower") state.scenes[id] = { ...state.scenes[id]!, gridShape: "hexRows" };
    const html = draw(state, TOWER);
    assert.match(radio(html, "VTT file"), /disabled=""/);
    for (const label of ["Dungeon", "Blank"]) assert.doesNotMatch(radio(html, label), /disabled=""/, label);
    assert.ok(html.includes(escaped(fileHexReason("Tower"))));
    assert.ok(!html.includes("squares for now"));
  });

  test("a room of 50 scenes turns both adds off with its reason", () => {
    const state = tower();
    for (let i = Object.keys(state.scenes).length; i < LIMITS.scenesPerRoom; i++) state.scenes[`x${i}`] = scene(`x${i}`, { order: i });
    const html = draw(state, TOWER);
    for (const add of ["scenes.floors.add-above", "scenes.floors.add-below"]) assert.match(button(html, add), /aria-disabled="true"/, add);
    assert.ok(html.includes(SCENES_FULL));
    delete state.scenes.x49;
    assert.ok(!draw(state, TOWER).includes(SCENES_FULL));
  });
});

describe("the Floors group's Generate a dungeon", () => {
  type Props = Record<string, unknown>;
  type Find = (test: (props: Props) => boolean) => Props | undefined;
  const items = new Map<string, string>();
  afterEach(() => {
    setModuleShown("dungeon", "dm", true);
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  function* elements(node: ReactNode): Generator<ReactElement<Props>> {
    if (Array.isArray(node)) for (const child of node) yield* elements(child);
    if (!isValidElement<Props>(node)) return;
    yield node;
    // A setting row hands its control the ids of its words.
    const { children } = node.props;
    yield* elements(typeof children === "function" ? (children as (ids: object) => ReactNode)({}) : (children as ReactNode));
  }

  /** What the group holds after some presses. A state set while it draws draws it again, so each press meets the group the last one left. */
  function after(...steps: readonly ((find: Find) => void)[]): Find {
    const state = tower();
    const left = [...steps];
    let find: Find = () => undefined;
    inRoom(
      state,
      TOWER,
      createElement(function Pressed() {
        const tree = FloorsGroup(group(state, TOWER)) as ReactNode;
        find = (test) => [...elements(tree)].find((el) => test(el.props))?.props;
        left.shift()?.(find);
        return null;
      }),
    );
    assert.equal(left.length, 0, "a press changed nothing, so the ones after it never ran");
    return find;
  }

  const map = (to: string) => (find: Find) => (find((p) => Array.isArray(p.choices))!.onChange as (map: string) => void)(to);
  const add = (find: Find) => (find((p) => p.search === "scenes.floors.add-above")!.onClick as () => void)();
  const dialog = (p: Props) => typeof p.onMade === "function";

  test("goes as the Dungeon generator hides from another window, and its Show does not bring it back", () => {
    Object.assign(globalThis, { localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } });
    assert.ok(after(map("dungeon"), add)(dialog), "it opens");
    const hide = (find: Find) => (setModuleShown("dungeon", "dm", false), map("file")(find));
    const show = (find: Find) => (setModuleShown("dungeon", "dm", true), map("blank")(find));
    assert.equal(after(map("dungeon"), add, hide)(dialog), undefined);
    setModuleShown("dungeon", "dm", true);
    assert.equal(after(map("dungeon"), add, hide, show)(dialog), undefined);
  });
});

test("the way back from a floor's page wears its arrow, beside the floor's name", async () => {
  const { FloorPage } = await import("./FloorPage.tsx");
  const state = tower();
  const page = inRoom(state, UPPER, createElement(FloorPage, { floor: state.scenes[UPPER]!, selectName: false, onBack() {} }));
  const back = page.slice(page.indexOf('data-kind="leaveIcon"'));
  const end = back.indexOf("</button>");
  assert.match(back.slice(0, end), /aria-label="Back to Floors"/);
  // The arrow's words show over it on hover, then comes the name.
  assert.match(back.slice(end).replace(/<[^>]*>/g, " "), new RegExp(`^\\s*Back to Floors\\s+${state.scenes[UPPER]!.floor!.name}\\s`));
});
