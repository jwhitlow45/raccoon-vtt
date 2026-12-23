import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keys, type EntityKey } from "./keys.ts";
import { linesPastStart } from "./logRings.ts";
import type { Actor, DurationAnchor, Effect, InitEntry, RoomState, Token, Viewer } from "./model.ts";
import { allKeys, applyChanges, changedSightKeys, dependents, diffProjection, heldOf, projectEntity, projectState, projectStateForOp, stableStringify, type ProjectedState } from "./project.ts";
import type { Op } from "./protocol.ts";
import { UNNAMED_ANCHOR } from "./rules/durations.ts";
import { applyOp } from "./reducer.ts";
import { chance, character, DM, env, member, P1, P2, pick, rng, room, scene, token } from "./testutil.ts";

/*
 * Whose turn an effect's duration counts, as each reader's copy names it
 * (project.ts shownAnchor): never one that would join a token that hides its
 * name to another creature, or that names what the copy lacks.
 */

const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const ANY = { sceneId: null };
const NOBODY = UNNAMED_ANCHOR;

const counted = (anchor: DurationAnchor): Effect => ({ id: "e", key: "blessed", label: "Blessed", duration: { remaining: 1, boundary: "turnEnd", anchor } });
const HIDES: Partial<Token> = { nameHidden: true, publicName: "Hooded figure" };

type Bearer = "thorn" | "morgan" | "korvath" | "gob" | "mask";

/** A fight of Thorn, p1's, in an open token and one that hides its name, Morgan, p2's, two tokens of Korvath, the DM's own, a goblin, one that hides its name, one out of view and a lair, every row's turn had. */
function table(over: { effects?: Partial<Record<Bearer, Effect[]>>; tokens?: Record<string, Partial<Token>> } = {}): RoomState {
  const base = character("x").actor;
  const inline = { inline: base };
  const tokens = [
    token("hero", { kind: "pc", name: "Thorn", x: 1, y: 1, actor: { ref: "thorn" } }),
    token("hood", { kind: "npc", name: "Thorn", x: 2, y: 1, actor: { ref: "thorn" }, ...HIDES }),
    token("morg", { kind: "pc", name: "Morgan", x: 3, y: 1, actor: { ref: "morgan" } }),
    token("harbor", { kind: "npc", name: "Harbor master", x: 4, y: 1, actor: { ref: "korvath" } }),
    token("harbor2", { kind: "npc", name: "Dock guard", x: 5, y: 1, actor: { ref: "korvath" } }),
    token("gob", { name: "Goblin", x: 6, y: 1, actor: inline }),
    token("mask", { name: "Goblin king", x: 7, y: 1, actor: inline, ...HIDES }),
    token("away", { name: "Ogre", x: 8, y: 1, visibility: "dm" }),
  ].map((t) => ({ ...t, ...over.tokens?.[t.id] }));
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    characters: {
      thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }),
      morgan: character("morgan", { name: "Morgan", ownerIds: ["p2"] }),
      korvath: character("korvath", { name: "Korvath the Spy", ownerIds: [] }),
    },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
  });
  const started = applyOp(state, { t: "encounter.start", entries: ROWS } as Op, DM, env(1));
  assert.ok(started.ok, started.ok ? "" : started.message);
  const fought = { ...started.state, encounter: { ...started.state.encounter!, entries: started.state.encounter!.entries.map((e) => ({ ...e, hadTurn: true as const })) } };
  // Set by hand once the fight runs, so an anchor on a creature with a row stays the one the case names.
  for (const [id, effects] of Object.entries(over.effects ?? {})) {
    const held = fought.characters[id];
    const token = fought.tokens[id];
    if (held) fought.characters[id] = { ...held, actor: { ...held.actor, effects } };
    else if (token && "inline" in token.actor) fought.tokens[id] = { ...token, actor: { inline: { ...token.actor.inline, effects } } };
  }
  return fought;
}

const row = (tokenId: string, characterId?: string): InitEntry => ({ id: `r-${tokenId}`, tokenId, ...(characterId ? { characterId } : {}), value: 10 }) as InitEntry;
const ROWS = [row("hero", "thorn"), row("hood", "thorn"), row("morg", "morgan"), row("harbor", "korvath"), row("harbor2", "korvath"), row("gob"), row("mask"), row("away"), { id: "r-page", characterId: "korvath", value: 3 } as InitEntry, { id: "r-lair", label: "Lair", value: 2 } as InitEntry];

/** The anchor the viewer's copy of a token, or of a character's page, holds. */
function onToken(state: RoomState, viewer: Viewer, id: string): DurationAnchor | undefined {
  const seen = projectState(state, viewer, ANY).tokens[id]!;
  if ("inline" in seen.actor) return seen.actor.inline.effects[0]?.duration?.anchor;
  return onPage(state, viewer, seen.actor.ref);
}
const onPage = (state: RoomState, viewer: Viewer, id: string) => projectState(state, viewer, ANY).characters[id]!.actor.effects[0]?.duration?.anchor;

const ANCHORS: Record<string, DurationAnchor> = {
  hero: { tokenId: "hero" },
  hood: { tokenId: "hood" },
  morg: { tokenId: "morg" },
  harbor: { tokenId: "harbor" },
  harbor2: { tokenId: "harbor2" },
  gob: { tokenId: "gob" },
  mask: { tokenId: "mask" },
  away: { tokenId: "away" },
  gone: { tokenId: "gone" },
  thorn: { characterId: "thorn" },
  korvath: { characterId: "korvath" },
  "r-hero": { entryId: "r-hero" },
  "r-hood": { entryId: "r-hood" },
  "r-morg": { entryId: "r-morg" },
  "r-harbor": { entryId: "r-harbor" },
  "r-harbor2": { entryId: "r-harbor2" },
  "r-gob": { entryId: "r-gob" },
  "r-mask": { entryId: "r-mask" },
  "r-away": { entryId: "r-away" },
  "r-page": { entryId: "r-page" },
  "r-lair": { entryId: "r-lair" },
  "r-gone": { entryId: "r-gone" },
};
/** What each anchor reads as: those named read as stored, and every other names nobody. */
function reads(read: (anchor: DurationAnchor) => DurationAnchor | undefined, stored: readonly string[], as: Record<string, DurationAnchor> = {}): void {
  for (const [what, anchor] of Object.entries(ANCHORS)) assert.deepEqual(read(anchor), as[what] ?? (stored.includes(what) ? anchor : NOBODY), what);
}

describe("whose turn an effect counts, by who reads it", () => {
  const at = (bearer: Bearer) => (anchor: DurationAnchor) => table({ effects: { [bearer]: [counted(anchor)] } });
  const OPEN = ["hero", "morg", "harbor", "harbor2", "gob", "thorn", "r-hero", "r-morg", "r-harbor", "r-harbor2", "r-gob", "r-lair"];

  test("on a goblin: every creature that shows its name, and none that hides it", () => {
    for (const viewer of [P2, TV]) reads((a) => onToken(at("gob")(a), viewer, "gob"), OPEN);
    // Thorn's player reads the hooded one's turn too, which is their own creature's, and no other that hides its name.
    reads((a) => onToken(at("gob")(a), P1, "gob"), [...OPEN, "hood", "r-hood"]);
  });

  test("on a creature that hides its name: its own turn alone, and the reader's own creature's", () => {
    reads((a) => onToken(at("mask")(a), TV, "mask"), ["mask", "r-mask"]);
    reads((a) => onToken(at("mask")(a), P2, "mask"), ["mask", "r-mask", "morg", "r-morg"]);
    reads((a) => onToken(at("mask")(a), P1, "mask"), ["mask", "r-mask", "hero", "hood", "thorn", "r-hero", "r-hood"]);
  });

  test("on a token that hides its name and plays one of the party's: never the character's row, page or other token", () => {
    reads((a) => onToken(at("thorn")(a), TV, "hood"), ["hood", "r-hood"]);
    reads((a) => onToken(at("thorn")(a), P2, "hood"), ["hood", "r-hood", "morg", "r-morg"]);
  });

  test("on the character's page and its open token: every creature that shows its name", () => {
    for (const read of [onPage, onToken] as const) {
      const id = read === onPage ? "thorn" : "hero";
      reads((a) => read(at("thorn")(a), P2, id), OPEN);
      reads((a) => read(at("thorn")(a), P1, id), [...OPEN, "hood", "r-hood"]);
    }
  });

  test("on an open token of the DM's own: its page is the token itself, and another token of the character is another creature that names nobody", () => {
    const less = OPEN.filter((a) => !a.endsWith("harbor2"));
    for (const viewer of [P1, P2, TV]) {
      const stored = viewer === P1 ? [...less, "hood", "r-hood"] : less;
      reads((a) => onToken(at("korvath")(a), viewer, "harbor"), stored, { korvath: { tokenId: "harbor" } });
    }
    assert.deepEqual(onToken(at("korvath")({ characterId: "korvath" }), P2, "harbor2"), { tokenId: "harbor2" });
    assert.deepEqual(onToken(at("korvath")({ tokenId: "harbor" }), P2, "harbor2"), NOBODY);
  });

  test("on one of the DM's own that hides its name: its page is the token itself there too, as on a creature with an actor of its own", () => {
    const hooded = (anchor: DurationAnchor) => table({ tokens: { harbor: { ...HIDES } }, effects: { korvath: [counted(anchor)] } });
    reads((a) => onToken(hooded(a), TV, "harbor"), ["harbor", "r-harbor"], { korvath: { tokenId: "harbor" } });
    reads((a) => onToken(hooded(a), P2, "harbor"), ["harbor", "r-harbor", "morg", "r-morg"], { korvath: { tokenId: "harbor" } });
    assert.deepEqual(onToken(hooded({ characterId: "korvath" }), TV, "harbor2"), { tokenId: "harbor2" }, "and its other token's is that one");
  });

  test("a borrower of one of the DM's own reads its turns as stored", () => {
    for (const anchor of ["harbor", "korvath", "r-harbor"]) {
      const state = table({ tokens: { harbor: { ownerIds: ["p1"] } }, effects: { gob: [counted(ANCHORS[anchor]!)] } });
      assert.deepEqual(onToken(state, P1, "gob"), ANCHORS[anchor], anchor);
    }
  });

  test("a row the order has not shown yet names nobody, but to whoever plays it", () => {
    const state = at("gob")({ entryId: "r-gob" });
    state.meta.settings.playersSeeOrder = "party";
    state.encounter = { ...state.encounter!, entries: state.encounter!.entries.map(({ hadTurn: _had, ...e }) => e) };
    assert.deepEqual(onToken(state, P2, "gob"), NOBODY);
    assert.deepEqual(onToken({ ...state, tokens: { ...state.tokens, gob: { ...state.tokens.gob!, ownerIds: ["p2"] } } }, P2, "gob"), { entryId: "r-gob" });
  });

  test("the DM's copy, and what an op of an older change format reads, keep it as stored", () => {
    for (const anchor of Object.values(ANCHORS)) {
      const state = at("mask")(anchor);
      for (const [viewer, opts] of [[DM, { sceneId: "s1" }], [P2, ANY]] as const) {
        const seen = viewer === DM ? projectState(state, viewer, opts) : projectStateForOp(state, viewer, opts, { opVersion: 73 });
        assert.deepEqual((seen.tokens.mask!.actor as { inline: Actor }).inline.effects[0]!.duration!.anchor, anchor);
      }
    }
  });
});

describe("what is sent again follows whose turn it is and who may know it", () => {
  const VIEWERS = [P1, P2, TV];
  type Held = { viewer: Viewer; view: ProjectedState; held: ReturnType<typeof heldOf> };
  const start = (state: RoomState): Held[] => VIEWERS.map((viewer) => ({ viewer, view: projectState(state, viewer, ANY), held: heldOf(projectState(state, viewer, ANY)) }));

  /** One op, each viewer's copy patched by the keys the fan-out picks, beside a fresh one. */
  function step(before: RoomState, op: Op, seq: number, conns: Held[], where: string): RoomState {
    const result = applyOp(before, op, DM, env(seq));
    if (!result.ok) return before;
    const after = result.state;
    const changed = [...result.touched, ...changedSightKeys(before, after, ["s1"])];
    const candidates = new Set<EntityKey>(result.global ? [...allKeys(before), ...allKeys(after)] : [...changed, ...dependents(before, changed, after), ...dependents(after, changed, before), ...linesPastStart(before, after, VIEWERS).map((id) => keys.log(id))]);
    for (const c of conns) {
      const diff = diffProjection(c.held, new Map([...candidates].map((key) => [key, projectEntity(key, after, c.viewer, ANY)])));
      c.held = diff.held;
      c.view = applyChanges(c.view, diff.changes);
      const fresh = projectState(after, c.viewer, ANY);
      if (stableStringify(c.view) !== stableStringify(fresh)) assert.deepEqual(JSON.parse(JSON.stringify(c.view)), JSON.parse(JSON.stringify(fresh)), `${where}: ${c.viewer.memberId} misses a change`);
    }
    return after;
  }

  test("by name: hiding a creature's name, taking it out of view, ending its fight and deleting it, for whoever bears its effect", () => {
    for (const anchor of ["gob", "hero", "r-gob", "r-hero", "thorn"]) {
      const state = table({ effects: { morgan: [counted(ANCHORS[anchor]!)], mask: [counted({ tokenId: "mask" })] } });
      const id = anchor === "thorn" ? "hero" : anchor.replace("r-", "");
      const ops: Op[][] = [
        [{ t: "token.update", tokenId: id, patch: { nameHidden: true } }, { t: "token.update", tokenId: id, patch: { nameHidden: false } }],
        [{ t: "token.update", tokenId: id, patch: { visibility: "dm" } }, { t: "token.update", tokenId: id, patch: { visibility: "all" } }],
        [{ t: "encounter.update", entryId: `r-${id}`, patch: { hidden: true } }],
        [{ t: "encounter.remove", entryIds: [`r-${id}`] }],
        [{ t: "encounter.end" }],
        [{ t: "token.delete", tokenId: id }],
      ];
      for (const run of ops) {
        const conns = start(state);
        const last = run.reduce((s, op, i) => step(s, op, i + 2, conns, `${anchor}, ${op.t}`), state);
        assert.notEqual(last, state, `${anchor}: ${run[0]!.t} was refused`);
      }
    }
  });

  test("by name: the last token through which a player plays the character an effect counts comes, goes and is taken back", () => {
    for (const anchor of [{ characterId: "korvath" }, { entryId: "r-page" }] as const) {
      const state = table({ effects: { morgan: [counted(anchor)] }, tokens: { harbor: { ownerIds: ["p1"] } } });
      state.encounter!.entries.push({ ...state.encounter!.entries[0]!, id: "r-page", tokenId: undefined, characterId: "korvath" } as never);
      const anchorOf = (view: ProjectedState) => view.characters.morgan!.actor.effects[0]!.duration!.anchor;
      const conns = start(state);
      assert.deepEqual(anchorOf(conns[0]!.view), anchor, "p1 plays it");
      const runs: Op[] = [
        { t: "token.delete", tokenId: "harbor" },
        { t: "token.create", token: { ...state.tokens.harbor!, id: "again" } as never },
        { t: "token.update", tokenId: "again", patch: { ownerIds: [] } },
      ];
      let now = state;
      for (const [i, op] of runs.entries()) {
        const next = step(now, op, i + 2, conns, `${JSON.stringify(anchor)}, ${op.t}`);
        assert.notEqual(next, now, `${op.t} was refused`);
        now = next;
        assert.deepEqual(anchorOf(conns[0]!.view), i === 1 ? anchor : NOBODY, op.t);
      }
    }
  });

  test("over random work on names, views, rows, marks and effects", () => {
    let applied = 0;
    let neutral = 0;
    let named = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const anchors = Object.values(ANCHORS);
      const effects = (["thorn", "morgan", "korvath", "gob", "mask"] as const).map((id) => [id, chance(r, 0.7) ? [counted(pick(r, anchors))] : []]);
      let state = table({ effects: Object.fromEntries(effects) });
      state.scenes.s1 = scene("s1", { fogEnabled: chance(r, 0.3) });
      state.meta.settings.playersSeeOrder = pick(r, ["all", "allies", "party"] as const);
      const conns = start(state);
      const tokenIds = Object.keys(state.tokens);
      const ops: (() => Op)[] = [
        () => ({ t: "token.update", tokenId: pick(r, tokenIds), patch: { nameHidden: chance(r, 0.5) } }),
        () => ({ t: "token.update", tokenId: pick(r, tokenIds), patch: { visibility: chance(r, 0.5) ? "dm" : "all" } }),
        () => ({ t: "token.update", tokenId: pick(r, tokenIds), patch: { ownerIds: chance(r, 0.5) ? ["p2"] : [] } }),
        () => ({ t: "character.update", characterId: pick(r, ["thorn", "morgan", "korvath"]), patch: { party: chance(r, 0.5) } }),
        () => ({ t: "encounter.next" }),
        () => ({ t: "encounter.update", entryId: pick(r, ROWS).id, patch: { hidden: chance(r, 0.5) } }),
        () => ({ t: "encounter.remove", entryIds: [pick(r, ROWS).id] }),
        () => ({ t: "encounter.add", entries: [pick(r, ROWS)] as never }),
        () => ({ t: "fog.live", sceneId: "s1", ops: [{ id: `f${seed}-${state.log.length}`, mode: chance(r, 0.7) ? "reveal" : "hide", shape: { kind: "rect", x: Math.floor(r() * 6), y: 0, w: 3, h: 3 } }] }),
        () => ({ t: "token.delete", tokenId: pick(r, tokenIds) }),
        () => ({ t: "actor.effect.add", target: { tokenId: pick(r, tokenIds) }, effect: { id: `n${seed}-${r()}`, key: "frightened", duration: { mode: "turnEnd", of: { tokenId: pick(r, tokenIds) } } } }),
      ];
      for (let i = 0; i < 14; i++) {
        const next = step(state, pick(r, ops)(), 10 + i, conns, `seed ${seed} step ${i}`);
        applied += next === state ? 0 : 1;
        state = next;
        for (const e of Object.values(conns[1]!.view.tokens).flatMap((t) => ("inline" in t.actor ? t.actor.inline.effects : []))) {
          if (!e.duration) continue;
          if (stableStringify(e.duration.anchor) === stableStringify(NOBODY)) neutral++;
          else named++;
        }
      }
    }
    assert.ok(applied > 1000 && neutral > 300 && named > 300, `${applied} applied, ${neutral} name nobody, ${named} name someone`);
  });
});
