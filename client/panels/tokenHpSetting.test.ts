import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Token } from "#shared/model.ts";
import { elements, stands, tower } from "../features/party/table.testutil.ts";

/*
 * "Players see HP as" for the DM, on one token and on several: a choice
 * where the setting counts, and words in its place where the HP follows the
 * party's setting.
 */

const { default: TokenPanel } = await import("./TokenPanel.tsx");
const { GroupMoreSheet } = await import("../features/tokens/GroupMoreSheet.tsx");

const LABEL = "Players see HP as";
type State = ReturnType<typeof tower>;
type Drawn = ReturnType<typeof elements>;
const choice = (drawn: Drawn) => drawn.find((e) => e.props.label === LABEL && "options" in e.props)?.props.value;
const follows = (drawn: Drawn) => drawn.some((e) => e.props.children === "Follows Players see the party's HP");

function table(character: object, ...tokens: Partial<Token>[]): State {
  return tower((s) => {
    Object.assign(s.characters.thorn!, character);
    tokens.forEach((over, i) => (s.tokens[`t${i}`] = stands(`t${i}`, "g", { hpVisibility: "label", ...over })));
  });
}
const panel = (view: State) => elements(view, {}, () => TokenPanel({ selectedTokenId: "t0", close: () => {} } as never), ["TokenDetails", "DmSettings"]);
const several = (view: State) => elements(view, {}, () => GroupMoreSheet({ tokens: Object.values(view.tokens), onClose: () => {}, opener: { current: null } }));

test("a token of one of the party's characters says its HP follows the party's setting", () => {
  for (const character of [{ party: true }, { ownerIds: ["ana"] }, { ownerIds: ["dm1"] }]) {
    const drawn = panel(table(character, {}));
    assert.deepEqual([choice(drawn), follows(drawn)], [undefined, true], JSON.stringify(character));
  }
});

test("a token of the DM's own character, one that hides its name and a plain creature keep the choice", () => {
  const cases: [object, Partial<Token>][] = [[{}, {}], [{ party: true }, { nameHidden: true }], [{ party: true }, { kind: "monster", actor: { inline: {} } as never }]];
  for (const [character, over] of cases) {
    const drawn = panel(table(character, over));
    assert.deepEqual([choice(drawn), follows(drawn)], ["label", false], JSON.stringify([character, over]));
  }
});

test("several tokens show the value of those it counts on, and the words where it counts on none", () => {
  const party = { party: true };
  assert.equal(choice(several(table(party, { hpVisibility: "exact" }, { nameHidden: true }))), "label");
  assert.equal(choice(several(table(party, { nameHidden: true, hpVisibility: "exact" }, { nameHidden: true }))), "mixed");
  const none = several(table(party, {}, { hpVisibility: "exact" }));
  assert.deepEqual([choice(none), follows(none)], [undefined, true]);
});
