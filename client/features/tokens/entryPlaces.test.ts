import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientFiles, stripComments } from "../../../scripts/style-drift.ts";

/*
 * Every place that changes a creature's HP by hand draws one and the same
 * entry (HpSection.tsx HpEntry), so Damage, Heal, Temp HP and Set, the field
 * and Apply stand in the same order wherever someone looks for them. A new
 * place draws that entry and goes on this list. Anything else that picks
 * which way a number goes would be a second way to do the same thing.
 */

const files = clientFiles().filter((f) => !f.path.includes(".test.") && !f.path.startsWith("client/dev/")).map((f) => ({ path: f.path, text: stripComments(f.text) }));

/** The files that draw a component, by its tag. */
const draws = (component: string) => files.filter((f) => new RegExp(`<${component}[\\s/>]`).test(f.text)).map((f) => f.path).sort();

describe("where HP is changed by hand", () => {
  test("the token card, the Token panel, a character's page, several creatures at once and Initiative draw the one entry", () => {
    // The section and the band over it, and the entry for several.
    assert.deepEqual(draws("HpEntry"), ["client/canvas/TokenActionBar.tsx", "client/features/tokens/GroupHpEntry.tsx", "client/features/tokens/HpSection.tsx"]);
    // The card of several creatures, and Initiative's fold.
    assert.deepEqual(draws("GroupHpEntry"), ["client/canvas/TokenActionBar.tsx", "client/panels/TrackerPanel.tsx"]);
    // The Token panel and a character's page.
    assert.deepEqual(draws("HpSection"), ["client/features/tokens/CharacterCard.tsx", "client/panels/TokenPanel.tsx"]);
    assert.deepEqual(draws("QuickBand"), ["client/features/tokens/CharacterCard.tsx", "client/panels/TokenPanel.tsx"]);
  });

  test("the ways a number can go are named once, and the entry alone picks among them", () => {
    const naming = files.filter((f) => /\b(?:label|name|title): "(?:Damage|Heal|Temp HP|Set HP)"|>\s*(?:Heal|Temp HP|Set HP)\s*</.test(f.text)).map((f) => f.path);
    assert.deepEqual(naming, ["client/features/tokens/hpInput.ts"]);
    const reading = files.filter((f) => /\b(?:HP_WAYS|waysOf)\b/.test(f.text)).map((f) => f.path);
    // The strip asks only whether they fit on one line.
    assert.deepEqual(reading, ["client/canvas/barButtons.ts", "client/features/tokens/HpSection.tsx", "client/features/tokens/hpInput.ts"]);
    const entry = files.find((f) => f.path === "client/features/tokens/HpSection.tsx")!.text;
    assert.equal([...entry.matchAll(/<Choose\w+<HpMode>/g)].length, 2, "the frame, and the strip's one box for it");
    assert.equal(files.filter((f) => /<Choose\w+<HpMode>/.test(f.text)).length, 1);
  });
});
