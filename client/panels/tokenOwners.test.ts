import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Token } from "#shared/model.ts";
import { elements, stands, tower, words } from "../features/party/table.testutil.ts";

/*
 * What the DM reads above a token's Owners: whom a tick tells which
 * character the token plays, where the token itself does not say it.
 */

const { default: TokenPanel } = await import("./TokenPanel.tsx");

/** The notes of the Owners group for Thorn's token, its character and token as given. */
function notes(character: object, over: Partial<Token> = {}): string[] {
  const view = tower((s) => {
    Object.assign(s.characters.thorn!, character);
    s.tokens.t1 = stands("t1", "g", over);
  });
  return elements(view, {}, () => TokenPanel({ selectedTokenId: "t1", close: () => {} } as never), ["TokenDetails", "Owners"])
    .filter((e) => typeof e.type === "function" && e.type.name === "Note")
    .map((e) => words(renderToStaticMarkup(createElement(e.type as FunctionComponent, e.props))));
}

const NAMES = "An owner sees that it is Thorn, by name and picture. Everyone else sees only this token.";

test("a token that does not say which character it plays tells the DM that an owner sees it", () => {
  assert.ok(notes({}, { name: "Harbor master" }).includes(NAMES), "the DM's own character");
  assert.ok(notes({ party: true }, { nameHidden: true }).includes(NAMES), "a party member whose token hides its name");
  assert.ok(notes({ ownerIds: ["ana"] }, { nameHidden: true }).includes(NAMES), "a player's");
});

test("a token everyone reads by its character's name, or with stats of its own, says nothing of it", () => {
  for (const [character, over] of [
    [{ party: true }, {}],
    [{ ownerIds: ["ana"] }, {}],
    [{ ownerIds: ["dm1"] }, {}],
    [{}, { nameHidden: true, actor: { inline: {} } }],
  ] as [object, Partial<Token>][]) {
    const said = notes(character, over);
    assert.ok(said.includes("Owners can move it and edit what their role allows."), "the group is drawn");
    assert.ok(!said.includes(NAMES), JSON.stringify([character, over]));
  }
});
