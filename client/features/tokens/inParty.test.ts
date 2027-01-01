import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement, type FunctionComponent } from "react";
import type { ClientOp } from "#shared/protocol.ts";
import { member } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { described, elements, markup, stands, tower, words, type On } from "../party/table.testutil.ts";
import { characterPageSlot, openForm } from "./characterPage.ts";

/*
 * Where the DM puts a character in the party before a player plays it
 * (docs/design/design-v1-prepared-party.md 3): its page's switch, its row in
 * the Characters list, and New character's box.
 */

const { CharacterPage } = await import("./CharacterCard.tsx");
const { default: CharactersPanel } = await import("./CharactersPanel.tsx");

type State = ReturnType<typeof tower>;
const noop = () => {};
const PAGE = { close: noop, onAddCompanion: noop, onBlocks: noop, onDelete: () => null };
const SWITCH = /<button[^>]*role="switch"[^>]*>/;

/** The page's Players group, opened. */
function group(view: State, on: On = {}): string {
  const found = elements(view, on, () => CharacterPage({ character: view.characters.thorn!, ...PAGE })).find((e) => typeof e.type === "function" && e.type.name === "CharacterOwners")!;
  return markup(view, on, createElement(found.type as FunctionComponent<Record<string, unknown>>, { ...found.props, group: { open: true, onToggle: noop } }));
}

/** The page's switch as its props, or none. */
function pageSwitch(view: State, on: On = {}) {
  return elements(view, on, () => CharacterPage({ character: view.characters.thorn!, ...PAGE }), ["CharacterOwners"]).find((e) => e.props.search === "character.party")?.props;
}

describe("In the party on a character's page", () => {
  test("shows while no player plays the character, and names the character in what it does", () => {
    const view = tower();
    const html = group(view);
    assert.match(words(html), /In the party/);
    assert.match(words(html), /On, players know Thorn by name, always see it and share its sight\. Off, they know only its token, by its own name and picture\. What it showed stays shown\./);
    assert.equal(pageSwitch(view)?.on, false);
    assert.equal(pageSwitch(tower((s) => (s.characters.thorn!.party = true)))?.on, true);
  });

  test("goes once a player plays the character, and stays for one only a DM owns", () => {
    assert.equal(pageSwitch(tower((s) => Object.assign(s.characters.thorn!, { ownerIds: ["ana"], party: true }))), undefined);
    assert.ok(pageSwitch(tower((s) => (s.characters.thorn!.ownerIds = ["dm1"]))), "a DM is no player");
  });

  test("names a DM who owns the character, since it is in the party while they do", () => {
    const owned = (ownerIds: string[]) =>
      described(
        group(
          tower((s) => {
            s.members.dm2 = { ...member("dm2", "dm"), name: "Sam" };
            s.members.dm3 = { ...member("dm3", "dm"), name: "Kim" };
            Object.assign(s.characters.thorn!, { ownerIds });
          }),
        ),
        SWITCH,
      );
    assert.match(owned(["dm2"]), /^Players know Thorn by name while Sam \(DM\) owns it\. On, they also always see it and share its sight\. What it shows them stays shown\.$/);
    assert.match(owned(["dm2", "dm3"]), /^Players know Thorn by name while Sam \(DM\) and Kim \(DM\) own it\. /);
    assert.doesNotMatch(owned(["gone"]), /while/, "an owner who left the room keeps nothing in the party");
  });

  test("a token a player owns on a Per player scene keeps its own switch, which the words then say", () => {
    const lent = (perPlayer: boolean) =>
      words(
        group(
          tower((s) => {
            if (perPlayer) s.scenes.g!.vision = { on: true, light: "dark", perPlayer: true };
            s.tokens.t1 = stands("t1", "g", { ownerIds: ["ana"] });
          }),
        ),
      );
    assert.match(lent(true), /share its sight\. A token a player owns shares its sight by its own switch\. Off, /);
    assert.match(lent(false), /share its sight\. Off, /);
  });

  test("the player boxes warn as the switch does, until the character is in the party", () => {
    const NAMES = "Players then know Dock guard as Thorn.";
    const boxes = (over: (s: State) => void = () => {}) => {
      const html = group(
        tower((s) => {
          s.tokens.t1 = stands("t1", "g", { name: "Dock guard" });
          s.tokens.t2 = stands("t2", "a");
          over(s);
        }),
      );
      return described(html, /<div[^>]*role="group"[^>]*aria-label="Played by"[^>]*>/).trim();
    };
    assert.equal(boxes(), `${NAMES} Players haven't reached Attic. Thorn stands there, so this opens it to them.`);
    for (const over of [{ party: true }, { ownerIds: ["dm1"] }, { ownerIds: ["ana"] }]) assert.equal(boxes((s) => Object.assign(s.characters.thorn!, over)), "", JSON.stringify(over));
    assert.equal(boxes((s) => delete s.members.ana), "", "with no player to tick");
  });

  test("the group's words say the mark only while no player plays it", () => {
    const summary = (over: object) => {
      const view = tower((s) => Object.assign(s.characters.thorn!, over));
      return elements(view, {}, () => CharacterPage({ character: view.characters.thorn!, ...PAGE }), ["CharacterOwners"]).find((e) => e.props.search === "character.owners")?.props.value;
    };
    assert.equal(summary({}), "No player yet");
    assert.equal(summary({ party: true }), "No player yet · In the party");
    assert.equal(summary({ party: true, ownerIds: ["ana"] }), "Ana");
    assert.equal(summary({ ownerIds: ["dm1"] }), "dm1 (DM)");
    assert.equal(summary({ party: true, ownerIds: ["dm1"] }), "dm1 (DM) · In the party");
    assert.equal(summary({ ownerIds: ["dm1", "ana"] }), "Ana, dm1 (DM)");
  });

  test("a DM who owns the character is listed under the players and can be taken off, and no other DM is offered", () => {
    const boxes = (ownerIds: string[], on: On = {}) => {
      const view = tower((s) => {
        s.members.dm2 = member("dm2", "dm");
        Object.assign(s.characters.thorn!, { ownerIds });
      });
      return elements(view, on, () => CharacterPage({ character: view.characters.thorn!, ...PAGE }), ["CharacterOwners"]).filter((e) => typeof e.type === "function" && e.type.name === "Checkbox");
    };
    assert.deepEqual(boxes([]).map((e) => e.props.checked), [false], "Ana alone");
    const listed = boxes(["dm2"]);
    assert.deepEqual(listed.map((e) => e.props.checked), [false, true], "Ana, then the DM who owns it");
    const html = group(tower((s) => Object.assign(s.characters.thorn!, { ownerIds: ["dm1"] })));
    assert.match(words(html), /Anadm1\(DM\)/);
    const ops: ClientOp[] = [];
    (boxes(["ana", "dm2"], { dispatch: (op) => ops.push(op) })[1]!.props.onChange as (on: boolean) => void)(false);
    assert.deepEqual(ops, [{ t: "character.update", characterId: "thorn", patch: { ownerIds: ["ana"] } }]);
  });

  test("a press sets the character's mark, both ways", () => {
    for (const party of [true, false]) {
      const ops: ClientOp[] = [];
      const view = tower((s) => Object.assign(s.characters.thorn!, party ? {} : { party: true }));
      (pageSwitch(view, { dispatch: (op) => ops.push(op) })!.onChange as (on: boolean) => void)(party);
      assert.deepEqual(ops, [{ t: "character.update", characterId: "thorn", patch: { party } }]);
    }
  });

  test("the name players then know the token by and the floors it opens come first in the switch's description", () => {
    const html = group(tower((s) => (s.tokens.t1 = stands("t1", "a", { name: "Hooded figure" }))), { sceneId: "a" });
    assert.match(described(html, SWITCH), /^Players then know Hooded figure as Thorn\. Players haven't reached Attic\. .*opens it to them\. On, players know Thorn/);
    assert.doesNotMatch(described(group(tower((s) => (s.tokens.t1 = stands("t1", "g")))), SWITCH), /Attic/, "a floor the players have been on needs no words");
  });
});

describe("a character's row in the Characters list", () => {
  const row = (over: object, on: On = {}) => {
    const view = tower((s) => Object.assign(s.characters.thorn!, over));
    delete view.characters.bree;
    return words(markup(view, on, createElement(CharactersPanel, { close: noop, shown: true } as never)));
  };

  test("a DM reads who plays it, or that no player does and whether it is in the party", () => {
    assert.match(row({}), /no player yet/);
    assert.doesNotMatch(row({}), /· in the party/);
    assert.match(row({ party: true }), /no player yet · in the party/);
    assert.match(row({ party: true, ownerIds: ["ana"] }), /played by Ana/);
    assert.doesNotMatch(row({ party: true, ownerIds: ["ana"] }), /in the party/);
  });

  test("a DM who owns it is named, as on its page, and keeps it in the party without the mark", () => {
    for (const party of [{ party: true }, {}]) assert.match(row({ ...party, ownerIds: ["dm1"] }), /owned by dm1 \(DM\) · in the party/);
    assert.doesNotMatch(row({ ownerIds: ["dm1"] }), /no player yet/);
    assert.match(row({ party: true, ownerIds: ["dm1", "ana"] }), /played by Ana(?!,)/, "a player who shares it plays it");
    assert.doesNotMatch(row({ ownerIds: ["dm1", "ana"] }), /dm1/, "and is the one named");
  });
});

describe("In the party on New character", () => {
  const HELP = /Players know it by this name, even before a player plays it\. Unticked, players know only its token, which starts with this name and picture\./;

  /** The form open in the Characters panel, and the ops its Create sends. */
  function form(you: On["you"] = { memberId: "dm1", role: "dm" }) {
    const scope = new RoomScope();
    const store = scope.get(characterPageSlot);
    // A static render reads a store's first state, so this one's is whatever it holds.
    Object.assign(store, { getInitialState: store.getState });
    openForm(store, { kind: "new" });
    const ops: ClientOp[] = [];
    const on: On = { you, scope, dispatch: (op) => ops.push(op) };
    const draw = () => elements(tower(), on, () => (CharactersPanel as (p: object) => never)({ close: noop, shown: true }), ["NewCharacter"]);
    /** The draft the form keeps for a remount, with changes made in it. */
    const keep = (draft: object) => {
      const fresh = { name: "", owners: you?.role === "player" ? [you.memberId] : [], party: true, size: "medium", hpMax: 10, ac: 12, walk: 30, initBonus: 0, pp: 10, image: null };
      store.setState((s) => ({ form: { ...s.form!, kept: { typed: { ...fresh, ...draft }, start: JSON.stringify(fresh) } } as never }));
    };
    const box = () => draw().find((e) => e.props.label === "In the party")?.props;
    const create = () => {
      (draw().find((e) => e.props.children === "Create")!.props.onClick as () => void)();
      const op = ops.at(-1);
      assert.ok(op?.t === "character.create");
      return op.character;
    };
    return { box, create, keep, draw };
  }

  test("a DM's form starts ticked, and makes the character in the party", () => {
    const f = form();
    assert.equal(f.box()?.checked, true);
    assert.match(String(f.box()?.help), HELP);
    f.keep({ name: "Thorn" });
    assert.equal(f.create().party, true);
  });

  test("unticked is kept over a remount, and makes it without the mark", () => {
    const f = form();
    f.keep({ name: "Thorn", party: false });
    assert.equal(f.box()?.checked, false);
    assert.equal("party" in f.create(), false);
  });

  test("a ticked player hides the box and keeps its value", () => {
    const f = form();
    f.keep({ name: "Thorn", owners: ["ana"] });
    assert.equal(f.box(), undefined);
    const made = f.create();
    assert.deepEqual([made.ownerIds, made.party], [["ana"], true], "in the party still, if that player leaves");
  });

  test("a player's own form has no box and sends no mark, which only a DM may set", () => {
    const f = form({ memberId: "ana", role: "player" });
    assert.equal(f.box(), undefined);
    f.keep({ name: "Thorn" });
    assert.equal("party" in f.create(), false);
  });
});
