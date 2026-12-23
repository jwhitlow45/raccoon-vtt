import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { DiceRoll, LogEntry, RoomState, Token, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, numbered, P1, room, token } from "#shared/testutil.ts";
import { labelsOf } from "../../state/labels.ts";
import type { ApplyYou } from "./targets.ts";

// A server render runs no layout effect, so against.ts hands its own over, to be run once a draw is done.
const effectsKey = Symbol.for("attack-line-effects");
let effects: (() => void)[] = [];
(globalThis as Record<symbol, unknown>)[effectsKey] = (run: () => void) => void effects.push(run);
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith("/dice/against.ts")) return result;
  const source = Buffer.from(result.source as Uint8Array).toString();
  const replaced = source.replace("useLayoutEffect(() =>", 'globalThis[Symbol.for("attack-line-effects")](() =>');
  assert.notEqual(source, replaced);
  return { ...result, source: replaced };
} });

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { againstTargets, attackLine, attackSlot, DM_DECIDES, drawn, useAttackLine } = await import("./against.ts");

/*
 * What an attack roll means (docs/design/design-v1-roll-clarity.md A2): the DM
 * reads it against the enemies near the attacker, worked out on the DM's
 * device alone, and a player reads the same words whatever the AC is.
 */

const dm: ApplyYou = { role: "dm", memberId: "dm1" };
const pat: ApplyYou = { role: "player", memberId: "p1" };
const NB = "\u00a0";

/** Skeleton 1 at 5,5 beside another, the party to its east with their ACs, Wren without one. */
function table(change: (tokens: Record<string, Token>, characters: RoomState["characters"]) => void = () => {}): RoomState {
  const pc = (id: string, name: string, x: number): Token => token(id, { kind: "pc", name, x, y: 5, disposition: "ally", actor: { ref: `c-${id}` } });
  const sheet = (id: string, name: string, ac: number, ownerIds: string[]) => character(`c-${id}`, { name, ownerIds, actor: actor({ ac }) });
  const characters = {
    "c-morgan": sheet("morgan", "Morgan", 15, ["p1"]),
    "c-thistle": sheet("thistle", "Thistle", 12, ["p2"]),
    "c-bree": sheet("bree", "Bree", 16, []),
    "c-wren": sheet("wren", "Wren", 0, []),
  };
  const tokens: Record<string, Token> = {
    s1: token("s1", { name: "Skeleton", number: 1, x: 5, y: 5, disposition: "hostile", actor: { inline: actor({ ac: 14 }) } }),
    s2: token("s2", { name: "Skeleton", number: 2, x: 5, y: 6, disposition: "hostile", actor: { inline: actor({ ac: 14 }) } }),
    morgan: pc("morgan", "Morgan", 6),
    thistle: pc("thistle", "Thistle", 8),
    bree: pc("bree", "Bree", 10),
    wren: pc("wren", "Wren", 12),
  };
  change(tokens, characters);
  return numbered(room({ characters, tokens }));
}

const roll = (face: number, more: Partial<DiceRoll> = {}): DiceRoll => ({ formula: "1d20+4", faces: [face], total: face + 4, label: "Shortsword", tokenId: "s1", ...more });
const attack = (r: DiceRoll): LogEntry[] => [{ id: "12:0", at: "2026-12-22T20:00:00.000Z", kind: "event", data: { type: "dice", tag: "a", by: "dm1", to: "dm", rolls: [r] } } as never];

function listed(view: RoomState, you: ApplyYou = dm, r = roll(9), sceneId: string | null = "s1"): readonly string[] {
  return againstTargets(view, you, labelsOf({ view } as never), sceneId, attack(r));
}

function words(view: RoomState, input: { surface?: "card" | "newest"; role?: "dm" | "player"; roll?: DiceRoll; targets?: readonly string[] } = {}): string | null {
  const r = input.roll ?? roll(9);
  return attackLine({ surface: input.surface ?? "card", role: input.role ?? "dm", roll: r, targets: input.targets ?? listed(view), view, labels: labelsOf({ view } as never) });
}

describe("whom a DM's attack is read against", () => {
  test("the attacker's enemies nearest first, those with an AC, never the attacker's own side", () => {
    assert.deepEqual(listed(table()), ["morgan", "thistle", "bree"], "Wren has no AC and Skeleton 2 is no enemy");
  });

  test("only among the four its damage would be offered to", () => {
    const five = table((tokens, characters) => {
      for (const [i, id] of ["ash", "lee"].entries()) {
        characters[`c-${id}`] = character(`c-${id}`, { name: id, ownerIds: [], actor: actor({ ac: 13 }) });
        tokens[id] = token(id, { kind: "pc", name: id, x: 14 + i, y: 5, disposition: "ally", actor: { ref: `c-${id}` } });
      }
    });
    assert.deepEqual(listed(five), ["morgan", "thistle", "bree"], "Wren takes the fourth place without an AC, and nobody further off moves up");
  });

  test("a character's own attack lists its enemies, from the token it stands by here", () => {
    const got = listed(table(), dm, roll(9, { tokenId: undefined, characterId: "c-morgan" }));
    assert.deepEqual(got, ["s1", "s2"]);
  });

  test("a neutral attacker lists every ranked creature with an AC, and a neutral creature is nobody's enemy", () => {
    const neutral = table((tokens) => void (tokens.s1 = { ...tokens.s1!, disposition: "neutral" }));
    assert.deepEqual([...listed(neutral)].sort(), ["bree", "morgan", "s2", "thistle"]);
    const bystander = table((tokens) => void (tokens.morgan = { ...tokens.morgan!, disposition: "neutral" }));
    assert.deepEqual(listed(bystander), ["thistle", "bree"]);
  });

  test("nobody for a player, whatever their device holds", () => {
    assert.deepEqual(listed(table(), pat), []);
    assert.deepEqual(listed(table(), pat, roll(9, { tokenId: undefined, characterId: "c-morgan" })), []);
  });

  test("nobody for an attacker off the scene shown, for a roll of no creature, and with no scene shown", () => {
    const away = table((tokens) => void (tokens.s1 = { ...tokens.s1!, sceneId: "s2" }));
    assert.deepEqual(listed(away), []);
    assert.deepEqual(listed(table(), dm, roll(9, { tokenId: undefined })), []);
    assert.deepEqual(listed(table(), dm, roll(9), null), []);
  });
});

describe("the DM's line", () => {
  test("each creature's AC and what the total does against it, in one sentence", () => {
    assert.equal(words(table()), `Against Morgan (AC${NB}15):${NB}miss, Thistle (AC${NB}12):${NB}hit, Bree (AC${NB}16):${NB}miss.`);
    assert.equal(words(table(), { roll: roll(11) }), `Against Morgan (AC${NB}15):${NB}hit, Thistle (AC${NB}12):${NB}hit, Bree (AC${NB}16):${NB}miss.`, "a total equal to the AC hits");
  });

  test("the list stays as creatures move, and names and ACs are those of now", () => {
    const first = listed(table());
    const later = table((tokens, characters) => {
      tokens.thistle = { ...tokens.thistle!, x: 40, y: 30 };
      tokens.wren = { ...tokens.wren!, x: 5, y: 4 };
      characters["c-wren"] = { ...characters["c-wren"]!, actor: actor({ ac: 10 }) };
      characters["c-thistle"] = { ...characters["c-thistle"]!, actor: actor({ ac: 17 }) };
    });
    assert.equal(words(later, { targets: first }), `Against Morgan (AC${NB}15):${NB}miss, Thistle (AC${NB}17):${NB}miss, Bree (AC${NB}16):${NB}miss.`);
  });

  test("a creature leaves it with its token, and with nobody left there is no line", () => {
    const first = listed(table());
    const gone = table((tokens) => void delete tokens.morgan);
    assert.equal(words(gone, { targets: first }), `Against Thistle (AC${NB}12):${NB}hit, Bree (AC${NB}16):${NB}miss.`);
    assert.equal(words(table(), { targets: ["gone"] }), null);
    assert.equal(words(table(), { targets: [] }), null);
  });
});

describe("a die that decides", () => {
  const crit = roll(20);
  const wide = roll(19, { critOn: 19 });
  const one = roll(1);
  test("gets no comparison, whoever is listed: the card already says it, and the newest roll's line says it", () => {
    for (const role of ["dm", "player"] as const) {
      for (const [r, said] of [[crit, "Critical Hit."], [wide, "Critical Hit."], [one, "A miss."]] as const) {
        assert.equal(words(table(), { role, roll: r }), null);
        assert.equal(words(table(), { role, roll: r, surface: "newest" }), said);
        assert.equal(words(table(), { role, roll: r, surface: "newest", targets: [] }), said);
      }
    }
  });

  test("is the die Advantage or Disadvantage kept, not the one it dropped", () => {
    const kept = { formula: "2d20kl1+4", faces: [20, 9], total: 13, mode: "dis" as const };
    assert.match(words(table(), { roll: roll(9, kept) }) ?? "", /^Against Morgan/);
    assert.equal(words(table(), { surface: "newest", roll: roll(9, { formula: "2d20kl1+4", faces: [20, 1], total: 5, mode: "dis" }) }), "A miss.");
  });

  test("a 19 without a wider critical range is compared as any other", () => {
    assert.match(words(table(), { roll: roll(19) }) ?? "", /^Against Morgan \(AC\u00a015\):\u00a0hit/);
  });
});

test("a player reads the same words whether their device knows an AC near them or none at all", () => {
  const view = projectState(table(), P1 as Viewer, { sceneId: "s1" }) as unknown as RoomState;
  const held = roll(9);
  for (const surface of ["card", "newest"] as const) {
    for (const targets of [[], ["morgan"], ["s1", "s2"]]) assert.equal(words(view, { surface, role: "player", roll: held, targets }), DM_DECIDES);
    assert.equal(words(table((tokens) => { for (const id of Object.keys(tokens)) delete tokens[id]; }), { surface, role: "player", targets: [] }), DM_DECIDES);
  }
});

describe("what one attack keeps from its first draw", () => {
  test("the first list and the first words, without the unbroken spaces, however the line reads later", () => {
    const first = drawn(undefined, ["morgan"], `Against Morgan (AC${NB}15):${NB}miss.`);
    assert.deepEqual(first, { tokens: ["morgan"], said: "Against Morgan (AC 15): miss." });
    assert.equal(drawn(first, ["morgan"], `Against Morgan (AC${NB}20):${NB}miss.`), first, "a changed AC is shown and never said again");
    assert.equal(drawn(first, ["thistle", "morgan"], "Against Thistle."), first, "a later ranking changes nothing");
  });

  test("a list first drawn empty takes the first creatures that come, and says nothing then", () => {
    const empty = drawn(undefined, [], null);
    assert.deepEqual(empty, { tokens: [], said: "" });
    assert.equal(drawn(empty, [], null), empty);
    const listedLater = drawn(empty, ["morgan"], "Against Morgan.");
    assert.deepEqual(listedLater, { tokens: ["morgan"], said: "" });
    assert.equal(drawn(listedLater, ["thistle"], "Against Thistle."), listedLater);
  });

  test("belongs to one Room page, so a view as a player keeps none of the DM's", () => {
    const [page, preview] = [new RoomScope(), new RoomScope()];
    page.get(attackSlot).setState({ "12:0": { tokens: ["morgan"], said: "x" } });
    assert.deepEqual(preview.get(attackSlot).getState(), {});
  });
});

test("the lines name creatures as the DM's map labels them", () => {
  const got = words(table(), { roll: roll(9, { tokenId: undefined, characterId: "c-morgan" }), targets: ["s1", "s2"] });
  assert.equal(got, `Against Skeleton 1 (AC${NB}14):${NB}miss, Skeleton 2 (AC${NB}14):${NB}miss.`);
});

describe("an attack drawn again and again on one page", () => {
  const LINES = attack(roll(9));

  /** Draws the line on a page as the room stands, its effect run after, as a browser would. */
  function draw(scope: InstanceType<typeof RoomScope>, view: RoomState, o: { surface?: "card" | "newest"; you?: ApplyYou; lines?: readonly LogEntry[] | null } = {}): { line: string | null; said: string } {
    const store = createStore(() => ({ view, roomId: "r1", you: o.you ?? dm, sceneId: "s1" }));
    // A server render reads a store's first state.
    const kept = scope.get(attackSlot);
    kept.getInitialState = kept.getState;
    let got: { line: string | null; said: string } | undefined;
    function Probe() {
      got = useAttackLine(o.surface ?? "card", o.lines === undefined ? LINES : o.lines);
      return null;
    }
    effects = [];
    renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Probe) }) }));
    for (const run of effects) run();
    return got!;
  }

  test("keeps its creatures and its spoken words, whatever moves or changes, on the card and the newest roll alike", () => {
    const scope = new RoomScope();
    const first = draw(scope, table());
    assert.equal(first.line, `Against Morgan (AC${NB}15):${NB}miss, Thistle (AC${NB}12):${NB}hit, Bree (AC${NB}16):${NB}miss.`);
    assert.equal(first.said, "Against Morgan (AC 15): miss, Thistle (AC 12): hit, Bree (AC 16): miss.");
    // Morgan walks off, a new enemy stands beside the attacker, and Thistle casts Shield.
    const later = table((tokens, characters) => {
      tokens.morgan = { ...tokens.morgan!, x: 60 };
      characters["c-ash"] = character("c-ash", { name: "Ash", ownerIds: [], actor: actor({ ac: 11 }) });
      tokens.ash = token("ash", { kind: "pc", name: "Ash", x: 4, y: 5, disposition: "ally", actor: { ref: "c-ash" } });
      characters["c-thistle"] = { ...characters["c-thistle"]!, actor: actor({ ac: 17 }) };
    });
    assert.deepEqual(listed(later)[0], "ash", "a ranking of now would lead with Ash");
    for (const surface of ["card", "newest"] as const) {
      const again = draw(scope, later, { surface });
      assert.equal(again.line, `Against Morgan (AC${NB}15):${NB}miss, Thistle (AC${NB}17):${NB}miss, Bree (AC${NB}16):${NB}miss.`);
      assert.equal(again.said, first.said, "shown, and not said again");
    }
  });

  test("first drawn with nobody near, it lists who comes and says nothing then", () => {
    const scope = new RoomScope();
    const alone = table((tokens) => { for (const id of ["morgan", "thistle", "bree"]) delete tokens[id]; });
    assert.deepEqual(draw(scope, alone), { line: null, said: "" });
    const came = draw(scope, table());
    assert.match(came.line ?? "", /^Against Morgan/);
    assert.equal(came.said, "");
    assert.equal(draw(scope, table()).said, "");
  });

  test("another attack lists who is near it now", () => {
    const scope = new RoomScope();
    draw(scope, table());
    const gone = table((tokens) => void delete tokens.morgan);
    const second = attack(roll(9)).map((line) => ({ ...line, id: "15:0" }));
    assert.equal(draw(scope, gone, { lines: second }).line, `Against Thistle (AC${NB}12):${NB}hit, Bree (AC${NB}16):${NB}miss.`);
  });

  test("a die that decides keeps nothing, so the newest roll still says what the card left out", () => {
    const scope = new RoomScope();
    const crit = attack(roll(20));
    assert.deepEqual(draw(scope, table(), { lines: crit }), { line: null, said: "" });
    assert.deepEqual(draw(scope, table(), { lines: crit, surface: "newest" }), { line: "Critical Hit.", said: "Critical Hit." });
    assert.deepEqual(scope.get(attackSlot).getState(), {});
  });

  test("a player's says the DM decides, and a roll that is no attack or has not landed says nothing", () => {
    const scope = new RoomScope();
    assert.deepEqual(draw(scope, table(), { you: pat }), { line: DM_DECIDES, said: DM_DECIDES });
    assert.deepEqual(scope.get(attackSlot).getState(), {});
    assert.deepEqual(draw(scope, table(), { lines: null }), { line: null, said: "" });
    assert.deepEqual(draw(scope, table(), { lines: [] }), { line: null, said: "" });
  });
});
