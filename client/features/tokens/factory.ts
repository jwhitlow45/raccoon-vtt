import { SIZE_CELLS, type Actor, type BuildChunk, type Character, type CompanionBlock, type CreatureSize, type ImageRef, type RoomState, type Token, type TokenKind } from "#shared/model.ts";
import { givesMoreThanWords, hpSettingIdle } from "#shared/dmCharacters.ts";
import { partysCharacter, playedCharacter } from "#shared/players.ts";
import type { CharacterInput, TokenInput } from "#shared/protocol.ts";
import { occupiedHexes, placedOnHex, sizeCategory, type PlacedToken } from "#shared/rules/footprint.ts";
import { standsInScene } from "#shared/rules/sceneEdge.ts";
import type { Grid } from "#shared/rules/grid.ts";
import { hexInScene, hexKey, referenceHex, snapAnchor, type Hex, type HexGrid } from "#shared/rules/hex.ts";
import { monsterActor, type StatBlockMonster } from "#shared/srd/monsters.ts";
import { footprint, hexRing } from "../../lib/scene.ts";
import { landedElevation } from "#shared/rules/movement.ts";
import { copyImage } from "#shared/imageRef.ts";

/**
 * Builds the `token.create` and `character.create` inputs for every way the
 * DM adds a creature (features sections 5 and 15): a blank token, a
 * character's token, monsters from the browser (SRD or the room's own),
 * and a duplicate. Each returns exactly the strict protocol shape, so a
 * view-only field (a rev, the projection's `aboveFog`) can never make the
 * op invalid.
 *
 * Numbers for duplicates ("Goblin 2") are left to the reducer, which counts
 * every sibling on the scene (shared/reducer/tokens.ts).
 */

export type Point = { x: number; y: number };
export type Bounds = { w: number; h: number };
type Footprint = { w: number; h: number };

export function blankActor(patch: Partial<Actor> = {}): Actor {
  return {
    hp: { cur: 10, max: 10, temp: 0 },
    life: "alive",
    ac: 10,
    speeds: { walk: 30 },
    initBonus: 0,
    passivePerception: 10,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
    ...patch,
  };
}

const BLANK_NAMES: Record<TokenKind, string> = { pc: "Hero", npc: "NPC", monster: "Monster", object: "Object" };

export function blankToken(input: { id: string; sceneId: string; kind: TokenKind; at: Point }): TokenInput {
  return {
    id: input.id,
    sceneId: input.sceneId,
    kind: input.kind,
    name: BLANK_NAMES[input.kind],
    size: "medium",
    x: input.at.x,
    y: input.at.y,
    hpVisibility: input.kind === "object" ? "hidden" : input.kind === "pc" ? "exact" : "label",
    actor: { inline: blankActor() },
  };
}

export type MonsterDrop = {
  /** The DM's typed HP, or null for the stat block's average. */
  hp: number | null;
  hidden: boolean;
  inLair: boolean;
};

/**
 * A token for one monster, SRD or the room's own: average or typed HP, its
 * stats, hostile, hidden when the DM asks, and the monster's default image
 * when it has one: the DM's, or an SRD monster's shipped icon
 * (client/features/monsters/images.ts).
 *
 * `monsterId` links a room monster's token to the stat block it came from,
 * as an SRD monster's keeps its `srdId`, so the DM reads the full block on
 * the token (docs/design/design-v1-dm-tools.md 3.6).
 *
 * In its lair reaches the token only for a block with a lair: a saved line
 * ticked before its block lost its lair places a creature its row's switch
 * would never offer In lair for.
 */
export function monsterToken(
  m: StatBlockMonster,
  drop: MonsterDrop,
  input: { id: string; sceneId: string; at: Point; image?: ImageRef; monsterId?: string },
): TokenInput {
  const hp = drop.hp === null ? undefined : Math.max(1, Math.min(100_000, Math.floor(drop.hp)));
  const actor = monsterActor(m, { ...(hp !== undefined ? { hp } : {}), inLair: drop.inLair && blockHasLair(m) });
  if (input.monsterId !== undefined) actor.monsterId = input.monsterId;
  const token: TokenInput = {
    id: input.id,
    sceneId: input.sceneId,
    kind: "monster",
    name: m.name,
    size: m.size,
    x: input.at.x,
    y: input.at.y,
    disposition: "hostile",
    visibility: drop.hidden ? "dm" : "all",
    hpVisibility: "label",
    actor: { inline: actor },
  };
  if (input.image) token.image = copyImage(input.image);
  return token;
}

/** Whether the stat block has different numbers in its lair: lair counts or lair XP. */
export function hasLairValues(m: StatBlockMonster): boolean {
  return m.xpInLair !== undefined || m.legendaryActions?.usesInLair !== undefined || m.legendaryResistance?.usesInLair !== undefined;
}

/** An older block's "Lair Actions" heading or entry, which the stat block editor keeps as text (monsters/parse.ts). */
const LAIR_ACTIONS = /^(?:\*\*)?Lair Actions\b/im;

/**
 * Whether a stat block has a lair: lair counts or XP (hasLairValues), or
 * lair actions. A tracker row, the Monsters filter's Has a lair, the
 * Monsters place card and a saved encounter's line all read it, so a block
 * with lair actions alone has a lair on each.
 */
export function blockHasLair(m: StatBlockMonster): boolean {
  return hasLairValues(m) || LAIR_ACTIONS.test(m.statBlock);
}

/**
 * The help under In its lair on the Monsters place card and a saved
 * encounter's line, or null for a block with no lair. The token keeps the
 * tick (`Actor.inLair`), so a block with lair actions alone joins a fight
 * with In lair on however it joins, which its counts alone could not say.
 */
export function lairHelp(m: StatBlockMonster): string | null {
  if (hasLairValues(m)) return "Uses the lair's legendary uses and XP.";
  return blockHasLair(m) ? "Joins a fight with In lair on, a reminder that its lair acts." : null;
}

/**
 * A token that points at a character, so HP and conditions follow the PC across scenes (design section 6).
 *
 * A character that is not the party's reads to players as any creature, so
 * its token starts as one: an NPC, with its HP in words until the DM picks
 * more. A party member's HP follows the party's setting either way.
 *
 * Another DM may change whose the character is before the op arrives, so it
 * names no HP setting and not who sees it, which the server then gives by
 * the room as it stands (shared/reducer/tokens.ts tokenCreate,
 * shared/players.ts placedToken), and an NPC's kind goes by the character.
 */
export function characterToken(
  view: Pick<RoomState, "members">,
  c: Pick<Character, "id" | "name" | "size" | "defaultImage" | "ownerIds" | "party">,
  input: { id: string; sceneId: string; at: Point },
): TokenInput {
  const partys = partysCharacter(view, c);
  const token: TokenInput = {
    id: input.id,
    sceneId: input.sceneId,
    kind: partys ? "pc" : "npc",
    name: c.name,
    size: c.size,
    x: input.at.x,
    y: input.at.y,
    disposition: "ally",
    actor: { ref: c.id },
  };
  if (!partys) token.kindFollows = true;
  if (c.defaultImage) token.image = c.defaultImage;
  return token;
}

export function newCharacter(input: {
  id: string;
  name: string;
  ownerIds: string[];
  size: CreatureSize;
  /** Left out, the character has none, as a level is never guessed. */
  level?: number;
  hpMax: number;
  ac: number;
  walk: number;
  initBonus: number;
  passivePerception: number;
  defaultImage?: Character["defaultImage"];
  /** In the party before a player plays it, which only a DM may ask for. */
  party?: boolean;
}): CharacterInput {
  const hp = Math.max(0, Math.min(100_000, Math.floor(input.hpMax)));
  const character: CharacterInput = {
    id: input.id,
    name: input.name,
    size: input.size,
    ownerIds: input.ownerIds,
    actor: blankActor({
      hp: { cur: hp, max: hp, temp: 0 },
      ac: input.ac,
      speeds: { walk: input.walk },
      initBonus: input.initBonus,
      passivePerception: input.passivePerception,
    }),
  };
  if (input.level !== undefined) character.level = input.level;
  if (input.defaultImage) character.defaultImage = input.defaultImage;
  if (input.party) character.party = true;
  return character;
}

/**
 * A copy of a token, as a fresh creature: full HP, no effects, no death
 * saves, legendary uses refilled. Duplicating is how the DM adds another of
 * the same monster, not a way to clone a wounded one. A PC's copy points at
 * the same character, so it shares that character's HP. The copy takes a
 * number when the party first sees it beside another of its name.
 *
 * The copy lands where it goes as its original would if dropped there
 * (shared/rules/movement.ts landedElevation): a copy of a creature on the ground
 * stands on the ground there, the floor or a platform, a flier's copy flies
 * at its height or the ground there, whichever is higher, and a burrower's
 * keeps its depth.
 */
export function duplicateToken(
  source: Token,
  input: { id: string; at: Point; room: Pick<RoomState, "members" | "characters">; chunks: Readonly<Record<string, BuildChunk>>; blocks?: Readonly<Record<string, CompanionBlock | undefined>> },
): TokenInput {
  const copy: TokenInput = {
    id: input.id,
    sceneId: source.sceneId,
    kind: source.kind,
    name: source.name,
    nameHidden: source.nameHidden ?? false,
    size: source.size,
    x: input.at.x,
    y: input.at.y,
    elevation: landedElevation(input.chunks, source, input.at),
    rotation: source.rotation ?? 0,
    disposition: source.disposition,
    fogExempt: source.fogExempt ?? false,
    locked: source.locked ?? false,
    layer: source.layer,
    ownerIds: [...(source.ownerIds ?? [])],
    actor: "ref" in source.actor ? { ref: source.actor.ref } : { inline: freshActor(source.actor.inline, input.blocks) },
  };
  const visibility = source.visibility ?? "all";
  const character = playedCharacter(input.room, source);
  // An open token of the party's character is no pick of the DM's, and the page may be behind, so the op leaves it to the
  // server (shared/players.ts placedToken). One the page shows open while the DM keeps its character was opened on purpose.
  if (visibility !== "all" || !character || !partysCharacter(input.room, character)) copy.visibility = visibility;
  // Numbers or a bar that do nothing on the original are no pick of the DM's, so the copy leaves them out, as a new token does.
  const hpVisibility = source.hpVisibility ?? "label";
  if (!hpSettingIdle(input.room, source) || !givesMoreThanWords({ hpVisibility })) copy.hpVisibility = hpVisibility;
  // A kind the DM picked stays theirs on the copy, and one that goes by the character goes on doing so.
  if ("ref" in source.actor && (source.kindFollows || source.kind === "npc")) copy.kindFollows = source.kindFollows === true;
  if (source.publicName !== undefined) copy.publicName = source.publicName;
  if (source.image) copy.image = copyImage(source.image);
  if (source.w !== undefined) copy.w = source.w;
  if (source.h !== undefined) copy.h = source.h;
  if (source.height !== undefined) copy.height = source.height;
  if (source.notes !== undefined) copy.notes = source.notes;
  if (source.altImages) copy.altImages = source.altImages.map(copyImage);
  if (source.rangeRings) copy.rangeRings = [...source.rangeRings];
  // Built field by field: a spent Reaction is the source's own, and the strict schema takes no stored field
  // (docs/design/design-v1-combat-flow.md 4.2). The reducer gives the copy its character's owners and no number of its own yet.
  if (source.companion) copy.companion = { of: source.companion.of, turn: source.companion.turn };
  return copy;
}

function freshActor(actor: Actor, blocks: Readonly<Record<string, CompanionBlock | undefined>> | undefined): Actor {
  /*
   * What the reducer writes alone, which no op's actor may carry (shared/protocol.ts actorSchemaForImport): a copy
   * starts with no spent uses, damage types or turn record (docs/design/design-v1-combat-controls.md 2.4), and no numbers
   * kept from before a shape.
   */
  const { uses: _uses, hurt: _hurt, turnRecord: _record, unshaped: _unshaped, ...own } = actor;
  const next: Actor = {
    ...own,
    hp: { cur: actor.hp.max, max: actor.hp.max, temp: 0 },
    life: "alive",
    speeds: { ...actor.speeds },
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
  };
  if (actor.legendary) next.legendary = { ...actor.legendary, actionsUsed: 0, resistUsed: 0 };
  // A new link must name a block that is there (docs/design/design-v1-companion-stat-blocks.md 3.2), so a copy of a companion
  // whose block was deleted starts with none rather than being refused.
  if (next.blockId !== undefined && blocks !== undefined && blocks[next.blockId] === undefined) delete next.blockId;
  return next;
}

export function sizeFootprint(size: CreatureSize, custom?: Footprint): Footprint {
  if (size === "custom") return footprint({ size, w: custom?.w, h: custom?.h });
  const side = SIZE_CELLS[size];
  return { w: side, h: side };
}

function snapStep(fp: Footprint): number {
  return Math.min(fp.w, fp.h) < 1 ? 0.5 : 1;
}

/** The top-left corner that centers a footprint on a tapped point, snapped as a drag would be. */
export function cornerFor(center: Point, fp: Footprint): Point {
  const step = snapStep(fp);
  return { x: Math.round((center.x - fp.w / 2) / step) * step, y: Math.round((center.y - fp.h / 2) / step) * step };
}

type Placed = { x: number; y: number; w: number; h: number };

function overlaps(a: Placed, b: Placed): boolean {
  const eps = 1e-6;
  return a.x < b.x + b.w - eps && b.x < a.x + a.w - eps && a.y < b.y + b.h - eps && b.y < a.y + a.h - eps;
}

function inside(p: Placed, bounds: Bounds): boolean {
  return p.x >= 0 && p.y >= 0 && p.x + p.w <= bounds.w && p.y + p.h <= bounds.h;
}

/**
 * Where to put `count` creatures of one footprint around a tapped point: the
 * nearest free spots on the grid, ring by ring, never on top of each other
 * or of tokens already there, and inside the scene. When there is no room
 * nearby, the rest stack on the tapped spot rather than fail. On a hex
 * scene the rings are of hexes and each spot stands on its anchor
 * (docs/design/design-v1-hex-grids.md 4.2), as a drop there snaps.
 *
 * With `side`, every spot is one it accepts, and those with no free one
 * stack where stackSpot says, or are left out of the answer where nothing
 * on that side holds them. With `spill`, they go to free spots past the
 * walls instead. One larger than the scene is left out too, since the
 * server refuses it from a player, but with `spill` it stands at the
 * scene's corner: only the DM places those, who may want a drawing or a
 * monster that covers the whole map. Callers with a scene go through
 * spots.ts, which reads its walls.
 */
export function spreadPositions(input: {
  grid: Grid;
  center: Point;
  footprint: Footprint;
  count: number;
  bounds: Bounds;
  occupied: Placed[];
  side?: TapSide | undefined;
  spill?: boolean | undefined;
}): Point[] {
  const { side, footprint: fp } = input;
  if (side) {
    const out = freeSpots({ ...input, center: side.start, accept: side.accept, near: true });
    if (out.length < input.count && !input.spill) {
      const stack = stackSpot(input, side);
      while (stack && out.length < input.count) out.push(stack);
      return out;
    }
    if (out.length === input.count) return out;
    const occupied = [...input.occupied, ...out.map((p) => ({ ...p, ...fp }))];
    return [...out, ...spreadPositions({ ...input, side: undefined, count: input.count - out.length, occupied })];
  }
  const out = freeSpots(input);
  const start = input.grid.shape === "hex" ? hexFallback(input.grid, input) : clampCorner(cornerFor(input.center, fp), fp, input.bounds);
  if (!input.spill && !standsInScene(input.grid, input.bounds, { size: "custom", ...fp, ...start })) return out;
  while (out.length < input.count) out.push(start);
  return out;
}

/**
 * The side of a scene's walls a tap is on: the place a creature there looks
 * out from, where the search for spots starts, whether a creature stored at
 * `p` looks out on that side too, and whether it also stands clear of every
 * wall. The search starts at the tap itself, as it does with no walls, so a
 * Tiny creature takes the tapped quarter of the square, unless a wall, a
 * pillar or the map's edge moved the start off the tapped square.
 */
export type TapSide = { at: Point; start: Point; sees(p: Point): boolean; accept(p: Point): boolean };

/**
 * Where creatures with no free spot on their side of the walls stand
 * together: the nearest spot for one, taken or not. One too large to stand
 * clear of the walls looks out from the tap itself, off its grid, or where
 * the scene's edge would push it off that place, from the nearest spot on
 * that side. Null where no spot inside the scene looks out on that side,
 * as in a passage along the edge narrower than half the creature: past the
 * wall it would show its players the ground there, and outside the scene
 * the server refuses it.
 */
function stackSpot(input: Omit<SpotSearch, "accept">, side: TapSide): Point | null {
  const { grid, footprint: fp, bounds } = input;
  const alone = { ...input, center: side.start, count: 1, occupied: [], near: true };
  const clear = freeSpots({ ...alone, accept: side.accept })[0];
  if (clear) return clear;
  const there = clampCorner({ x: side.at.x - fp.w / 2, y: side.at.y - fp.h / 2 }, fp, bounds);
  if (side.sees(there) && standsInScene(grid, bounds, { size: "custom", ...fp, ...there })) return there;
  return freeSpots({ ...alone, accept: side.sees })[0] ?? null;
}

/**
 * The nearest free spot around a point that `accept` also takes, or null
 * when none does: a companion's place beside its character
 * (docs/design/design-v1-combat-flow.md 3.6.3), which must not stack anywhere.
 */
export function firstFreeSpot(input: { grid: Grid; center: Point; footprint: Footprint; bounds: Bounds; occupied: Placed[]; accept(p: Point): boolean }): Point | null {
  return freeSpots({ ...input, count: 1 })[0] ?? null;
}

/**
 * `near` ends the search once EMPTY_RINGS rings in a row, no nearer than
 * the creature is wide, held no spot `accept` takes, free or not. In a
 * walled room those are the rings past its walls, and rings on to the
 * scene's far edge would test thousands of spots at every move of the
 * pointer. One empty ring is not yet the end: through a narrow opening the
 * first spot with a clear line may be a ring further out.
 */
type SpotSearch = { grid: Grid; center: Point; footprint: Footprint; count: number; bounds: Bounds; occupied: Placed[]; accept?(p: Point): boolean; near?: boolean };

const EMPTY_RINGS = 3;

/** Up to `count` free spots, ring by ring from the tapped point, each one `accept` takes. */
function freeSpots(input: SpotSearch): Point[] {
  if (input.grid.shape === "hex") return freeHexSpots(input.grid, input);
  const { footprint: fp, bounds } = input;
  const step = Math.max(snapStep(fp), Math.max(fp.w, fp.h) >= 1 ? 1 : 0.5);
  const start = clampCorner(cornerFor(input.center, fp), fp, bounds);
  const taken: Placed[] = [...input.occupied];
  const out: Point[] = [];
  // Forty rings is a 400 ft search, far past anywhere the DM meant to drop a creature.
  const maxRing = Math.min(40, Math.ceil(Math.max(bounds.w, bounds.h) / step) + 1);
  let empty = 0;
  for (let ring = 0; ring <= maxRing && out.length < input.count; ring++) {
    let reached = !input.near;
    for (const p of ringCells(start, ring, step)) {
      if (out.length >= input.count) break;
      const box = { x: p.x, y: p.y, w: fp.w, h: fp.h };
      if (!inside(box, bounds)) continue;
      const free = !taken.some((t) => overlaps(t, box));
      if (!free && reached) continue;
      if (input.accept && !input.accept(p)) continue;
      reached = true;
      if (!free) continue;
      taken.push(box);
      out.push(p);
    }
    empty = reached || ring * step < Math.max(fp.w, fp.h) ? 0 : empty + 1;
    if (empty >= EMPTY_RINGS) break;
  }
  return out;
}

/**
 * Free spots on a hex scene: rings of hexes round the reference hex nearest
 * the tapped point, each spot the box whose anchor stands on that hex, kept
 * when none of its hexes is taken and all of them lie inside the scene, the
 * test the server makes of a player's placement (permissions.ts insideScene).
 */
function freeHexSpots(g: HexGrid, input: SpotSearch): Point[] {
  const { bounds } = input;
  const { creature, ref } = hexStart(g, input);
  const taken = new Set(input.occupied.flatMap((b) => occupiedHexes(g, { size: "custom", ...b }).map(hexKey)));
  const out: Point[] = [];
  // Forty rings is a 200 ft search, far past anywhere the DM meant to drop a creature.
  const maxRing = Math.min(40, Math.ceil(Math.max(bounds.w, bounds.h)) + 1);
  let empty = 0;
  for (let ring = 0; ring <= maxRing && out.length < input.count; ring++) {
    let reached = !input.near;
    for (const h of hexRing(g, ref, ring)) {
      if (out.length >= input.count) break;
      const at = placedOnHex(g, creature, h);
      const hexes = occupiedHexes(g, { ...creature, ...at });
      if (!hexes.every((o) => hexInScene(g, bounds, o))) continue;
      const free = !hexes.some((o) => taken.has(hexKey(o)));
      if (!free && reached) continue;
      if (input.accept && !input.accept(at)) continue;
      reached = true;
      if (!free) continue;
      for (const o of hexes) taken.add(hexKey(o));
      out.push(at);
    }
    empty = reached || ring < Math.max(input.footprint.w, input.footprint.h) ? 0 : empty + 1;
    if (empty >= EMPTY_RINGS) break;
  }
  return out;
}

/**
 * Where creatures stack when no free spot is near on a hex scene: the
 * nearest spot to the tap whose hexes all lie inside the scene, as a
 * square scene clamps its corner, since a clamped box can still snap onto
 * a hex past the edge, which the server refuses for a player. Only a scene
 * too small to hold the footprint falls back to the clamped spot.
 */
function hexFallback(g: HexGrid, input: Pick<SpotSearch, "center" | "footprint" | "bounds">): Point {
  const { creature, ref, at } = hexStart(g, input);
  const maxRing = Math.min(40, Math.ceil(Math.max(input.bounds.w, input.bounds.h)) + 1);
  for (let ring = 0; ring <= maxRing; ring++) {
    for (const h of hexRing(g, ref, ring)) {
      const spot = placedOnHex(g, creature, h);
      if (occupiedHexes(g, { ...creature, ...spot }).every((o) => hexInScene(g, input.bounds, o))) return spot;
    }
  }
  return at;
}

/**
 * Where a hex search starts: the reference hex under the tapped point, pulled
 * inside the scene, and the box standing on it. A custom drawing wider than
 * the scene still stands on its size's hexes, which can fit, so on that axis
 * the tap is only kept inside the scene: pulling the box's middle in would put
 * the start past the far edge, out of the rings' reach of every spot inside.
 */
function hexStart(g: HexGrid, input: Pick<SpotSearch, "center" | "footprint" | "bounds">): { creature: PlacedToken; ref: Hex; at: Point } {
  const { footprint: fp, bounds } = input;
  const creature: PlacedToken = { size: "custom", w: fp.w, h: fp.h, x: 0, y: 0 };
  const center = { x: pullInside(input.center.x, fp.w, bounds.w), y: pullInside(input.center.y, fp.h, bounds.h) };
  const size = sizeCategory(creature);
  const ref = referenceHex(g, size, snapAnchor(g, size, center));
  return { creature, ref, at: placedOnHex(g, creature, ref) };
}

/** A tapped coordinate pulled so a box `side` long around it lies on `0..span`, or only onto `0..span` when the box is longer. */
function pullInside(tap: number, side: number, span: number): number {
  return side > span ? Math.min(Math.max(0, tap), span) : Math.min(Math.max(side / 2, tap), span - side / 2);
}

function clampCorner(p: Point, fp: Footprint, bounds: Bounds): Point {
  return {
    x: Math.min(Math.max(0, p.x), Math.max(0, bounds.w - fp.w)),
    y: Math.min(Math.max(0, p.y), Math.max(0, bounds.h - fp.h)),
  };
}

/** The cells on the square ring at Chebyshev distance `ring`, starting east of center and going clockwise. */
function* ringCells(center: Point, ring: number, step: number): Generator<Point> {
  if (ring === 0) {
    yield center;
    return;
  }
  const d = ring * step;
  for (let i = -ring + 1; i <= ring; i++) yield { x: center.x + d, y: center.y + i * step };
  for (let i = ring - 1; i >= -ring; i--) yield { x: center.x + i * step, y: center.y + d };
  for (let i = ring - 1; i >= -ring; i--) yield { x: center.x - d, y: center.y + i * step };
  for (let i = -ring + 1; i <= ring; i++) yield { x: center.x + i * step, y: center.y - d };
}

/** Whether a creature of this footprint at a spot takes nobody's space, as the searches above ask it. */
export function freeAt(grid: Grid, fp: Footprint, occupied: readonly Placed[]): (p: Point) => boolean {
  if (grid.shape !== "hex") return (p) => !occupied.some((t) => overlaps(t, { ...p, w: fp.w, h: fp.h }));
  const taken = new Set(occupied.flatMap((b) => occupiedHexes(grid, { size: "custom", ...b }).map(hexKey)));
  return (p) => !occupiedHexes(grid, { size: "custom", w: fp.w, h: fp.h, ...p }).some((h) => taken.has(hexKey(h)));
}

/** The boxes of the tokens already on a scene, for `spreadPositions`. */
export function occupiedBoxes(tokens: Iterable<Pick<Token, "sceneId" | "x" | "y" | "size" | "w" | "h">>, sceneId: string): Placed[] {
  const boxes: Placed[] = [];
  for (const t of tokens) {
    if (t.sceneId !== sceneId) continue;
    const fp = footprint(t);
    boxes.push({ x: t.x, y: t.y, w: fp.w, h: fp.h });
  }
  return boxes;
}
