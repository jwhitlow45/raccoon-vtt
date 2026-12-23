import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import type { Token } from "#shared/model.ts";
import type { ClientOp, TokenPatch } from "#shared/protocol.ts";
import { actor, character, token } from "#shared/testutil.ts";
import { described, elements, markup, stands, tower, words, type On } from "../party/table.testutil.ts";
import { tokenAccess } from "../tokens/access.ts";
import { outsideParty, outsideRows } from "./sources.ts";

/*
 * The two places the map leads to the mark (docs/design/design-v1-prepared-party.md
 * 3): a token's Sight, and the scene's Sight sources, which names each
 * character here that shares nothing.
 */

const { TokenSight } = await import("./TokenSight.tsx");
const { useWallless, VisionSettings } = await import("./VisionSettings.tsx");

type State = ReturnType<typeof tower>;

/** The token's Sight for a DM, as its switches' props by label, and what they send. */
function sight(view: State, id = "t1", on: On = {}) {
  const ops: ClientOp[] = [];
  const patches: TokenPatch[] = [];
  const t = view.tokens[id]!;
  const you = on.you ?? { memberId: "dm1", role: "dm" as const };
  const props = { token: t, actor: undefined, access: tokenAccess({ ...you, view, token: t }), update: (patch: TokenPatch) => void patches.push(patch) };
  const shown = { sceneId: t.sceneId, ...on, dispatch: (op: ClientOp) => ops.push(op) };
  const switches = elements(view, shown, () => TokenSight(props)).filter((e) => typeof e.props.label === "string" && "checked" in e.props);
  const html = markup(view, shown, createElement(TokenSight, props));
  return { labels: switches.map((e) => e.props.label), at: (label: string) => switches.find((e) => e.props.label === label)?.props, html, words: words(html), ops, patches };
}

const perPlayer = (s: State) => (s.scenes.g!.vision = { on: true, light: "dark", perPlayer: true });
const at = (over: Partial<Token> = {}, who = "thorn") => (s: State) => void (s.tokens.t1 = stands("t1", "g", over, who));

describe("a token's Sight, for a character no player plays", () => {
  test("offers the character's In the party instead of the token's Shares sight", () => {
    const s = sight(tower(at()));
    assert.deepEqual(s.labels, ["In the party"]);
    assert.equal(s.at("In the party")?.checked, false);
    assert.match(s.words, /On, players know Thorn by name, always see it and share its sight\. On a Per player scene, a token a player owns shares its sight by its own switch\. Off, players know only its token, by its own name and picture\. What it showed them stays shown\./);
    (s.at("In the party")!.onChange as (on: boolean) => void)(true);
    assert.deepEqual([s.ops, s.patches], [[{ t: "character.update", characterId: "thorn", patch: { party: true } }], []], "the mark is the character's, not the token's");
  });

  test("reads on for a character in the party, and says which floors the mark would open", () => {
    const marked = tower(at());
    marked.characters.thorn!.party = true;
    assert.equal(sight(marked).at("In the party")?.checked, true);
    const upstairs = sight(tower((s) => void (s.tokens.t1 = stands("t1", "a"))));
    assert.match(described(upstairs.html, /<button[^>]*role="switch"[^>]*>/), /^Players haven't reached Attic\. .*On, players know Thorn/);
  });

  test("names a DM who owns the character, since it is in the party while they do", () => {
    const view = tower(at());
    view.characters.thorn!.ownerIds = ["dm1"];
    assert.match(sight(view).words, /Players know Thorn by name while dm1 \(DM\) owns it\. On, they also always see it and share its sight\. /);
  });

  test("says whose name players then know the token by, where it goes by another", () => {
    const said = (view: State) => described(sight(view).html, /<button[^>]*role="switch"[^>]*>/);
    const view = tower(at({ name: "Hooded figure" }));
    assert.match(said(view), /^Players then know Hooded figure as Thorn\. On, /);
    view.characters.thorn!.party = true;
    assert.match(said(view), /^On, /, "they read it already");
    assert.match(said(tower(at())), /^On, /);
  });

  test("says whose sight it adds to: the party's, or on a scene where each player sees alone, every player's once it is in the party", () => {
    const marked = (over: (s: State) => void = () => {}) =>
      tower((s) => {
        at()(s);
        s.characters.thorn!.party = true;
        over(s);
      });
    assert.match(sight(marked()).words, /Lends the party its sight/);
    const alone = sight(marked(perPlayer)).words;
    assert.match(alone, /Lends its sight to every player/);
    assert.doesNotMatch(alone, /the party its sight/);
  });

  test("leaves the sight of a token a player owns to that token's own switch on a scene where each player sees alone", () => {
    const lent = (partyVision?: true) =>
      sight(
        tower((s) => {
          at({ ownerIds: ["ana"], ...(partyVision ? { partyVision } : {}) })(s);
          perPlayer(s);
          s.characters.thorn!.party = true;
          s.holders = { g: { sceneId: "g", rev: 0, entries: [{ memberId: "ana", on: true }] } } as never;
        }),
      );
    assert.deepEqual(lent().labels, ["Shares sight with the party"]);
    assert.match(lent().words, /Lends its sight to Ana/);
    assert.match(lent(true).words, /Lends its sight to every player/);
  });

  test("shows on a scene without vision too, where the token has no light", () => {
    const view = tower((s) => {
      s.scenes.camp!.vision = { on: false, light: "dark" };
      s.tokens.t1 = stands("t1", "camp");
    });
    assert.deepEqual(sight(view).labels, ["In the party"]);
    view.tokens.t1 = token("t1", { sceneId: "camp", actor: { inline: actor() } });
    assert.equal(sight(view).html, "", "a goblin's Sight stays away there");
  });

  test("Shares sight stays only while it is on, so an old one can come off", () => {
    assert.deepEqual(sight(tower(at({ partyVision: true }))).labels, ["In the party", "Shares sight with the party"]);
    assert.deepEqual(sight(tower(at({ partyVision: false }))).labels, ["In the party"]);
    assert.deepEqual(sight(tower((s) => (at()(s), perPlayer(s)))).labels, ["In the party"], "where each player sees alone, In the party already reaches every player");
  });

  test("turned off where it then goes, its focus goes to In the party beside it", () => {
    const seen = { focused: null as string | null };
    const beside = { focus: () => (seen.focused = "In the party") };
    const section = { isConnected: true, closest: () => null, querySelector: (q: string) => (q === '[role="switch"]' ? beside : null) };
    const pressed = { isConnected: true, closest: () => section };
    const doc = { body: {}, activeElement: pressed as unknown };
    const frames: (() => void)[] = [];
    const real = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame };
    Object.assign(globalThis, { document: doc, requestAnimationFrame: (run: () => void) => frames.push(run) });
    try {
      const s = sight(tower(at({ partyVision: true })));
      (s.at("Shares sight with the party")!.onChange as (on: boolean) => void)(false);
      assert.deepEqual(s.patches, [{ partyVision: false }]);
      pressed.isConnected = false;
      doc.activeElement = doc.body;
      for (const run of frames.splice(0)) run();
      assert.equal(seen.focused, "In the party");
    } finally {
      Object.assign(globalThis, real);
    }
  });

  test("no player is told any of it", () => {
    const s = sight(tower(at({ ownerIds: ["ana"], light: { bright: 20, dim: 20 }, partyVision: true })), "t1", { you: { memberId: "ana", role: "player" } });
    assert.deepEqual(s.labels, []);
    assert.doesNotMatch(s.words, /In the party|Shares sight/);
  });
});

describe("a token's Sight, for a character a player plays, and for other creatures", () => {
  test("where each player sees alone, Shares sight comes back and says who sees with it", () => {
    const view = tower((s) => (at({}, "bree")(s), perPlayer(s)));
    const s = sight(view);
    assert.deepEqual(s.labels, ["Shares sight with the party"]);
    assert.match(s.words, /Lends its sight to no player.*Every player and the TV see what Bree sees\. Off, only its players do\./);
    view.holders = { g: { sceneId: "g", rev: 0, entries: [{ memberId: "ana", on: true }] } } as never;
    assert.match(sight(view).words, /Lends its sight to Ana/, "with a place of Ana's own");
  });

  test("where the party sees as one it shows only while on, with the words it had", () => {
    assert.deepEqual(sight(tower(at({}, "bree"))).labels, []);
    const s = sight(tower(at({ partyVision: true }, "bree")));
    assert.deepEqual(s.labels, ["Shares sight with the party"]);
    assert.match(s.words, /For an ally you run/);
  });

  test("a creature the DM runs keeps its Shares sight, and one a player owns has none", () => {
    const ally = (over: Partial<Token>) => tower((s) => void (s.tokens.t1 = token("t1", { sceneId: "g", actor: { inline: actor() }, ...over })));
    assert.deepEqual(sight(ally({})).labels, ["Shares sight with the party"]);
    assert.deepEqual(sight(ally({ ownerIds: ["ana"] })).labels, []);
  });
});

/** Fog and vision's part of the settings page, drawn for the DM. */
function settings(view: State, sceneId = "g"): string {
  const scene = view.scenes[sceneId]!;
  const Page = () => createElement(VisionSettings, { scene, wallless: useWallless(scene) });
  return markup(view, { sceneId }, createElement(Page));
}

/** Camp, of one floor and with the players on it, with a token of each of these characters, whom no player plays. */
function camp(names: readonly string[]): State {
  return tower((s) => {
    s.meta = { ...s.meta, playerSceneId: "camp" };
    for (const name of names) {
      const id = name.toLowerCase();
      s.characters[id] = character(id, { name, ownerIds: [] });
      s.tokens[`t-${id}`] = stands(`t-${id}`, "camp", { name }, id);
    }
  });
}

describe("Sight sources", () => {
  const ROW = "No player yet and not in the party: shares no sight";
  const LINE = "In the party, players know a character by name. What it shows them stays shown if you take it out later.";
  const count = (html: string, text: string) => words(html).split(text).length - 1;

  test("names each character here that shares nothing, with a button that names it, under one line", () => {
    const html = settings(camp(["Vex", "Orla"]), "camp");
    assert.equal(count(html, ROW), 2);
    assert.equal(count(html, LINE), 1);
    assert.ok(words(html).indexOf("Orla") < words(html).indexOf("Vex"), "by name");
    assert.match(html, /<button[^>]*aria-label="Add to the party, Orla"/);
    assert.equal(described(html, /<button[^>]*aria-label="Add to the party, Orla"[^>]*>/), LINE);
    assert.doesNotMatch(words(html), /No party creature is on this scene/);
  });

  test("with nobody of either kind it says so, and draws no line", () => {
    const html = settings(tower(), "camp");
    assert.match(words(html), /No party creature is on this scene/);
    assert.equal(count(html, LINE), 0);
  });

  test("a button's floors stand in its row and in its description, before the line", () => {
    const view = tower((s) => {
      s.tokens.t1 = stands("t1", "g");
      s.tokens.t2 = stands("t2", "a");
    });
    const html = settings(view);
    assert.match(described(html, /<button[^>]*aria-label="Add to the party, Thorn"[^>]*>/), /Attic.* In the party, players know a character by name\. What it shows them stays shown/);
  });

  test("a row says whose name players then know the token by, where it goes by another", () => {
    const view = camp(["Vex", "Orla"]);
    view.tokens["t-vex"]!.name = "Harbor master";
    const html = settings(view, "camp");
    assert.equal(described(html, /<button[^>]*aria-label="Add to the party, Vex"[^>]*>/), `Players then know Harbor master as Vex. ${LINE}`);
    assert.equal(described(html, /<button[^>]*aria-label="Add to the party, Orla"[^>]*>/), LINE);
  });

  test("four stand whole, and of five the first three with the rest counted", () => {
    const four = settings(camp(["A", "B", "C", "D"]), "camp");
    assert.equal(count(four, ROW), 4);
    assert.doesNotMatch(words(four), /more characters/);
    const five = settings(camp(["A", "B", "C", "D", "E"]), "camp");
    assert.equal(count(five, ROW), 3);
    assert.match(words(five), /and 2 more characters with no player/);
    assert.deepEqual(outsideRows([]), { shown: [], more: 0 });
  });

  test("only an unhidden creature of an unmarked character no player plays, with no row of its own, is listed", () => {
    const names = (over: (s: State) => void, rows: { token: Token }[] = []) => {
      const view = tower((s) => {
        s.tokens.t1 = stands("t1", "camp");
        over(s);
      });
      return outsideParty(view, "camp", rows).map((c) => c.name);
    };
    assert.deepEqual(names(() => {}), ["Thorn"]);
    assert.deepEqual(names((s) => (s.tokens.t2 = stands("t2", "camp"))), ["Thorn"], "once, however many tokens");
    assert.deepEqual(names((s) => (s.characters.thorn!.party = true)), []);
    assert.deepEqual(names((s) => (s.characters.thorn!.ownerIds = ["ana"])), []);
    assert.deepEqual(names((s) => (s.characters.thorn!.ownerIds = ["dm1"])), ["Thorn"], "a DM is no player");
    assert.deepEqual(names((s) => (s.tokens.t1 = stands("t1", "g"))), [], "on another scene");
    assert.deepEqual(names((s) => (s.tokens.t1 = stands("t1", "camp", { visibility: "dm" }))), [], "hidden");
    assert.deepEqual(names((s) => (s.tokens.t1 = stands("t1", "camp", { kind: "object" }))), [], "an object");
    assert.deepEqual(names(() => {}, [{ token: stands("t9", "camp") }]), [], "one of its tokens lends already");
  });
});
