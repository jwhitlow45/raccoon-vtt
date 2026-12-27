import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ImageRef } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { DM, room } from "#shared/testutil.ts";
import type { RoomView } from "../../state/types.ts";

/*
 * A monster's page opens on its placing card and its stat block. Its image,
 * set once in prep, waits behind one line that says what the monster's
 * tokens start with.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createFolds } = await import("../../lib/folds.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { MONSTER_PAGE_FOLDS, MonsterImageSection, monsterPageFoldsSlot, tokenImageWords } = await import("./MonsterImage.tsx");
const { averageHpLabel, typedHpHelp } = await import("../tokens/MonstersPanel.tsx");

const ICON: ImageRef = { icon: "goblin", color: "#8a8478" };
const PICTURE: ImageRef = { assetId: "a1", crop: { cx: 0.5, cy: 0.5, zoom: 1 } };
const MODEL = { assetId: "m1", side: 1, anchorY: 0.9, boxes: [] };

describe("a monster's image line", () => {
  test("says what the monster's tokens start with", () => {
    assert.equal(tokenImageWords(undefined, undefined), "None yet");
    assert.equal(tokenImageWords(undefined, ICON), "Default icon");
    assert.equal(tokenImageWords(ICON, ICON), "Icon");
    assert.equal(tokenImageWords(PICTURE, ICON), "Image");
    assert.equal(tokenImageWords({ ...PICTURE, model: MODEL } as ImageRef, ICON), "Image, 3D model");
  });

  test("starts shut at every width, and stays as this device left it", () => {
    const items = new Map<string, string>();
    const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
    const still = { clock: false, scenes: true };
    for (const width of [320, 390, 1440]) assert.deepEqual(createFolds(MONSTER_PAGE_FOLDS, storage).get(width, still), { image: false });
    createFolds(MONSTER_PAGE_FOLDS, storage).tap("image", true);
    assert.deepEqual(createFolds(MONSTER_PAGE_FOLDS, storage).get(390, still), { image: true });
  });

  /** The Goblin's image on its page, its line shut or open. */
  function draw(open: boolean): string {
    const view = projectState(room(), DM, { sceneId: "s1" });
    const store = createStore(() => ({ roomId: "room", view, confirmed: view, floorView: view, you: DM, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }) as unknown as RoomView);
    const scope = new RoomScope();
    // With no storage here every section starts open, so a setting is never lost behind a line.
    scope.get(monsterPageFoldsSlot).tap("image", open);
    const section = createElement(MonsterImageSection, { target: { srdId: "goblin-warrior" }, name: "Goblin Warrior", image: undefined, fallback: ICON, onChange() {} });
    return renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: { notify() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: section }),
      }),
    );
  }

  test("tells a screen reader that it opens, and holds the picture's buttons once it is open", () => {
    const shut = draw(false);
    assert.match(shut, /<button[^>]*aria-expanded="false"/);
    assert.match(shut, /Token image/);
    assert.match(shut, /Default icon/);
    assert.doesNotMatch(shut, /Change image/);
    const open = draw(true);
    assert.match(open, /<button[^>]*aria-expanded="true"/);
    assert.match(open, /Change image/);
  });
});

test("the box for average HP names the average alone, and the dice stand at the number typed instead", () => {
  assert.equal(averageHpLabel({ average: 150, formula: "20d10 + 40" }), "Average HP (150)");
  assert.equal(typedHpHelp({ average: 150, formula: "20d10 + 40" }), "Roll 20d10 + 40 at the table and type the total.");
  assert.equal(typedHpHelp({ average: 1, formula: "1d4 - 1" }), "Roll 1d4 − 1 at the table and type the total.");
  assert.equal(typedHpHelp({ average: 7, formula: "" }), "Type the HP to start with.");
});
