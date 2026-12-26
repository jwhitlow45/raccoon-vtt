import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Effect, RoomState } from "#shared/model.ts";
import { actor, character, effect, room, scene, token } from "#shared/testutil.ts";
import { theme } from "../../lib/theme.ts";
import { partyEntries } from "./party.ts";
import { tokenPattern } from "../../components/testing/tokenPattern.ts";

/*
 * The folded party bar's pills are buttons that frame a character's token.
 * With `role="listitem"` on each button, its list item role replaced its
 * button role, and a screen reader heard nothing to press (LPD-REGRESS-4).
 * Each pill is a button inside a list item of its own.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Entry, FoldedParty, PartyBar } = await import("./PartyBar.tsx");
const { hasParty } = await import("./PartyDock.tsx");
const { elements, markup: drawn, stands, tower } = await import("./table.testutil.ts");
const { placementSlot } = await import("../tokens/placement.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

describe("the folded party bar", () => {
  test("is a list of items, each holding a button that keeps its button role", () => {
    const state = room({
      characters: {
        ayla: character("ayla", { name: "Ayla", ownerIds: ["p1"], actor: actor({ hp: { cur: 18, max: 24, temp: 0 } }) }),
        bram: character("bram", { name: "Bram", ownerIds: ["p2"] }),
      },
      tokens: { a1: token("a1", { kind: "pc", sceneId: "s1", actor: { ref: "ayla" } }) },
    });
    const markup = renderToStaticMarkup(createElement(FoldedParty, { entries: partyEntries(state, "s1"), onFrame: () => {} }));
    assert.match(markup, /^<div role="list"/);
    const items = [...markup.matchAll(/<div role="listitem"[^>]*>(<[a-z]+)([^>]*)>/g)];
    assert.equal(items.length, 2);
    for (const [, tag, attrs] of items) {
      assert.equal(tag, "<button", "a list item holds the pill's button");
      assert.doesNotMatch(attrs ?? "", /\brole=/, "the button keeps its own role");
    }
    assert.match(markup, /aria-label="Ayla, HP 18\/24\. Show it on the map"/);
  });

  /*
   * The folded line scrolls sideways (docs/design/design-v1-side-headers.md 3.2),
   * so Tab must reach every chip for the strip to bring it into view. A
   * chip off the scene was `disabled`, which Tab skips, so a keyboard could
   * never read it.
   */
  test("a chip for a character off the scene stays in Tab's reach and says so, doing nothing when pressed", () => {
    const state = room({
      characters: { bram: character("bram", { name: "Bram", ownerIds: ["p2"], actor: actor({ hp: { cur: 9, max: 12, temp: 0 } }) }) },
      tokens: {},
    });
    let framed = 0;
    const markup = renderToStaticMarkup(createElement(FoldedParty, { entries: partyEntries(state, "s1"), onFrame: () => framed++ }));
    const button = /<button[^>]*>/.exec(markup)?.[0] ?? "";
    assert.doesNotMatch(button, /\sdisabled=""/, "not disabled, so Tab reaches it");
    assert.match(button, /aria-disabled="true"/);
    assert.match(button, /aria-label="Bram, HP 9\/12, not on this scene"/);
    assert.equal(framed, 0);
  });

  // An off-scene chip does nothing when pressed, so its name draws the disabled color and a chip on the scene keeps the bright one (LOCKED-LOOK).
  test("a chip's name draws the disabled color when its character is off the scene", () => {
    const state = room({
      characters: { ayla: character("ayla", { name: "Ayla", ownerIds: ["p1"] }), bram: character("bram", { name: "Bram", ownerIds: ["p2"] }) },
      tokens: { a1: token("a1", { kind: "pc", sceneId: "s1", actor: { ref: "ayla" } }) },
    });
    const markup = renderToStaticMarkup(createElement(FoldedParty, { entries: partyEntries(state, "s1"), onFrame: () => {} }));
    const nameColor = (name: string) => new RegExp(`color:([^;"]+)">${name}</strong>`).exec(markup)?.[1];
    assert.equal(nameColor("Bram"), theme.color.textDisabled);
    assert.equal(nameColor("Ayla"), theme.color.text);
  });

  test("a long name is cut on its chip and kept whole in its name and tooltip", () => {
    const name = "Bartholomew Underhill of the Long Barrow";
    const state = room({
      characters: { bart: character("bart", { name, ownerIds: ["p1"] }) },
      tokens: { b1: token("b1", { kind: "pc", sceneId: "s1", actor: { ref: "bart" } }) },
    });
    const markup = renderToStaticMarkup(createElement(FoldedParty, { entries: partyEntries(state, "s1"), onFrame: () => {} }));
    assert.match(markup, new RegExp(`title="${name}"`));
    assert.match(markup, new RegExp(`aria-label="${name}, HP`));
    assert.match(markup, /<strong style="max-width:84px;overflow:hidden;text-overflow:ellipsis/);
  });
});

describe("the side panel's party bar", () => {
  test("shows once a player owns a character, not for characters the DM alone owns", () => {
    const owned = (ownerIds: string[]) =>
      room({
        members: { dm: { id: "dm", rev: 1, name: "Dana", color: "#f7df00", kind: "dm", createdAt: "2026-01-01T00:00:00.000Z" }, p1: { id: "p1", rev: 1, name: "Pat", color: "#30a46c", kind: "player", createdAt: "2026-01-01T00:00:00.000Z" } },
        characters: { c: character("c", { name: "Ayla", ownerIds }) },
      });
    assert.equal(hasParty(owned(["p1"])), true);
    assert.equal(hasParty(owned(["dm"])), false, "a character only the DM owns has no row in the bar");
    assert.equal(hasParty(owned([])), false);
    assert.equal(hasParty(room({})), false);
    assert.equal(hasParty(null), false);
    const prepared = owned([]);
    prepared.characters.c!.party = true;
    assert.equal(hasParty(prepared), true, "one the DM put in the party has a row before a player plays it");
    // A player's copy of another player's character, which carries no owners, never breaks the side panel.
    const unowned = owned(["p1"]);
    delete (unowned.characters.c as { ownerIds?: string[] }).ownerIds;
    assert.equal(hasParty(unowned), false);
  });
});

describe("a party member's row", () => {
  const rowOf = (life: "alive" | "dead" | "dying" | "stable", max = 24, effects: Effect[] = []) => {
    const state = room({
      characters: { ayla: character("ayla", { name: "Ayla", ownerIds: ["p1"], actor: actor({ ac: 15, passivePerception: 13, life, effects, hp: { cur: life !== "alive" || max === 0 ? 0 : 18, max, temp: 0 } }) }) },
      tokens: { a1: token("a1", { kind: "pc", sceneId: "s1", actor: { ref: "ayla" } }) },
    });
    const [entry] = partyEntries(state, "s1");
    assert.ok(entry);
    // The row's portrait reads the room's view.
    const store = createStore(() => ({ view: state, you: { role: "dm" } }));
    const row = createElement(Entry, { entry, onFrame: () => {} });
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: row }) }));
  };

  test("the folded pill's Dying word takes dangerText", () => {
    const state = room({
      characters: { ayla: character("ayla", { name: "Ayla", ownerIds: ["p1"], actor: actor({ life: "dying", hp: { cur: 0, max: 24, temp: 0 } }) }) },
      tokens: { a1: token("a1", { kind: "pc", sceneId: "s1", actor: { ref: "ayla" } }) },
    });
    const entries = partyEntries(state, "s1");
    assert.equal(entries[0]?.label, "Dying");
    const markup = renderToStaticMarkup(createElement(FoldedParty, { entries, onFrame: () => {} }));
    assert.match(markup, new RegExp(`color:${tokenPattern(theme.color.dangerText)}[^>]*>Dying</span>`));
  });

  test("a row for a character off the scene is disabled and draws its words in the disabled color", () => {
    const state = room({ characters: { bram: character("bram", { name: "Bram", ownerIds: ["p1"], actor: actor({ passivePerception: 11 }) }) }, tokens: {} });
    const [entry] = partyEntries(state, "s1");
    assert.ok(entry);
    const store = createStore(() => ({ view: state, you: { role: "dm" } }));
    const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Entry, { entry, onFrame: () => {} }) }) }));
    const button = /<button[^>]*>/.exec(markup)?.[0] ?? "";
    assert.match(button, /\sdisabled=""/);
    assert.match(button, new RegExp(`color:${tokenPattern(theme.color.textDisabled)}`, "i"));
    // The words under the button are no part of it, so they keep a color that reads.
    assert.doesNotMatch(/<button.*?<\/button>/.exec(markup)?.[0] ?? "", /Not on this scene/);
    assert.match(markup, new RegExp(`color:${tokenPattern(theme.color.textMuted)}[^>]*>Not on this scene`, "i"));
    assert.match(markup, new RegExp(`PP <span style="color:${tokenPattern(theme.color.textDisabled)}`, "i"), "the Passive Perception figure dims with its label");
    // The portrait's initials are words in the off row too (LOOK1-OPUS-08).
    assert.match(markup, new RegExp(`color:${tokenPattern(theme.color.textDisabled)}[^"]*">Br</span>`, "i"), "the portrait's initials draw the disabled color");
  });

  test("a row for a member on another floor names the floor, and stays a button whose tap shows it (design-v1-floors.md 7.6)", () => {
    const state = room({
      scenes: { g: scene("g", { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } }), u: scene("u", { name: "Tower", floor: { of: "g", level: 1, name: "Upper floor", height: 10 } }) },
      characters: { bram: character("bram", { name: "Bram", ownerIds: ["p1"], actor: actor({ hp: { cur: 9, max: 12, temp: 0 }, passivePerception: 11 }) }) },
      tokens: { b1: token("b1", { kind: "pc", sceneId: "u", actor: { ref: "bram" } }) },
    });
    const [entry] = partyEntries(state, "g");
    assert.ok(entry);
    const store = createStore(() => ({ view: state, you: { role: "dm" } }));
    const markup = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Entry, { entry, onFrame: () => {} }) }) }));
    const button = /<button[^>]*>/.exec(markup)?.[0] ?? "";
    assert.doesNotMatch(button, /\sdisabled=""/);
    assert.match(button, /aria-label="Bram: HP 9\/12, AC 14, Passive Perception 11, on Upper floor\. Show it on the map"/);
    assert.match(markup, />On Upper floor</);
    assert.doesNotMatch(markup, /Not on this scene/);
    const folded = renderToStaticMarkup(createElement(FoldedParty, { entries: [entry], onFrame: () => {} }));
    assert.match(folded, /aria-label="Bram, HP 9\/12, on Upper floor\. Show it on the map"/);
    assert.doesNotMatch(folded, /aria-disabled/);
  });

  test("a row on the scene keeps its portrait's initials bright, and a dead member's faded portrait says it shows a state (LOOK1-OPUS-08)", () => {
    const alive = rowOf("alive");
    assert.match(alive, new RegExp(`color:${tokenPattern(theme.color.text)}[^"]*">Ay</span>`, "i"), "a live row's initials keep the text color");
    assert.doesNotMatch(alive, /data-disabled-look="readonly"[^>]*>Ay</, "a live portrait carries no mark");
    const dead = rowOf("dead");
    // The fade is the dead state, which the disabled-look check would read as an off control faded inside, so the faded box carries the readonly mark itself.
    const portrait = /<span aria-hidden="true"( data-disabled-look="readonly")? style="([^"]*)">Ay<\/span>/.exec(dead);
    assert.ok(portrait, "the dead member's portrait draws its initials");
    assert.equal(portrait[1], ' data-disabled-look="readonly"', "the faded portrait carries the readonly mark");
    assert.match(portrait[2]!, /opacity:0\.45/);
  });

  // `danger` is for outlines, stripes and fills. As 13 px words it read 3.6:1 in dark and is weaker still on a light page (the light theme, section 6.1).
  test("draws the Dying word in dangerText, never in danger, and keeps the meter's fill in danger", () => {
    const dying = rowOf("dying");
    assert.match(dying, new RegExp(`color:${tokenPattern(theme.color.dangerText)}[^>]*>Dying</span>`));
    assert.doesNotMatch(dying, new RegExp(`color:${tokenPattern(theme.color.danger)}[^>]*>Dying</span>`));
    assert.match(rowOf("stable"), new RegExp(`color:${tokenPattern(theme.color.warning)}[^>]*>Stable</span>`));
    assert.match(rowOf("dead"), new RegExp(`color:${tokenPattern(theme.color.textMuted)}[^>]*>Dead</span>`));
  });

  test("shows AC on the shield and Passive Perception as PP", () => {
    const markup = rowOf("alive");
    assert.match(markup, /role="img" aria-label="Armor Class 15"/);
    assert.match(markup, /aria-label="Ayla: HP 18\/24, AC 15, Passive Perception 13\. Show it on the map"/);
    assert.match(markup, />Passive Perception 13</);
  });

  // A long name took the row's whole width, since the row's text is a grid whose one column grew to it, and every row's HP went past the edge.
  test("keeps its HP in view beside a long name: one column no wider than the row", () => {
    const markup = rowOf("alive");
    assert.match(markup, /display:grid;grid-template-columns:minmax\(0, 1fr\)/);
  });

  // The chips first drew their art alone, and an exhaustion chip lost its level, which the tracker's chip beside it kept (ICONS2 F4, ASTRA-01).
  test("keeps every exhaustion level in view as E1 to E6, in the chip's 20 px box", () => {
    for (let level = 1; level <= 6; level++) {
      const markup = rowOf("alive", 24, [effect("x1", { key: "exhaustion", level })]);
      assert.match(markup, new RegExp(`title="Exhaustion ${level}"[^>]*min-width:20px[^>]*>E${level}</span>`), `level ${level}`);
    }
  });

  test("draws a condition's art in place of its letters, and a custom status keeps its glyph", () => {
    const markup = rowOf("alive", 24, [effect("x1", { key: "poisoned" }), effect("x2", { key: "custom", label: "Marked", glyph: "Mk" })]);
    assert.match(markup, /title="Poisoned"[^>]*><span[^>]*mask-image:url\(\/icons\/conditions\/poisoned\.svg\)[^>]*><\/span><\/span>/);
    assert.match(markup, /title="Marked"[^>]*>Mk<\/span>/);
  });

  test("hides a dead member's AC, as the token and the tracker do", () => {
    const markup = rowOf("dead");
    assert.doesNotMatch(markup, /Armor Class/);
    assert.doesNotMatch(markup, /AC 15/);
  });

  test("hides the AC of a member with no HP to show, who is drawn alive whatever life it stores, as the token and the tracker do (SOL-07)", () => {
    const markup = rowOf("dead", 0);
    assert.doesNotMatch(markup, /Dead/, "drawn alive");
    assert.doesNotMatch(markup, /Armor Class/);
    assert.doesNotMatch(markup, /AC 15/);
  });
});

/*
 * On a phone the bar is the Party panel, inside a sheet whose own region
 * is named Party, so a screen reader's landmarks listed "Party" twice, one
 * inside the other (axe landmark-unique, e2e/a11y.e2e.ts). The bar is that
 * region only where it docks atop the side panel.
 */
describe("the party bar's region", () => {
  const render = (dock: boolean) => {
    const state = room({
      characters: { ayla: character("ayla", { name: "Ayla", ownerIds: ["p1"] }) },
      tokens: { a1: token("a1", { kind: "pc", sceneId: "s1", actor: { ref: "ayla" } }) },
    });
    const store = createStore(() => ({ view: state, sceneId: "s1", you: { role: "dm" } }));
    const bar = createElement(PartyBar, { dock });
    return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: bar }) }));
  };

  test("is the region named Party where it docks atop the side panel", () => {
    assert.match(render(true), /^<section aria-label="Party"/);
  });

  test("is no region of its own as the Party panel, whose sheet is that region", () => {
    const markup = render(false);
    assert.match(markup, /Ayla/, "the panel lists the party");
    assert.doesNotMatch(markup, /<section/);
    assert.doesNotMatch(markup, /aria-label="Party"/);
  });
});

describe("Ask on the party line", () => {
  test("is a 32 px Act in a 44 px target, which shows a mouse anywhere on it and keeps the ring on the box", () => {
    const [target] = /<button[^>]*aria-label="Ask the party".*?<\/button>/.exec(drawn(tower(), {}, createElement(PartyBar, { dock: true })))!;
    assert.match(target, /class="rvtt-chip" data-pill-focus=""/);
    assert.match(target, /^<button[^>]*height:44px[^>]*min-width:44px/);
    assert.match(target, /<span data-pill="" data-kind="act" data-taps=""[^>]*height:32px[^>]*>Ask the party…<\/span>/);
  });
});

// One tap from the Party bar to a token on the scene in view (D-261222-388), for the characters whose row can show nothing on the map.
describe("Place here", () => {
  /** Bree, whom Ana plays, and Thorn, whom the DM put in the party. */
  const party = (over: (s: RoomState) => void = () => {}) =>
    tower((s) => {
      s.characters.thorn!.party = true;
      over(s);
    });
  const names = (markup: string) => [...markup.matchAll(/<button[^>]*aria-label="(Place [^"]*)"/g)].map((m) => m[1]);

  test("stands under each row with no token on the scene, the dead included, and on no other", () => {
    const view = party((s) => {
      s.tokens.b = stands("b", "camp", {}, "bree");
    });
    assert.deepEqual(names(drawn(view, { sceneId: "camp" }, createElement(PartyBar, {}))), ["Place Thorn here"]);
    assert.deepEqual(names(drawn(view, { sceneId: "camp" }, createElement(PartyBar, { dock: true }))), ["Place Thorn here"]);
    const dead = party((s) => {
      s.characters.bree!.actor = actor({ life: "dead", hp: { cur: 0, max: 10, temp: 0 } });
    });
    assert.deepEqual(names(drawn(dead, { sceneId: "camp" }, createElement(PartyBar, {}))), ["Place Bree here", "Place Thorn here"]);
  });

  test("a character on another floor of the scene has none, and no scene in view offers none", () => {
    const upstairs = party((s) => {
      s.tokens.b = stands("b", "a", {}, "bree");
      s.tokens.t = stands("t", "g");
    });
    assert.deepEqual(names(drawn(upstairs, { sceneId: "g" }, createElement(PartyBar, {}))), []);
    assert.deepEqual(names(drawn(party(), { sceneId: null }, createElement(PartyBar, {}))), []);
  });

  test("a press closes the sheet and starts Add token with that character", () => {
    const scope = new RoomScope();
    const calls: string[] = [];
    const rows = elements(party(), { sceneId: "camp", scope }, () => PartyBar({ onLeave: () => calls.push(JSON.stringify(scope.get(placementSlot).store.getState().pending)) }), ["Entry"]);
    const button = rows.find((el) => el.props["aria-label"] === "Place Thorn here");
    assert.ok(button);
    (button.props.onClick as (e: unknown) => void)({ detail: 1 });
    assert.equal(calls.length, 1, "the sheet closes once");
    assert.deepEqual(scope.get(placementSlot).store.getState().pending, { kind: "character", characterId: "thorn", name: "Thorn" });
  });
});
