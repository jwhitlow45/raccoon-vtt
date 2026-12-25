import "../../components/testing/register.ts";
import { withoutFrames } from "../../components/testing/proficiencyMarkup.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand";
import type { PcStats } from "#shared/model.ts";
import { character, P1, room } from "#shared/testutil.ts";
import type { BlockRoller } from "../dice/blockRolls.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { PcStatsView } = await import("./PcStatsView.tsx");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { panelFoldsSlot } = await import("../tokens/panelFolds.ts");

/** The block as a device draws it that keeps `open` open and the other parts shut. */
function block(character: { stats: PcStats; level?: number }, open: readonly PartKey[] = ["sheet.abilities"]): string {
  const scope = new RoomScope();
  const folds = scope.get(panelFoldsSlot);
  for (const key of ["sheet.abilities", "sheet.weapons", "sheet.spells", "sheet.other"] as const) folds.tap(key, open.includes(key), false);
  return renderToStaticMarkup(createElement(RoomScopeProvider, { scope, children: createElement(PcStatsView, { character }) }));
}
type PartKey = "sheet.abilities" | "sheet.weapons" | "sheet.spells" | "sheet.other";

const THORN: PcStats = {
  abilities: { str: 10, dex: 18, con: 12, int: 10, wis: 12, cha: 10 },
  saves: ["dex", "int"],
  skills: {},
  adjust: {},
  defenses: {},
  rolls: [],
};

describe("a PC block's abilities three across (docs/design/design-v1-dice-ui.md 6.1)", () => {
  const markup = withoutFrames(block({ stats: THORN, level: 5 }));
  const boxes = [...markup.matchAll(/<div[^>]*><dt[^>]*>(.*?)<\/div>/g)].map((m) => m[1]!);

  test("six boxes in one three-column grid, and no table", () => {
    assert.match(markup, /<dl data-ability-grid=""[^>]*grid-template-columns:repeat\(3, minmax\(0, 1fr\)\)/);
    assert.equal(boxes.length, 6);
    assert.doesNotMatch(markup, /<table/);
    assert.match(boxes[1]!, /title="Dexterity"[^>]*>DEX<\/abbr>/);
    assert.match(boxes[1]!, /<strong[^>]*>18<\/strong> <span[^>]*>\+4<\/span>/, "the score and its modifier");
  });

  test("a proficient save's box is outlined whole, its number plain, and the grid marks nothing else (D-261030-588)", () => {
    assert.doesNotMatch(markup, /data-proficiency/);
    const save = (box: string) => /<dd style="([^"]*)"><span[^>]*>Save <\/span>([^<]+)(?:<span[^>]*>, proficient<\/span>)?<\/dd>/.exec(box);
    const dex = save(boxes[1]!);
    const str = save(boxes[0]!);
    assert.ok(dex && str);
    assert.equal(dex[2], "+7", "Dex +4 and proficiency +3");
    assert.match(boxes[1]!, /\+7<span[^>]*>, proficient<\/span><\/dd>/, "a screen reader hears the proficient save");
    assert.doesNotMatch(boxes[0]!, /proficient/, "and no other");
    assert.equal(dex[1], str[1], "the proficient save is drawn as the plain Str save is");
    assert.doesNotMatch(dex[1]!, /font-weight/);
    assert.equal(str[2], "+0");
    const outlined = [...markup.matchAll(/<div data-save-proficient=""[^>]*><dt[^>]*><abbr[^>]*>(\w+)<\/abbr>/g)].map((m) => m[1]);
    assert.deepEqual(outlined, ["DEX", "INT"], "Thorn's two proficient saves");
  });
});

describe("the way from a sheet's weapons and spells to their rolls", () => {
  const rolls: PcStats["rolls"] = [
    { id: "r1", name: "Rapier", kind: "weapon", ability: "dex", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", mod: true, type: "piercing" }] },
    { id: "s1", name: "Fire Bolt", kind: "spell", ability: "spell", level: 0, attack: { prof: true, bonus: 0 }, dice: [{ formula: "2d10", type: "fire" }] },
  ];
  const ROLLER: BlockRoller = { creature: { characterId: "thorn" }, tokenId: "tt", name: "Thorn", played: false };

  function sheet(stats: PcStats, roll: BlockRoller | null): string {
    const view = room({ characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"], level: 5, stats }) } });
    const store = createStore(() => ({ view, confirmed: view, roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: [], multi: false } }));
    const scope = new RoomScope();
    for (const key of ["sheet.abilities", "sheet.weapons", "sheet.spells", "sheet.other"] as const) scope.get(panelFoldsSlot).tap(key, key !== "sheet.abilities", false);
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(PcStatsView, { character: { stats, level: 5 }, roll }) }) }));
  }
  const goes = (html: string) => [...html.matchAll(/<button[^>]*data-kind="go"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, ""));

  test("Roll attacks and Roll spells stand over their lines, which stay text", () => {
    const html = sheet({ ...THORN, rolls }, ROLLER);
    assert.deepEqual(goes(html), ["Roll attacks", "Roll spells"]);
    assert.ok(html.indexOf("Roll attacks") < html.indexOf("Rapier"), "over the weapon it rolls");
    const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, ""));
    assert.deepEqual(buttons.filter((words) => /Rapier|Fire Bolt/.test(words)), []);
  });

  test("neither shows where the reader may not roll for it, nor over an empty list", () => {
    assert.deepEqual(goes(sheet({ ...THORN, rolls }, null)), []);
    assert.deepEqual(goes(sheet({ ...THORN, rolls: [rolls[0]!] }, ROLLER)), ["Roll attacks"]);
  });
});
