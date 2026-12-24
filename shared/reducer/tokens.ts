import { keys } from "../keys.ts";
import { attaches, dmCharacters, floorLinksOps, healRevivesDead, keepsLairTick, meetsNumbers, oneLinkPerActor, opensOps, playerLimitsOps, resizeStop, shapeKeepsOwnNumbers, syncsFromDdb, walksRoutes, walksThatReturn } from "../migrate.ts";
import type { Actor, AreaTemplate, Character, ClassResource, DdbSync, Drawing, PathStop, RoomState, Token, TokenPath, TurnStart } from "../model.ts";
import { gridOfToken, inSightOfNonOwners, seatView, seenAtEvery, seenMark } from "../project.ts";
import { MAX_RULER_STOPS, SYNC_AT_AHEAD, syncAtAhead, syncStamp, type ActorPatch, type CharacterPatch, type DdbSyncPatch, type Op, type OpOf, type TokenPatch } from "../protocol.ts";
import { LIMITS, drawingHeld, serializedBytes } from "../limits.ts";
import { applyHpSet, hpRules, type ActorEvent } from "../rules/hp.ts";
import { footprintSize, isSqueezed, snapStep, stopFootprint } from "../rules/footprint.ts";
import { foldPrior, keepPrior, pathCounters, pathThisTurn, priorDiag, reshapeLeg, sameSpot, turnUnderWay, withStop, type Walked } from "../rules/path.ts";
import { sameScene } from "../rules/floors.ts";
import { hexRouteFeet, onTrace, routeFeet, routePoints, routeWalk, routeWalkBeforeV14, routeWalkers, straightCost, type LegCost, type RoutePiece, type RoutePoint, type WalkTrace } from "../rules/route.ts";
import { leftStart, planMove, wayOf, type MovedToken } from "../rules/moveLeg.ts";
import { holderOf, linkHolds, walkerFor } from "../rules/attach.ts";
import { dismountSplit, restLeaves } from "../rules/dismount.ts";
import { walkFrom } from "../rules/movement.ts";
import { nudgeAt, nudgesToJudge, nudgeValid, withNudge } from "../rules/nudge.ts";
import { deleteCharacterBlocks } from "./companionBlocks.ts";
import {
  BLOCK_LINKS,
  BLOCK_OF_ITS_CHARACTER,
  COMPANION_OWNERS,
  NO_NUMBER,
  NOT_SHARED,
  ONE_LINK,
  actsOnCharacterTurn,
  checkBlockLink,
  checkCompanion,
  dropRows,
  linksSet,
  syncOwners,
} from "./companions.ts";
import { removeEntries } from "./encounter.ts";
import { linkOf, relinked, saysWho } from "./uses.ts";
import { resourcesAfter } from "../rules/classResources.ts";
import { spentWithin } from "../rules/spellSlots.ts";
import { applyPcStatsPatch, EMPTY_PC_STATS, pcNumbersFromBlock, pcStatsFits, pcStatsTooBig, WILD_SHAPE_ALONE, withPcActorNumbers, withUnshaped } from "../rules/pcStats.ts";
import { gone, invalid, Refuse, type Env, type ResolvedActor, type Tx } from "./tx.ts";
import { coveredToken, givesToPage, partysCharacter, takesFromPage } from "../players.ts";
import { ownEntry } from "../records.ts";

function tokenDefaults(kind: Token["kind"]): Pick<Token, "disposition" | "layer" | "hpVisibility"> {
  return {
    disposition: kind === "pc" ? "ally" : kind === "monster" ? "hostile" : "neutral",
    layer: kind === "object" ? "object" : "token",
    hpVisibility: kind === "pc" ? "exact" : "label",
  };
}

/**
 * How ops stored before op version 60 numbered duplicates as they were
 * made: a second Goblin on the scene made the first "Goblin 1" and became
 * "Goblin 2". Replay numbers them the same way, siblings visited by id,
 * never by map order, since a snapshot loaded from jsonb loses insertion
 * order. From version 60 the table gives numbers (shared/numbering.ts).
 */
function autoNumber(tx: Tx, token: Token): number | undefined {
  if (token.kind !== "npc" && token.kind !== "monster") return undefined;
  // A companion is never numbered, nor counted among the siblings: a player's new "Owl 2" would tell them a hidden Owl
  // stands there (docs/design/design-v1-combat-flow.md 3.6.3).
  if (token.companion) return undefined;
  const siblings = Object.values(tx.state.tokens)
    .filter((t) => t.id !== token.id && t.sceneId === token.sceneId && t.name === token.name && t.kind !== "pc" && !t.companion)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (siblings.length === 0) return undefined;
  const used = new Set(siblings.map((t) => t.number).filter((n): n is number => n !== undefined));
  for (const sibling of siblings) {
    if (sibling.number !== undefined) continue;
    let n = 1;
    while (used.has(n)) n++;
    used.add(n);
    tx.write(keys.token(sibling.id), { ...sibling, number: n });
  }
  return Math.max(...used) + 1;
}

export function tokenCreate(tx: Tx, op: OpOf<"token.create">): void {
  const input = op.token;
  if (ownEntry(tx.state.tokens, input.id)) throw invalid("token already exists");
  tx.scene(input.sceneId);
  if ("ref" in input.actor) tx.character(input.actor.ref);
  // An actor links one stat block, and one of its character's only on a companion (docs/design/design-v1-companion-stat-blocks.md 3.2).
  if ("inline" in input.actor && input.actor.inline.blockId !== undefined && linksSet(input.actor.inline) > 1) throw invalid(ONE_LINK);
  if ("inline" in input.actor && input.actor.inline.wildShape !== undefined) throw invalid(WILD_SHAPE_ALONE);
  const defaults = tokenDefaults(input.kind);
  const token: Token = {
    id: input.id,
    rev: 0,
    sceneId: input.sceneId,
    kind: input.kind,
    name: input.name,
    nameHidden: input.nameHidden ?? false,
    size: input.size,
    x: input.x,
    y: input.y,
    elevation: input.elevation ?? 0,
    rotation: input.rotation ?? 0,
    disposition: input.disposition ?? defaults.disposition,
    visibility: input.visibility ?? "all",
    fogExempt: input.fogExempt ?? false,
    fogExemptAuto: false,
    locked: input.locked ?? false,
    layer: input.layer ?? defaults.layer,
    ownerIds: input.ownerIds ?? [],
    actor: input.actor,
    hpVisibility: input.hpVisibility ?? defaults.hpVisibility,
  };
  // An op that names no HP setting leaves it to the room as it stands: a covered token starts in words, as players read a creature of its own.
  if (input.hpVisibility === undefined && dmCharacters(tx.env.opVersion) && coveredToken(tx.state, token)) token.hpVisibility = "label";
  if (input.publicName !== undefined) token.publicName = input.publicName;
  if (input.image !== undefined) token.image = input.image;
  if (input.w !== undefined) token.w = input.w;
  if (input.h !== undefined) token.h = input.h;
  if (input.height !== undefined) token.height = input.height;
  if (input.notes !== undefined) token.notes = input.notes;
  if (input.altImages !== undefined && input.altImages.length > 0) token.altImages = input.altImages;
  if (input.rangeRings !== undefined && input.rangeRings.length > 0) token.rangeRings = normalRings(input.rangeRings);
  if (input.light !== undefined) token.light = input.light;
  if (input.partyVision === true) token.partyVision = true;
  if (input.companion) {
    // A companion is played by whoever plays its character, and is made with no number (docs/design/design-v1-combat-flow.md 3.6.3).
    if (input.number !== undefined) throw invalid(NO_NUMBER);
    const character = tx.character(input.companion.of);
    if (input.ownerIds !== undefined && !sameMembers(input.ownerIds, character.ownerIds)) throw invalid(COMPANION_OWNERS);
    token.companion = { of: input.companion.of, turn: input.companion.turn };
    token.ownerIds = [...character.ownerIds];
    checkCompanion(tx, token);
    checkBlockLink(tx, token);
    tx.write(keys.token(token.id), token);
    // The DM learns that a player brought one, in a line only the DM's log carries.
    if (tx.actor.role !== "dm") tx.addEvent({ type: "companion", tokenId: token.id, characterId: character.id, memberId: tx.actor.memberId, name: token.name });
    return;
  }
  checkBlockLink(tx, token);
  const number = input.number ?? (meetsNumbers(tx.env.opVersion) ? undefined : autoNumber(tx, token));
  if (number !== undefined) token.number = number;
  if (dmCharacters(tx.env.opVersion) && startsByCharacter(tx, token, input.kindFollows)) token.kindFollows = true;
  tx.write(keys.token(token.id), token);
}

/**
 * Whether a new token's kind goes by whose its character is (model.ts Token
 * `kindFollows`): an NPC of the DM's own character starts so, and a copy
 * says what its original did.
 */
function startsByCharacter(tx: Tx, token: Token, given: boolean | undefined): boolean {
  if (!("ref" in token.actor) || (token.kind !== "npc" && token.kind !== "pc")) return false;
  return given ?? (token.kind === "npc" && !partysCharacter(tx.state, tx.character(token.actor.ref)));
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * Applies the shared actor patch. HP edits go through the rules so life
 * states follow. A patch that sets one stat block link clears the other two
 * (docs/design/design-v1-companion-stat-blocks.md 3.2, rule 1), so a player can
 * replace a link they cannot see, such as the DM's `monsterId`. Ops stored
 * before op version 6 kept the others (`oneLinkPerActor`). A character's
 * actor never holds a companion's block, whichever op writes it.
 */
export function applyActorPatch(tx: Tx, resolved: ResolvedActor, patch: ActorPatch): { actor: Actor; events: ActorEvent[] } {
  const oneLink = oneLinkPerActor(tx.env.opVersion);
  const linking = linksSet(patch);
  if (oneLink && linking > 1) throw invalid(ONE_LINK);
  if (resolved.holder === "character" && patch.blockId !== undefined && patch.blockId !== null) throw invalid(BLOCK_OF_ITS_CHARACTER);
  if (patch.wildShape !== undefined && (resolved.holder !== "character" || patch.srdId === undefined || patch.srdId === null)) throw invalid(WILD_SHAPE_ALONE);
  // A block gives these two, and its next edit would write over a typed one anyway (docs/design/design-v1-pc-stats.md 3.5). The DM too.
  if (resolved.character?.stats && (patch.initBonus !== undefined || patch.passivePerception !== undefined)) throw invalid(pcNumbersFromBlock(resolved.character.name));
  let actor: Actor = { ...resolved.actor };
  const events: ActorEvent[] = [];
  if (patch.hp) {
    const settings = tx.state.meta.settings;
    const r = applyHpSet(actor, patch.hp, resolved.kind, settings, healRevivesDead(settings, tx.env.opVersion), hpRules(tx.env.opVersion));
    actor = r.actor;
    events.push(...saysWho(tx, r.events));
  }
  if (patch.ac !== undefined) actor.ac = patch.ac;
  if (patch.speeds !== undefined) actor.speeds = patch.speeds;
  if (patch.initBonus !== undefined) actor.initBonus = patch.initBonus;
  if (patch.passivePerception !== undefined) actor.passivePerception = patch.passivePerception;
  if (patch.senses !== undefined) actor.senses = patch.senses;
  if (patch.notes !== undefined) actor.notes = patch.notes;
  if (patch.dmNotes !== undefined) actor.dmNotes = patch.dmNotes;
  setOrDelete(actor, "initScore", patch.initScore);
  setOrDelete(actor, "creatureType", patch.creatureType);
  setOrDelete(actor, "cr", patch.cr);
  setOrDelete(actor, "xp", patch.xp);
  setOrDelete(actor, "srdId", patch.srdId);
  setOrDelete(actor, "monsterId", patch.monsterId);
  setOrDelete(actor, "blockId", patch.blockId);
  if (oneLink && linking === 1) {
    for (const field of BLOCK_LINKS) if (patch[field] === undefined || patch[field] === null) delete actor[field];
  }
  // A shape is set whole: the patch that links the creature says whether it is Wild Shape, and a shape that ends takes the mark with it.
  if (patch.srdId !== undefined && patch.srdId !== null && patch.wildShape === true) actor.wildShape = true;
  else if (patch.srdId !== undefined || actor.srdId === undefined) delete actor.wildShape;
  setOrDelete(actor, "sheetUrl", patch.sheetUrl);
  setOrDelete(actor, "legendary", patch.legendary);
  if (resolved.holder === "character" && shapeKeepsOwnNumbers(tx.env.opVersion)) actor = withUnshaped(resolved.actor, actor, patch);
  // Marks are keyed by the block's entries, so a new block, or a shape taken or ended, takes them (docs/design/design-v1-combat-controls.md 2.4).
  actor = lairTickRelinked(tx, relinked(actor, linkOf(resolved.actor)), linkOf(resolved.actor));
  return { actor, events };
}

/**
 * The actor as a change of its links leaves its lair tick (`Actor.inLair`):
 * the tick says the creature stands in its block's lair, so a new block, or
 * none, takes it, as relinked takes the marks
 * (docs/design/design-v1-combat-controls.md 13.4). From op version 39, as
 * the tick itself (`keepsLairTick`).
 */
function lairTickRelinked(tx: Tx, actor: Actor, was: string | undefined): Actor {
  if (actor.inLair === undefined || linkOf(actor) === was || !keepsLairTick(tx.env.opVersion)) return actor;
  const { inLair: _gone, ...rest } = actor;
  return rest;
}

/** Optional fields take null in a patch to mean "remove", and undefined to mean "leave alone". */
function setOrDelete<T extends object, K extends keyof T>(target: T, field: K, value: T[K] | null | undefined): void {
  if (value === undefined) return;
  if (value === null) delete target[field];
  else target[field] = value;
}

export function tokenUpdate(tx: Tx, op: OpOf<"token.update">): void {
  const token = tx.token(op.tokenId);
  if (op.fromPage && !takesFromPage(tx.state, token, op.patch)) return;
  // Planned before anything is written: what its group does follows where it stood (docs/design/design-v1-attach.md 8.2).
  const along = carriedAlong(tx, op);
  const p = op.patch;
  const next: Token = { ...token };
  if (p.sceneId !== undefined) {
    tx.scene(p.sceneId);
    next.sceneId = p.sceneId;
  }
  if (p.kind !== undefined) {
    next.kind = p.kind;
    delete next.kindFollows;
  }
  if (p.name !== undefined) next.name = p.name;
  if (p.nameHidden !== undefined) next.nameHidden = p.nameHidden;
  if (p.size !== undefined) next.size = p.size;
  if (p.x !== undefined) next.x = p.x;
  if (p.y !== undefined) next.y = p.y;
  if (p.elevation !== undefined) next.elevation = p.elevation;
  if (p.rotation !== undefined) next.rotation = p.rotation;
  if (p.disposition !== undefined) next.disposition = p.disposition;
  if (p.visibility !== undefined) next.visibility = p.visibility;
  if (p.fogExempt !== undefined) next.fogExempt = p.fogExempt;
  if (p.locked !== undefined) next.locked = p.locked;
  if (p.layer !== undefined) next.layer = p.layer;
  if (p.ownerIds !== undefined) next.ownerIds = p.ownerIds;
  if (p.hpVisibility !== undefined) next.hpVisibility = p.hpVisibility;
  setOrDelete(next, "publicName", p.publicName);
  setOrDelete(next, "image", p.image);
  setOrDelete(next, "w", p.w);
  setOrDelete(next, "h", p.h);
  setOrDelete(next, "height", p.height);
  setOrDelete(next, "number", p.number);
  setOrDelete(next, "notes", p.notes);
  setOrDelete(next, "altImages", p.altImages?.length === 0 ? null : p.altImages);
  if (p.rangeRings !== undefined) {
    const rings = normalRings(p.rangeRings);
    if (rings.length > 0) next.rangeRings = rings;
    else delete next.rangeRings;
  }
  setOrDelete(next, "light", p.light);
  // Membership is stored only while it holds, so a creature taken out of the party is as one that never was.
  if (p.partyVision === true) next.partyVision = true;
  else if (p.partyVision === false) delete next.partyVision;
  // A squeeze is where the token stood, at its size: a new size, scene or place leaves it standing full size (section 4.1).
  // So does a placement between squares, drawn in the box it had (docs/design/design-v1-snap-off.md 5.3).
  if (SQUEEZE_FIELDS.some((field) => p[field] !== undefined)) {
    delete next.squeeze;
    delete next.nudge;
  }
  // The patch is `drawnAt` alone (protocol.ts), from the token's own spot: a drop between squares on its own box, or Snap to grid.
  if (p.drawnAt !== undefined) {
    const nudge = nudgeAt(gridOfToken(tx.state, next), next, p.drawnAt);
    if (nudge) next.nudge = nudge;
    else delete next.nudge;
  }
  updateCompanion(tx, token, next, p);
  const judged = judgedIn(tx, [next, ...along.map((c) => c.next)]);
  tx.write(keys.token(token.id), walkedOwn(tx, token, next, judged));
  placeCarried(tx, along, judged);
  // Coming to act on its character's turn takes its rows out of the fight and its history (docs/design/design-v1-combat-flow.md 3.6.7).
  if (p.companion && actsOnCharacterTurn(next)) dropRows(tx, tx.token(token.id), true);
  if (next.sceneId !== token.sceneId) areasFollow(tx, token.id, next.sceneId);
  if (p.actor) {
    const resolved = tx.resolveActor({ tokenId: token.id });
    const r = applyActorPatch(tx, resolved, p.actor);
    tx.putActor(resolved, r.actor);
    tx.addActorEvents(resolved, r.events);
    // Checked against the companion as the op leaves it, so one patch may give it to another character and that one's block.
    if (p.actor.blockId !== undefined && p.actor.blockId !== null) checkBlockLink(tx, tx.token(token.id));
  }
}

/**
 * The companion rules on a token.update (docs/design/design-v1-combat-flow.md
 * 3.6.3, 3.6.4 and 3.6.8), applied to `next`, the token as the rest of the
 * patch leaves it. Attaching keeps the creature's number and mark
 * (shared/numbering.ts), which count only while players read it as a plain
 * creature, so a creature numbered and then attached to a character no
 * player plays reads as it did. Ops stored before op version 60 cleared an
 * inherited number first, and replay so. A number the op itself supplies
 * is refused. Owners always come from the character, and a spent Reaction
 * stays only while the companion acts on its character's turn listed
 * under it.
 */
function updateCompanion(tx: Tx, token: Token, next: Token, p: TokenPatch): void {
  if (p.companion === null) delete next.companion;
  else if (p.companion !== undefined) {
    const keep = token.companion?.turn === "shared" && token.companion.reactionUsed === true && p.companion.turn === "shared";
    next.companion = { of: p.companion.of, turn: p.companion.turn, ...(keep ? { reactionUsed: true as const } : {}) };
    if (!meetsNumbers(tx.env.opVersion)) delete next.number;
  }
  // A companion block is its character's, so a companion given to another character, or no longer one, lets it go
  // (docs/design/design-v1-companion-stat-blocks.md 3.2, rule 3). An SRD link holds nothing of the character's and stays.
  if (next.companion?.of !== token.companion?.of && "inline" in next.actor && next.actor.inline.blockId !== undefined) {
    const { blockId: _theirs, ...actor } = next.actor.inline;
    const was = linkOf(next.actor.inline);
    next.actor = { inline: lairTickRelinked(tx, relinked(actor, was), was) };
  }
  if (p.companionReaction !== undefined) {
    if (next.companion?.turn !== "shared") throw invalid(NOT_SHARED);
    const { reactionUsed: _spent, ...link } = next.companion;
    next.companion = p.companionReaction ? { ...link, reactionUsed: true } : link;
  }
  if (!next.companion) return;
  if (p.number !== undefined && p.number !== null) throw invalid(NO_NUMBER);
  if (p.ownerIds !== undefined) throw invalid(COMPANION_OWNERS);
  checkCompanion(tx, next);
  next.ownerIds = [...tx.character(next.companion.of).ownerIds];
}

/** An attached area follows its token, to another scene too, rather than staying behind at a stale origin. */
export function areasFollow(tx: Tx, tokenId: string, sceneId: string): void {
  for (const template of sortedById(Object.values(tx.state.templates))) {
    if (template.attachedTo === tokenId) tx.write(keys.template(template.id), { ...template, sceneId });
  }
}

/** A token a holder's move takes along: as it was, where the plan puts it, and the plan's entry. */
export type Carried = { token: Token; next: Token; plan: MovedToken };

/**
 * What an op's named moves take along (docs/design/design-v1-attach.md 8.2):
 * every token of their groups the plan moves, each where it puts it, from
 * op version 14. Asked before the op writes anything, since every member
 * follows the walk its holder took from where it stood. A move of a carried
 * token alone takes along only what it carries itself.
 */
export function carriedAlong(tx: Tx, op: Op): Carried[] {
  if (!attaches(tx.env.opVersion)) return [];
  const out: Carried[] = [];
  for (const plan of planMove(op, tx.state, tx.actor, tx.env)) {
    if (plan.carriedBy === undefined) continue;
    const token = tx.token(plan.tokenId);
    const next: Token = { ...token, sceneId: plan.to.sceneId, x: plan.to.x, y: plan.to.y, elevation: plan.to.elevation };
    // A squeeze is where the token stood at its size, and only its own move takes one.
    delete next.squeeze;
    // A drag with no spot to end on in its holder's reach is let go where the walk leaves it (moveLeg.ts settledDrag).
    if (plan.letGo) delete next.attached;
    out.push({ token, next, plan });
  }
  return out;
}

/** Writes the tokens a move took along, each with a carried leg on its path when it is the turn's creature, and its areas sent along to another scene. */
export function placeCarried(tx: Tx, carried: readonly Carried[], judged: Judged): void {
  for (const { token, next, plan } of carried) {
    tx.write(keys.token(token.id), withPath(tx, token, next, judged, true, undefined, plan));
    if (next.sceneId !== token.sceneId) areasFollow(tx, token.id, next.sceneId);
  }
}

/** Removes a token with what hangs off it: attached templates, caster references and its initiative rows. */
export function deleteToken(tx: Tx, tokenId: string): void {
  const token = tx.token(tokenId);
  // A companion's rows leave the fight's history too, so Previous never brings one back (docs/design/design-v1-combat-flow.md 3.6.8).
  if (token.companion) dropRows(tx, token, false);
  for (const template of sortedById(Object.values(tx.state.templates))) {
    if (template.attachedTo === tokenId) tx.remove(keys.template(template.id));
    else if (template.casterId === tokenId) {
      const next = { ...template };
      delete next.casterId;
      tx.write(keys.template(template.id), next);
    }
  }
  const entryIds = tx.state.encounter?.entries.filter((e) => e.tokenId === tokenId).map((e) => e.id) ?? [];
  if (entryIds.length > 0) removeEntries(tx, entryIds);
  tx.remove(keys.token(token.id));
}

export function tokenDelete(tx: Tx, op: OpOf<"token.delete">): void {
  deleteToken(tx, op.tokenId);
}

/** The fields of a token.update that clear a squeeze and a placement between squares: its size, its scene and its place. */
const SQUEEZE_FIELDS = ["size", "w", "h", "sceneId", "x", "y"] as const;

type Move = Omit<OpOf<"token.move">, "t">;

/**
 * One token's move. `squeeze` stops it squeezed and any move without it
 * stands it full size again (section 4.1): permissions decide whether the
 * squeeze is real. A teleport's leg on the turn's path does not count, and
 * the DM's log says what it passed, whoever moved it and whether or not a
 * fight is on. Both flags are in the stored op, so replay does the same.
 *
 * A token a move names keeps a placement between squares only when it
 * lands where it was aimed, which `drawnAt` within the bound of the landing
 * says (docs/design/design-v1-snap-off.md 5.3). A move without one, or one a
 * wall, a touch or a trap cut short, puts it back on the grid.
 */
function movedToken(tx: Tx, move: Move): { move: Move; token: Token; next: Token } {
  const token = tx.token(move.tokenId);
  const next: Token = { ...token, x: move.x, y: move.y };
  if (move.elevation !== undefined) next.elevation = move.elevation;
  if (move.rotation !== undefined) next.rotation = move.rotation;
  if (move.squeeze) next.squeeze = true;
  else delete next.squeeze;
  return { move, token, next: withNudge(next, nudgeAt(gridOfToken(tx.state, next), next, move.drawnAt)) };
}

/**
 * The one pass over placements between squares (docs/design/design-v1-snap-off.md
 * 5.3), at the end of every op: a token the op wrote, or one standing on a
 * scene whose grid shape the op changed, loses a nudge that no longer holds
 * where it ends, as a carried, seated, restored or duplicated token, or one
 * on a scene gone to hexes. A valid one stays, so a restore onto squares
 * gives back what was there. It writes only tokens the op touched, and those
 * of a reshaped scene, so their nudges go back with the op's undo.
 */
export function keepNudges(tx: Tx, before: RoomState): void {
  for (const id of nudgesToJudge(before, tx.state, tx.touched())) {
    const token = tx.token(id);
    if (!nudgeValid(gridOfToken(tx.state, token), token)) tx.write(keys.token(id), withNudge(token, undefined));
  }
}

/**
 * The two states a move's stops are judged in. `before` is the state as it
 * stood before the op wrote any of its tokens: where a stop is added where
 * the creature stood. `after` has every token of the op where it ends:
 * where the last stop is judged, so a light carried by another token of the
 * same group move counts as it will be, whatever order the moves are listed
 * in. Each is a state of its own, which no later write of the op changes
 * (shared/writable.ts), and `after` is made only when a stop is judged, so
 * a move with no path to mark copies nothing.
 */
export type Judged = { before: RoomState; after: () => RoomState };

export function judgedIn(tx: Tx, tokens: readonly Token[]): Judged {
  const before = { ...tx.state };
  let arrived: RoomState | undefined;
  const after = () => {
    if (!arrived) {
      const all = { ...before.tokens };
      for (const t of tokens) all[t.id] = t;
      arrived = { ...before, tokens: all };
    }
    return arrived;
  };
  return { before, after };
}

function placeMoved(tx: Tx, { move, token, next }: { move: Move; token: Token; next: Token }, judged: Judged): void {
  tx.write(keys.token(token.id), walkedOwn(tx, token, next, judged, move.teleport !== undefined, move.route));
  if (move.teleport !== undefined) tx.addEvent({ type: "teleport", tokenId: token.id, past: move.teleport });
}

/**
 * A token after a move of its own (withPath), or, when the turn's creature
 * walks off its own ride, after a Get off (docs/design/design-v1-attach.md 7.3),
 * since leaving a mount costs the same whether the rider is dragged off it
 * or taps Get off. A teleport uses no movement and pays nothing.
 */
function walkedOwn(tx: Tx, token: Token, next: Token, judged: Judged, teleport = false, route?: readonly RoutePiece[]): Token {
  const mount = teleport ? undefined : leftMount(tx, token, next, judged);
  const cost = mount ? mountCost(tx, token, mount) : null;
  return mount && cost !== null ? dismounted(tx, token, next, mount, judged, cost, route) : withPath(tx, token, next, judged, teleport, route);
}

/** The mount a rider's move leaves: its ride, which no longer holds where the op puts the two, on the same scene. */
function leftMount(tx: Tx, rider: Token, next: Token, judged: Judged): Token | undefined {
  const link = rider.attached;
  if (link?.kind !== "ride" || next.sceneId !== rider.sceneId || !attaches(tx.env.opVersion)) return undefined;
  const mount = holderOf(tx.state.tokens, rider) as Token | undefined;
  const there = ownEntry(judged.after().tokens, link.to);
  if (!mount || !there || linkHolds(gridOfToken(tx.state, rider), tx.state.meta.settings, "ride", next, there)) return undefined;
  return mount;
}

/**
 * Half the rider's walking Speed, rounded down (docs/design/design-v1-attach.md
 * 7.3): what getting on or off a mount costs on the rider's own turn,
 * whatever the leg's length. Null when it costs nothing: not the rider's
 * turn, a mount some player cannot see, or an op from before walked legs or
 * attached tokens recorded what they took. The cost lands on the rider's
 * own path, which only the DM and the rider's owners receive, and they
 * always see their own rider. So only the mount is a private input: like
 * turn sharing (7.1) the cost reads only a mount every player sees, and a
 * hidden mount leaves the leg an ordinary one (8.0). A hidden rider, such
 * as an invisible PC, still pays.
 */
export function mountCost(tx: Tx, rider: Token, mount: Token): number | null {
  if (!walksRoutes(tx.env.opVersion) || !attaches(tx.env.opVersion)) return null;
  // A player's copy predicts a waiting move on a turn the DM hid by the path it holds, as withPath does (hiddenTurnOf).
  const turn = turnUnderWay(tx.state.encounter) ?? hiddenTurnOf(tx.state.encounter, rider);
  if (!turn || turn.tokenId !== rider.id) return null;
  if (!inSightOfNonOwners(tx.state, mount, tx.env)) return null;
  return Math.floor((speedsOf(tx.state, rider)?.walk ?? 0) / 2);
}

/** Whether every player sees a token as the op finds the room, by its envelope: what a walk off a holder reads (rules/attach.ts walkerFor). */
function seenNow(tx: Tx): (t: { id: string }) => boolean {
  return (t) => {
    const token = ownEntry(tx.state.tokens, t.id);
    return token !== undefined && inSightOfNonOwners(tx.state, token, tx.env);
  };
}

/**
 * Getting off a ride on the rider's turn (docs/design/design-v1-attach.md 7.3):
 * from the seat to the first spot of the walk clear of the mount costs half
 * its Speed, and the rest of the leg what any leg costs, along the rest of
 * its route when it has one, two stops when the two differ.
 */
export function dismounted(tx: Tx, rider: Token, next: Token, mount: Token, judged: Judged, cost: number, route?: readonly RoutePiece[]): Token {
  // It walks off on the ground, crossing only its mount's inner ledges, where its mount stands on it (rules/attach.ts walkerFor), as the drag searched it,
  // from the ground under its own footprint (movement.ts walkFrom).
  const walking = walkerFor(tx.state, rider, seenNow(tx), { opVersion: tx.env.opVersion, to: next });
  const from = { x: rider.x, y: rider.y, elevation: walkFrom(tx.state.buildChunks, walking).elevation };
  const points = route ? routePoints(tx.state.buildChunks, walking, route, next.elevation) : [from, { x: next.x, y: next.y, elevation: next.elevation }];
  // The same split a drag's band reads (rules/dismount.ts dismountCost), so the preview and the stored stops agree.
  const split = dismountSplit(gridOfToken(tx.state, rider), tx.state, walking, mount, points, route);
  const off: Token = { ...next, ...split.off };
  const first = withPath(tx, rider, off, judgedIn(tx, [off]), false, split.prefix, undefined, cost);
  // From op version 63 a rest that leaves the first clear spot and comes back to it is a leg all the same (review HEXOP-ASTRA-7).
  const back = walksThatReturn(tx.env.opVersion) && restLeaves(split);
  return (split.whole || sameSpot(off, next)) && !back ? first : withPath(tx, first, next, judged, false, split.rest);
}

/**
 * The token after a move, with the move on its path when it is the active
 * creature's on its own turn (features section 4), whoever moved it. The
 * turn passing writes no token, so the first move of a turn finds no path
 * of this turn and starts one where the turn began. A move outside its
 * turn, or to another scene, drops the path, which counts as empty by then
 * anyway. A move to another floor of the same scene, by an op of the
 * stairs' version (floorLinksOps), folds the turn's legs into the path's
 * `prior` and starts the path again where it lands
 * (docs/design/design-v1-floors.md phase 2, 5.3): a climb's own leg, `climb`,
 * follows as a second stop on the same spot. A change of facing alone is
 * not movement and leaves it be.
 *
 * A change of the footprint is not movement either
 * (docs/design/design-v1-token-window.md 8.7) where it is not a move: a resize,
 * wherever it leaves the creature, and a squeeze taken or left in place,
 * as a same-size update or a group's resize to the size a member already
 * has does when it clears a squeeze. Each appends an uncounted stop where
 * it leaves the creature, even in place, since a squeezed footprint is
 * read centered and unsnapped and a full one snapped, so the two differ
 * by up to half a square where nothing moved. Whenever the footprint
 * changes, by those or by a move into or out of a squeeze, every earlier
 * stop that holds no footprint takes the old one, squeeze and all, so each
 * leg keeps the feet and the look it had: a stop is read with the
 * footprint now unless it holds its own. Ops stored before version 6 did
 * neither (`resizeStop`), and replay as they were.
 */
export function withPath(
  tx: Tx,
  before: Token,
  after: Token,
  judged: Judged,
  uncounted = false,
  route?: readonly RoutePiece[],
  carried?: Pick<MovedToken, "route" | "trace" | "carried">,
  cost?: number,
  climb?: { moved: number; cost: number },
  landed?: true,
): Token {
  const floors = after.sceneId !== before.sceneId;
  if (floors && !(floorLinksOps(tx.env.opVersion) && sameScene(tx.state, before.sceneId, after.sceneId))) return withoutPath(after);
  // From op version 64 a creature a move carries, or a fall or trapdoor lands (`landed`), keeps the path it had outside its
  // turn, which no viewer reads, so a player's move writes nothing of a hidden passenger's but its pose (D-261119-016).
  const keepsOld = opensOps(tx.env.opVersion) && (carried !== undefined || landed === true);
  const from = footprintSize(before);
  const to = footprintSize(after);
  const sinceV6 = resizeStop(tx.env.opVersion);
  const resized = (from.w !== to.w || from.h !== to.h) && sinceV6;
  const reshaped = resized || (sinceV6 && isSqueezed(before) !== isSqueezed(after));
  const inPlace = sameSpot(before, after);
  // From op version 63 a walk that left its start and came back is a leg of the turn all the same, a carried one or the token's
  // own route (reviews HEXOP-ASTRA-5, HEXOP-ASTRA-7).
  const returned = walksThatReturn(tx.env.opVersion) && (carried !== undefined ? leftStart(carried) : route?.some(([x, y]) => x !== before.x || y !== before.y) === true);
  if (!floors && !reshaped && inPlace && !returned) return after;
  const encounter = tx.state.encounter;
  let turn = turnUnderWay(encounter);
  if (!turn) {
    // A player's copy lacks the start of a turn they could not see begin (design 7.3), so their device cannot tell this
    // turn's path from an earlier one's. It leaves the active creature's path for the server's answer.
    const active = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
    if (active?.tokenId === after.id) return after;
    const hidden = hiddenTurnOf(encounter, before);
    if (!hidden) return keepsOld ? after : withoutPath(after);
    turn = hidden;
  }
  // A controlled mount sharing its rider's turn moves on its own path then (docs/design/design-v1-attach.md 7.2), from op version 14.
  const mount = turn.tokenId !== after.id && attaches(tx.env.opVersion) && sharesTurn(tx.state, after.id, turn);
  // A mount's path this turn outlives a move that shares no turn, which records nothing. From op version 65 the op that ends its
  // share takes the path off (attach.ts settleMounts), so a remount the same turn starts a fresh one (7.2). Before then it went on.
  // On another floor its stops would lie on the floor it left, so a change of floor drops it, as a change of scene does.
  if (turn.tokenId !== after.id && !mount) return keepsOld || (!floors && attaches(tx.env.opVersion) && before.path?.turn === turn.seq) ? after : withoutPath(after);
  // A row that marks time had its movement on its rider's turn, so its moves there are outside its turn (7.1).
  if (!mount && attaches(tx.env.opVersion) && marksTime(encounter, turn.entryId)) return withoutPath(after);
  // Since op version 13 every leg records what it took, and full paths join by those sums (walksRoutes).
  const walked: Walked | undefined = walksRoutes(tx.env.opVersion) ? { token: after, rules: tx.state.meta.settings, grid: gridOfToken(tx.state, after) } : undefined;
  // A mount's path starts where it stood before its first move this turn, since the turn's start is its rider's.
  const first = !mount && turn.sceneId === before.sceneId ? [startStop(turn)] : [];
  let path: TokenPath = before.path?.turn === turn.seq ? before.path : { turn: turn.seq, stops: first };
  if (floors) return { ...after, path: foldedPath(tx, path, before, after, judged, mount, walked!, carried === undefined ? climb : undefined) };
  // Every move of the creature this turn is a leg, so the last stop is where it stood. The check keeps a stop from being skipped if not.
  const last = path.stops[path.stops.length - 1];
  if (!last || !sameSpot(last, before)) {
    // A mount moved between two shares of the turn: that move shared no turn, so its leg does not count.
    const gap = stopAt(judged.before, before, tx.env);
    path = withStop(path, mount && last ? { ...gap, uncounted: true } : gap, undefined, walked);
  }
  // Where it stops is judged as the finished move will be: with it and every token moving with it there, their lights too.
  let stop = stopAt(judged.after(), after, tx.env);
  if (reshaped) {
    const old = stopFootprint(before);
    path = keepPrior(path, path.stops.map((s): PathStop => (s.footprint ? s : { ...s, footprint: old })));
  }
  if (walked) stop = walkedStop(tx, path, stop, before, after, judged, route, carried);
  // Getting on or off a mount costs what the rules say whatever the leg (docs/design/design-v1-attach.md 7.3), set before the stop joins the path.
  if (cost !== undefined) stop = { ...stop, cost };
  // A leg a holder's move took the creature along never counts, and only the DM learns how it was made (7.2).
  if (carried) stop = { ...stop, uncounted: true, carried: true };
  const counts = !resized && !(reshaped && inPlace) && !uncounted;
  return { ...after, path: withStop(path, counts ? stop : { ...stop, uncounted: true }, to, walked) };
}

/**
 * The path after a change of floor within one scene
 * (docs/design/design-v1-floors.md phase 2, 5.2, 5.3): the legs so far, the
 * step from the last stop to where it stood included, go into `prior`, and
 * the path starts again where it lands, marked seen by the same rule as any
 * stop. A climb adds its own leg as a second stop on that spot, holding the
 * climb's feet, which no viewer reads from geometry: two stops on one spot
 * are 0 ft apart, so players who do not own it learn no height.
 */
function foldedPath(tx: Tx, path: TokenPath, before: Token, after: Token, judged: Judged, mount: boolean, walked: Walked, climb: { moved: number; cost: number } | undefined): TokenPath {
  const last = path.stops[path.stops.length - 1];
  if (!last || !sameSpot(last, before)) {
    const gap = stopAt(judged.before, before, tx.env);
    path = withStop(path, mount && last ? { ...gap, uncounted: true } : gap, undefined, walked);
  }
  const prior = foldPrior(gridOfToken(tx.state, before), before, path, walked.rules);
  const landing = stopAt(judged.after(), after, tx.env);
  return { turn: path.turn, prior, stops: climb ? [landing, { ...landing, moved: climb.moved, cost: climb.cost }] : [landing] };
}

/**
 * The turn a player's copy walks a creature in while a row they cannot see
 * acts, when the copy holds the creature's path: the projection sends a
 * path then only for its owners' own creature on its own turn, on a row
 * the DM hid from them (project.ts projectPathCtx, review AT-HIDDENPATH).
 * So a move the device predicts before the server answers goes on with
 * that path, as the store goes on with it, and a second drag or arrow
 * press reads its legs and their diagonals (review FU20A-OP-4), and what
 * getting on or off a mount costs (mountCost, review FU20A-ASTRA-6). Only a
 * player's projection marks a turn started with no acting row
 * (Encounter `started`), so the server's own state never takes this, and
 * nothing it stores changes. Null otherwise.
 */
export function hiddenTurnOf(encounter: RoomState["encounter"], before: Token): (TurnStart & { seq: number }) | null {
  if (encounter?.started !== true || encounter.activeEntryId !== null || !before.path) return null;
  return { entryId: "", tokenId: before.id, sceneId: before.sceneId, x: before.x, y: before.y, elevation: before.elevation, seq: before.path.turn };
}

/** Whether the row marks time this round: its mount shared a rider's turn in it (docs/design/design-v1-attach.md 7.1). */
function marksTime(encounter: RoomState["encounter"], entryId: string): boolean {
  const row = encounter?.entries.find((e) => e.id === entryId);
  return row?.markRound !== undefined && row.markRound === encounter!.round;
}

/**
 * Whether a token is a controlled mount sharing the turn under way
 * (docs/design/design-v1-attach.md 7.1): it joined the turn's list, and the turn's
 * creature still rides it, by controlled rides all the way up its chain.
 */
export function sharesTurn(state: RoomState, mountId: string, turn: TurnStart): boolean {
  const mounts = turn.mounts;
  if (!mounts?.includes(mountId)) return false;
  const seen = new Set<string>();
  let rider = ownEntry(state.tokens, turn.tokenId);
  while (rider && !seen.has(rider.id)) {
    seen.add(rider.id);
    const link = rider.attached;
    const holder = link?.kind === "ride" && link.steer ? holderOf(state.tokens, rider) : undefined;
    if (!holder || !mounts.includes(holder.id)) return false;
    if (holder.id === mountId) return true;
    rider = ownEntry(state.tokens, holder.id);
  }
  return false;
}

/**
 * The new stop with what its leg took (docs/design/design-v1-movement.md 6.2):
 * `moved`, `cost` and `diag` by one pure rule from the op's route, or from
 * the plain straight leg's geometry, with the 5-10-5 count running on from
 * the turn's counted legs. A Swim Speed, which only the DM and the owners
 * receive, takes the swimming foot off `cost` alone. The route's corners
 * are `via`, and `routeSeen` marks a leg players who do not own the token
 * saw at every spot, before and after the move (7.2). On a hex scene a
 * plain leg's feet are the hex steps between its ends' reference hexes, and
 * its spots stand on the hex line between them
 * (docs/design/design-v1-hex-grids.md 4.2 and 4.4).
 */
function walkedStop(tx: Tx, path: TokenPath, stop: PathStop, before: Token, after: Token, judged: Judged, route: readonly RoutePiece[] | undefined, plan?: Pick<MovedToken, "route" | "trace" | "carried">): PathStop {
  // Its way as every reader of it reads it (rules/moveLeg.ts wayOf): a rider a dropped seat moves at the walk's end was carried on
  // her own seat until she arrived, which `after` holds (review HEXOP-ASTRA-2).
  const carried = plan ? wayOf(plan) : undefined;
  const rules = tx.state.meta.settings;
  const grid = gridOfToken(tx.state, after);
  const from = path.stops[path.stops.length - 1]!;
  // The 5-10-5 count runs on from what the turn's earlier floors took (docs/design/design-v1-floors.md phase 2, 5.4).
  const counter = pathCounters(grid, after, path.stops, rules, priorDiag(path));
  const walker = walkerFor(tx.state, before, seenNow(tx), { opVersion: tx.env.opVersion, to: after });
  let taken: LegCost;
  // The walk's trace (route.ts WalkTrace): its own, its route's or the straight leg's, or its holder's taking it along.
  let trace: WalkTrace;
  if (carried) {
    // Carried, its feet are its holder's walk offset by its place, and it took nothing off its own speed: no cost, no corners (M13).
    trace = carried.trace;
    const still = carried.route.slice(1).map(() => ({ extra: 0, swim: 0 as const }));
    // On hexes they are the hex steps it was taken, as its holder's own walk counts them.
    taken = grid.shape === "hex" ? hexRouteFeet(grid, walker, carried.route, isSqueezed(after), still, rules, counter, { swimSpeed: false }) : routeFeet(carried.route, still, rules, counter, { swimSpeed: false, step: snapStep(before) });
  } else if (route) {
    trace = routeWalkers(tx.state.buildChunks, walker, route, after.elevation);
    const swimSpeed = (speedsOf(tx.state, before)?.swim ?? 0) > 0;
    const extras = route.map(([, , extra, swim]) => ({ extra, swim }));
    // On hexes a piece's feet are its hex steps (docs/design/design-v1-hex-grids.md 4.3), its stops read as the walk stands there.
    taken = grid.shape === "hex" ? hexRouteFeet(grid, walker, pointsOf(trace), isSqueezed(after), extras, rules, counter, { swimSpeed }) : routeFeet(pointsOf(trace), extras, rules, counter, { swimSpeed, step: snapStep(before) });
  } else {
    trace = routeWalkers(tx.state.buildChunks, walker, [[after.x, after.y, 0, 0]], after.elevation);
    // From where the walk starts, on the ground under its footprint off a holder on the ground, as a route's first piece does (movement.ts walkFrom).
    taken = straightCost(grid, after, { ...from, elevation: trace[0]!.elevation }, stop, rules, counter);
  }
  const walk = carried ? [...carried.route] : pointsOf(trace);
  const out: PathStop = carried ? { ...stop, moved: taken.moved } : { ...stop, moved: taken.moved, cost: taken.cost };
  if (taken.diag[0] !== 0 || taken.diag[1] !== 0) out.diag = taken.diag;
  if (route && route.length > 1) out.via = route.slice(0, -1).flatMap(([x, y]) => [x, y]);
  // Each spot with the footprint the walk's trace has there, squeezed where it ends as it will be (route.ts onTrace). Ops
  // before version 14 read the full footprint between its ends, squeezed only where it starts.
  const walkSpots = attaches(tx.env.opVersion)
    ? routeWalk(grid, trace, judged.before, undefined, { endSqueezed: isSqueezed(after) }).map((p) => ({ ...p, squeezed: p.squeezed ?? isSqueezed(onTrace(trace, p.progress[0], p.progress[1] === p.progress[2] && p.progress[2] > 0, after)) }))
    : routeWalkBeforeV14(walk, walker, judged.before).map((p, i, all) => ({ ...p, squeezed: i === all.length - 1 ? isSqueezed(after) : i === 0 && isSqueezed(before) }));
  const spots = plan?.carried && walkSpots.length > 0 ? [...walkSpots.slice(0, -1), { ...walkSpots[walkSpots.length - 1]!, x: after.x, y: after.y }] : walkSpots;
  if (seenAtEvery(judged.before, after, spots, tx.env) && seenAtEvery(judged.after(), after, spots, tx.env)) out.routeSeen = true;
  return out;
}

function pointsOf(trace: WalkTrace): RoutePoint[] {
  return trace.map(({ x, y, elevation }) => ({ x, y, elevation }));
}

/** The speeds the token's actor holds: its own, or its character's. */
export function speedsOf(state: RoomState, token: Token): Actor["speeds"] | undefined {
  return "inline" in token.actor ? token.actor.inline.speeds : ownEntry(state.characters, token.actor.ref)?.actor.speeds;
}

/** A path's first stop, where its turn began, with the turn start's marks of who saw it, its list included (docs/design/design-v1-per-player-vision.md 6.5). */
export function startStop(turn: TurnStart): PathStop {
  return { x: turn.x, y: turn.y, elevation: turn.elevation, ...(turn.seen ? { seen: true as const } : {}), ...(turn.seenBy ? { seenBy: turn.seenBy } : {}) };
}

/** A stop where the token stands in `state`, marked seen by the turn start's rule (design 7.3, project.ts seenMark). */
function stopAt(state: RoomState, token: Token, env: Env): PathStop {
  return { x: token.x, y: token.y, elevation: token.elevation, ...seenMark(state, token, env, "anywhere") };
}

function withoutPath(token: Token): Token {
  if (token.path === undefined) return token;
  const { path: _path, ...rest } = token;
  return rest;
}

/** A holder's move takes its group along (docs/design/design-v1-attach.md 8.2), every stop judged with all of them where they end. */
export function tokenMove(tx: Tx, op: OpOf<"token.move">): void {
  const along = carriedAlong(tx, op);
  const moved = movedToken(tx, op);
  const judged = judgedIn(tx, [moved.next, ...along.map((c) => c.next)]);
  placeMoved(tx, moved, judged);
  placeCarried(tx, along, judged);
}

/** Every token is placed first, so each stop is judged with the whole group where it stood or where it ends. */
export function tokenMoveMany(tx: Tx, op: OpOf<"token.moveMany">): void {
  const seen = new Set<string>();
  const moves = op.moves.map((move) => {
    if (seen.has(move.tokenId)) throw invalid("a token appears twice");
    seen.add(move.tokenId);
    return movedToken(tx, move);
  });
  const along = carriedAlong(tx, op);
  const judged = judgedIn(tx, [...moves.map((m) => m.next), ...along.map((c) => c.next)]);
  for (const moved of moves) placeMoved(tx, moved, judged);
  placeCarried(tx, along, judged);
}

/** The refusal of "Last move uses no Speed" on a resize's leg or a squeeze's in place, which is no move and counts no movement. */
export const RESHAPE_NOT_A_MOVE = "its last change was to its size or squeeze, not a move";

/**
 * "Last move uses no Speed" (features section 4): the last leg of the active
 * creature's path this turn stops counting against its speed, or counts
 * again. A shove, Misty Step or a teleport moves a creature without using
 * its movement. Only the last leg, the move just made, since the button
 * sits beside the move's own undo.
 */
export function tokenCountLeg(tx: Tx, op: OpOf<"token.countLeg">): void {
  const token = tx.token(op.tokenId);
  const path = pathThisTurn(tx.state.encounter, token);
  const last = path?.stops[path.stops.length - 1];
  if (!path || !last || path.stops.length < 2) throw invalid("it has not moved this turn");
  // A resize's leg, or a squeeze's in place, never counts (docs/design/design-v1-token-window.md 8.7). Only paths from version 6 on hold one, so replay is unchanged.
  if (reshapeLeg(path.stops[path.stops.length - 2]!, last, stopFootprint(token))) throw invalid(RESHAPE_NOT_A_MOVE);
  if ((last.uncounted !== true) === op.counts) return;
  // A carried leg counted is the table's choice, and loses its mark, so no refusal says how the leg was made (7.2).
  const { uncounted: _uncounted, carried: _carried, ...counted } = last;
  const stops = [...path.stops.slice(0, -1), op.counts ? counted : { ...counted, uncounted: true as const }];
  tx.write(keys.token(token.id), { ...token, path: keepPrior(path, stops) });
}

export function characterCreate(tx: Tx, op: OpOf<"character.create">): void {
  const input = op.character;
  if (ownEntry(tx.state.characters, input.id)) throw invalid("character already exists");
  if (input.actor.blockId !== undefined) throw invalid(BLOCK_OF_ITS_CHARACTER);
  if (input.actor.wildShape !== undefined && input.actor.srdId === undefined) throw invalid(WILD_SHAPE_ALONE);
  const character: Character = {
    id: input.id,
    rev: 0,
    ownerIds: input.ownerIds,
    name: input.name,
    size: input.size,
    actor: input.actor,
  };
  if (input.defaultImage !== undefined) character.defaultImage = input.defaultImage;
  if (input.level !== undefined) character.level = input.level;
  if (input.stats !== undefined) character.stats = input.stats;
  if (input.party !== undefined) character.party = input.party;
  tx.write(keys.character(character.id), withPcActorNumbers(character));
}

export function characterUpdate(tx: Tx, op: OpOf<"character.update">): void {
  const character = tx.character(op.characterId);
  if (op.fromToken !== undefined && !givesToPage(tx.state, op.fromToken, character.id)) return;
  const p = op.patch;
  const next: Character = { ...character };
  if (p.name !== undefined) next.name = p.name;
  if (p.size !== undefined) next.size = p.size;
  if (p.ownerIds !== undefined) next.ownerIds = p.ownerIds;
  setOrDelete(next, "defaultImage", p.defaultImage);
  setOrDelete(next, "level", p.level);
  // Asked only where the patch names it, so no other edit, a player's own included, takes a character out of the party.
  if (p.party !== undefined) setOrDelete(next, "party", p.party ? true : null);
  // The list replaces the old one whole, and an empty one is stored as none. No SRD data is read, so replay never depends on it (docs/design/design-v1-known-forms.md 3.2).
  if (p.knownForms !== undefined) setOrDelete(next, "knownForms", p.knownForms.length > 0 ? p.knownForms : null);
  if (p.stats === null) delete next.stats;
  else if (p.stats !== undefined) {
    next.stats = applyPcStatsPatch(character.stats ?? EMPTY_PC_STATS, p.stats);
    // The patch's own bound holds what it sends. What it keeps from the block may still take the whole past it.
    if (!pcStatsFits(next.stats)) throw new Refuse("quota", pcStatsTooBig(next.name));
  }
  if (syncsFromDdb(tx.env.opVersion)) syncRecord(next, p.ddbSync, p.stats === null, tx.env.at);
  if (p.resources !== undefined) setOrDelete(next, "resources", p.resources.length > 0 ? keptResources(character.resources, p.resources) : null);
  // The classes whole (docs/design/design-v1-slots.md 6): the spent counts clamp to their counts in the same write, a re-sync's
  // Undo puts its exact spent counts back within them, and an empty list removes the classes and every spent count.
  if (p.classes !== undefined) {
    setOrDelete(next, "classes", p.classes.length > 0 ? p.classes : null);
    setOrDelete(next, "spent", spentWithin(p.spent ?? character.spent, next.classes) ?? null);
  }
  // Written before the actor patch, which reads whether the character ends the op with a block.
  tx.write(keys.character(character.id), next);
  // Whoever plays the character plays its companions, on every scene (docs/design/design-v1-combat-flow.md 3.6.4).
  if (p.ownerIds !== undefined) syncOwners(tx, [character.id]);
  if (p.actor) {
    const resolved = tx.resolveActor({ characterId: character.id });
    const r = applyActorPatch(tx, resolved, p.actor);
    tx.putActor(resolved, r.actor);
    tx.addActorEvents(resolved, r.events);
  }
  // Initiative and Passive Perception follow the block after every edit, a level's included (docs/design/design-v1-pc-stats.md 3.5).
  const after = tx.character(character.id);
  const derived = withPcActorNumbers(after);
  if (derived !== after) tx.write(keys.character(character.id), derived);
}

/**
 * A character's class resources as an update sends them, whole and in order
 * (docs/design/design-v1-combat-controls.md 3.1): one sent with no count spent
 * keeps its own by id, at most its new count, and a new one starts with
 * none spent. A sync's Apply, its Undo and the editor's Save send the count
 * of a resource whose count they set (docs/design/design-v1-ddb-resources.md 5),
 * which it takes. Older ops never send one, so they replay as before.
 */
function keptResources(before: readonly ClassResource[] | undefined, sent: NonNullable<CharacterPatch["resources"]>): ClassResource[] {
  return resourcesAfter(before, sent);
}

/**
 * A character's D&D Beyond sync record as a patch leaves it
 * (docs/design/design-v1-resync.md 4): stored as sent, with a stamp as `at` when
 * the patch has none, which a sync's never has. Removing the block removes
 * the record too, since its base then describes no block. The record may
 * still name rolls the block no longer holds.
 *
 * An `at` the patch sends is an earlier server stamp, as Undo puts back.
 * One more than a day past the op's time is refused, so no stored record
 * is from the future, which an import would have to change. The op's time
 * is the envelope's, so replay decides the same.
 */
function syncRecord(next: Character, record: DdbSyncPatch | null | undefined, blockRemoved: boolean, at: string): void {
  if (blockRemoved || record === null) {
    delete next.ddbSync;
    return;
  }
  if (record === undefined) return;
  if (record.at !== undefined && syncAtAhead(record.at, Date.parse(at))) throw new Refuse("invalid", SYNC_AT_AHEAD);
  const stored: DdbSync = { ...record, at: record.at ?? syncStamp(at, next.ddbSync?.at) };
  if (serializedBytes(stored) > LIMITS.ddbSyncBytes) throw new Refuse("quota", `${next.name}'s sync record would be too large to save.`);
  next.ddbSync = stored;
}

/**
 * The `at` `syncRecord` wrote on a record that came without one, read from
 * the state the op left, for the op's answer. A re-sync's Undo expects
 * exactly that record, so its sender learns the `at` from the answer, never
 * from a view that may already hold another device's later sync
 * (docs/design/design-v1-resync.md 3.4).
 */
export function stampedAt(op: Op, after: RoomState): string | undefined {
  if (op.t !== "character.update" || !op.patch.ddbSync || op.patch.ddbSync.at !== undefined) return undefined;
  return ownEntry(after.characters, op.characterId)?.ddbSync?.at;
}

/**
 * Removes a character with every token that points at it, so no token is
 * left with a dangling actor, its companions, and the stat blocks it kept
 * for them (docs/design/design-v1-companion-stat-blocks.md 3.3).
 */
export function characterDelete(tx: Tx, op: OpOf<"character.delete">): void {
  const character = tx.character(op.characterId);
  const rowsBefore = tx.state.encounter?.entries.length ?? 0;
  let tokens = 0;
  let companions = 0;
  for (const token of sortedById(Object.values(tx.state.tokens))) {
    const companion = token.companion?.of === character.id;
    if (!companion && !("ref" in token.actor && token.actor.ref === character.id)) continue;
    deleteToken(tx, token.id);
    if (companion) companions++;
    else tokens++;
  }
  const entryIds = tx.state.encounter?.entries.filter((e) => e.characterId === character.id).map((e) => e.id) ?? [];
  if (entryIds.length > 0) removeEntries(tx, entryIds);
  deleteCharacterBlocks(tx, character.id);
  tx.remove(keys.character(character.id));
  // The DM learns that a player deleted one, and what went with it, in a line only the DM's log carries: the DM cannot undo it.
  if (tx.actor.role !== "dm") {
    const rows = rowsBefore - (tx.state.encounter?.entries.length ?? 0);
    tx.addEvent({ type: "characterDeleted", characterId: character.id, memberId: tx.actor.memberId, name: character.name, tokens, companions, rows });
  }
}

/** An area is drawn on its own scene, so the token it follows must stand there too. */
function checkAttachment(tx: Tx, sceneId: string, tokenId: string): void {
  if (tx.token(tokenId).sceneId !== sceneId) throw invalid("an attached area must be on its token's scene");
}

export function templateCreate(tx: Tx, op: OpOf<"template.create">): void {
  const input = op.template;
  if (ownEntry(tx.state.templates, input.id)) throw invalid("template already exists");
  tx.scene(input.sceneId);
  if (input.attachedTo !== undefined) checkAttachment(tx, input.sceneId, input.attachedTo);
  if (input.casterId !== undefined) tx.token(input.casterId);
  const template: AreaTemplate = { ...input, rev: 0 };
  tx.write(keys.template(template.id), template);
}

export function templateUpdate(tx: Tx, op: OpOf<"template.update">): void {
  const template = ownEntry(tx.state.templates, op.templateId);
  if (!template) throw gone("template");
  const p = op.patch;
  const next: AreaTemplate = { ...template };
  if (p.shape !== undefined) next.shape = p.shape;
  if (p.size !== undefined) next.size = p.size;
  if (p.origin !== undefined) next.origin = p.origin;
  if (p.yaw !== undefined) next.yaw = p.yaw;
  if (p.includeOrigin !== undefined) next.includeOrigin = p.includeOrigin;
  if (p.color !== undefined) next.color = p.color;
  if (p.visibility !== undefined) next.visibility = p.visibility;
  setOrDelete(next, "width", p.width);
  setOrDelete(next, "height", p.height);
  setOrDelete(next, "pitch", p.pitch);
  setOrDelete(next, "faceOffset", p.faceOffset);
  setOrDelete(next, "anchor", p.anchor);
  setOrDelete(next, "footprint", p.footprint);
  setOrDelete(next, "triggers", p.triggers);
  setOrDelete(next, "oncePerTurn", p.oncePerTurn);
  setOrDelete(next, "slows", p.slows);
  setOrDelete(next, "label", p.label);
  setOrDelete(next, "spell", p.spell);
  if (p.attachedTo !== undefined && p.attachedTo !== null) checkAttachment(tx, template.sceneId, p.attachedTo);
  if (p.casterId !== undefined && p.casterId !== null) tx.token(p.casterId);
  setOrDelete(next, "attachedTo", p.attachedTo);
  setOrDelete(next, "casterId", p.casterId);
  tx.write(keys.template(template.id), next);
}

export function templateDelete(tx: Tx, op: OpOf<"template.delete">): void {
  if (!ownEntry(tx.state.templates, op.templateId)) throw gone("template");
  tx.remove(keys.template(op.templateId));
}

export function drawingCreate(tx: Tx, op: OpOf<"drawing.create">): void {
  const input = op.drawing;
  if (ownEntry(tx.state.drawings, input.id)) throw invalid("drawing already exists");
  tx.scene(input.sceneId);
  if (input.kind === "ruler") {
    const stops = input.points.length / 2;
    if (!Number.isInteger(stops) || stops < 2 || stops > MAX_RULER_STOPS) throw invalid(`a kept ruler has 2 to ${MAX_RULER_STOPS} stops`);
    if (input.anchors !== undefined && input.anchors.length !== stops) throw invalid("a kept ruler names one token or none for each stop");
    if (input.z !== undefined) {
      if (input.z.length !== stops) throw invalid("a kept ruler names one ground height for each stop");
      // A stop on a token stands at the token's height, so a ground height there would measure from the wrong place.
      if (input.z.some((feet, i) => feet !== 0 && input.anchors?.[i] != null)) throw invalid("a kept ruler's stop on a token stands on no ground");
    }
  } else if (input.walk !== undefined) {
    throw invalid("only a kept ruler walks");
  } else if (input.anchors !== undefined) {
    throw invalid("only a kept ruler stands on tokens");
  } else if (input.z !== undefined) {
    throw invalid("only a kept ruler stands on the ground");
  }
  const drawing: Drawing = { ...input, rev: 0 };
  tx.write(keys.drawing(drawing.id), drawing);
}

export function drawingDelete(tx: Tx, op: OpOf<"drawing.delete">): void {
  if (!ownEntry(tx.state.drawings, op.drawingId)) throw gone("drawing");
  tx.remove(keys.drawing(op.drawingId));
}

/**
 * From op version 61 a player's clear takes only their drawings their own
 * copy holds (shared/limits.ts drawingHeld), so a drawing the DM hid, or a
 * kept ruler on a creature out of their sight, stays, and the clear's undo
 * never brings back what the copy lacked. Ops stored before cleared every
 * drawing of theirs and replay so.
 */
export function drawingClear(tx: Tx, op: OpOf<"drawing.clear">): void {
  tx.scene(op.sceneId);
  const view = tx.actor.role === "player" && playerLimitsOps(tx.env.opVersion) ? seatView(tx.state, tx.actor.memberId, tx.env) : null;
  for (const drawing of sortedById(Object.values(tx.state.drawings))) {
    if (drawing.sceneId !== op.sceneId) continue;
    if (op.scope === "own" && drawing.ownerId !== tx.actor.memberId) continue;
    if (view && !drawingHeld(drawing, view)) continue;
    tx.remove(keys.drawing(drawing.id));
  }
}

/** Map order is not stable across a jsonb round trip, so scans that touch entities go by id. */
export function sortedById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Nearest first and each once, so the rings and their labels never stack. */
function normalRings(rings: readonly number[]): number[] {
  return [...new Set(rings)].sort((a, b) => a - b);
}
