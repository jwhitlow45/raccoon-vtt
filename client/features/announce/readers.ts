import { compareLogIds } from "#shared/keys.ts";
import { describeEvent, type LogNames } from "#shared/logText.ts";
import type { LifeState, LogEntry, LogEvent, RoomState, Token } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { sameScene } from "#shared/rules/floors.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { positionWords } from "../../lib/cellWords.ts";
import { displayName } from "../../lib/scene.ts";
import type { Labels } from "../../lib/labels.ts";
import type { Item } from "./service.ts";
import { heightText, moveText } from "./words.ts";

/*
 * What happened, read from two confirmed states (A2 to A7). Pure, so the
 * host, the unit tests and the property test read the same rules. Nothing
 * here fetches or reads what the device's projection does not hold: a
 * token is placed only when both states hold it, and a line is read only as
 * this device's live log holds it (A10).
 */

export type View = RoomState & { meta: ProjectedState["meta"] };

/** Which creature a ref names: a character's tokens and the character itself are one creature. */
export function creatureKey(state: Pick<RoomState, "tokens">, ref: { tokenId?: string; characterId?: string }): string | null {
  if (ref.characterId !== undefined) return `c:${ref.characterId}`;
  if (ref.tokenId === undefined) return null;
  const token = state.tokens[ref.tokenId];
  if (token && "ref" in token.actor) return `c:${token.actor.ref}`;
  return `t:${ref.tokenId}`;
}

function seqOf(id: string): number {
  return Number(id.split(":")[0]);
}

/** The lines past the cursor, and the cursor moved to the newest line held (the rule CorrectionAnnouncements keeps). */
export function linesSince(cursor: string | null, log: readonly LogEntry[]): { fresh: LogEntry[]; cursor: string | null } {
  let next = cursor;
  const fresh: LogEntry[] = [];
  for (const line of log) {
    if (cursor !== null && compareLogIds(line.id, cursor) <= 0) continue;
    fresh.push(line);
    if (next === null || compareLogIds(line.id, next) > 0) next = line.id;
  }
  return { fresh, cursor: next };
}

export type LineContext = {
  names: LogNames;
  dm: boolean;
  /** The view the lines were written into, for which creature a line names. */
  state: Pick<RoomState, "tokens" | "characters">;
  /** This player's own characters, as creature keys: their `life` lines belong to the notice (A7). */
  own: ReadonlySet<string>;
  /** Seqs of the lines an own Undo or Redo answered, which its toast says (A7). */
  ownSeqs: ReadonlySet<number>;
  /** Line ids a Death save card drawn here already says (deathSaveMutes). */
  muted: ReadonlySet<string>;
  /** A line's words as the Log holds it when they are said, or null once it does not (service.ts Item `read`). */
  now(id: string): string | null;
};

type HpData = Extract<LogEvent, { type: "hp" }>;
type LifeData = Extract<LogEvent, { type: "life" }>;

/**
 * The HP and life lines to say, as the Log reads them, and the own
 * characters back on their feet, whose toast says it instead (A7). The
 * toast speaks of now, so a character who fell again inside the same batch
 * gets none, and one who got up twice gets one (D-261222-749). The HP lines
 * keep every change, as the Log does.
 */
export function lineItems(fresh: readonly LogEntry[], ctx: LineContext): { items: Item[]; backOnFeet: { key: string; text: string }[] } {
  const items: Item[] = [];
  const backOnFeet = new Map<string, { key: string; text: string }>();
  for (const line of fresh) {
    const data = line.data;
    if (data?.type !== "hp" && data?.type !== "life") continue;
    if (ctx.muted.has(line.id) || ctx.ownSeqs.has(seqOf(line.id))) continue;
    const who = creatureKey(ctx.state, data);
    if (data.type === "life") {
      if (endsWith(fresh, line, data, ctx)) continue;
      if (who !== null && ctx.own.has(who)) {
        if (data.life === "alive" && onFeet(ctx.state, who)) backOnFeet.set(who, { key: `back:${line.id}`, text: describeEvent(data, ctx.names, ctx.dm) });
        continue;
      }
    }
    items.push({ key: `line:${line.id}`, text: describeEvent(data, ctx.names, ctx.dm), channel: "room", kind: "line", read: () => ctx.now(line.id) });
  }
  return { items, backOnFeet: [...backOnFeet.values()] };
}

function onFeet(state: Pick<RoomState, "characters">, who: string): boolean {
  return state.characters[who.slice("c:".length)]?.actor.life === "alive";
}

/**
 * The lives each creature went through in these lines, in order, by its key.
 * A character who gets up and falls again inside one batch ends it as it
 * began, so the states alone hide the new fall (D-261222-749).
 */
export function livesIn(fresh: readonly LogEntry[], state: Pick<RoomState, "tokens">): Map<string, LifeState[]> {
  const out = new Map<string, LifeState[]>();
  for (const { data } of fresh) {
    if (data?.type !== "life") continue;
    const who = creatureKey(state, data);
    if (who !== null) out.set(who, [...(out.get(who) ?? []), data.life]);
  }
  return out;
}

/** A life line the same op's HP line for that creature already ends with, "(Dying)" or "(Dead)". */
function endsWith(fresh: readonly LogEntry[], line: LogEntry, data: LifeData, ctx: LineContext): boolean {
  const label = data.life === "dying" ? "Dying" : data.life === "dead" ? "Dead" : null;
  if (label === null) return false;
  const seq = seqOf(line.id);
  const who = creatureKey(ctx.state, data);
  return fresh.some((other) => {
    const d = other.data;
    return d?.type === "hp" && seqOf(other.id) === seq && (d as HpData).label === label && creatureKey(ctx.state, d) === who;
  });
}

/** A Death save card this device drew open and reachable at its last render (InitiativeStrip `shownCardsSlot`). */
export type ShownCard = { id: string; record: number; target: ActorTarget };

function actorIn(view: Pick<RoomState, "tokens" | "characters">, target: ActorTarget) {
  if ("characterId" in target) return view.characters[target.characterId]?.actor;
  const token = view.tokens[target.tokenId];
  if (!token) return undefined;
  return "inline" in token.actor ? token.actor.inline : view.characters[token.actor.ref]?.actor;
}

/**
 * The lines a Death save card already says (A7): a prompt this `ev`
 * settles on a card drawn here, with outcome `regain`, says "Rolled 20:
 * Thistle regains 1 HP.", so its op's HP line and its back on its feet line
 * are not said again. Stable and dead are never said by the card, and
 * damage at 0 HP settles no prompt, so neither mutes anything.
 */
export function deathSaveMutes(prev: Pick<RoomState, "tokens" | "characters">, next: Pick<RoomState, "tokens" | "characters">, fresh: readonly LogEntry[], shown: readonly ShownCard[]): Set<string> {
  const muted = new Set<string>();
  for (const card of shown) {
    const before = actorIn(prev, card.target)?.turnRecord;
    const after = actorIn(next, card.target)?.turnRecord;
    if (after?.id !== card.record || after.settled?.deathSave?.outcome !== "regain") continue;
    if (before?.id === card.record && before.settled?.deathSave !== undefined) continue;
    const who = creatureKey(next, "characterId" in card.target ? { characterId: card.target.characterId } : { tokenId: card.target.tokenId });
    const roll = fresh.find((line) => {
      const d = line.data;
      return d?.type === "dice" && d.rolls.some((r) => r.label === "Death save" && creatureKey(next, r) === who);
    });
    if (!roll) continue;
    const seq = seqOf(roll.id);
    for (const line of fresh) {
      const d = line.data;
      if (seqOf(line.id) !== seq || (d?.type !== "hp" && d?.type !== "life") || creatureKey(next, d) !== who) continue;
      if (d.type === "hp" || d.life === "alive") muted.add(line.id);
    }
  }
  return muted;
}

export type Place = { x: number; y: number; sceneId: string; elevation: number; where: string };

/**
 * Where each token stands that this device holds on a floor of the scene
 * shown, in cell words with height and floor (A5). A token on another
 * scene is not placed at all, so it is never said.
 */
export function placesOf(state: View, floorShown: string | null): Map<string, Place> {
  const out = new Map<string, Place>();
  if (floorShown === null || !state.scenes[floorShown]) return out;
  for (const token of Object.values(state.tokens)) {
    if (!token || !sameScene(state, token.sceneId, floorShown)) continue;
    const scene = state.scenes[token.sceneId];
    if (!scene) continue;
    const floor = token.sceneId !== floorShown ? (scene.floor?.name ?? scene.name) : undefined;
    out.set(token.id, { x: token.x, y: token.y, sceneId: token.sceneId, elevation: token.elevation, where: positionWords(sceneGrid(scene), scene.bounds, token, floor) });
  }
  return out;
}

/** The tokens that came into the copy, with where they stand, and those that left it, with null. */
export function comeAndGone(prev: ReadonlyMap<string, Place>, next: ReadonlyMap<string, Place>): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const id of prev.keys()) if (!next.has(id)) out.set(id, null);
  for (const [id, now] of next) if (!prev.has(id)) out.set(id, now.where);
  return out;
}

export type MoveContext = {
  labels: Labels;
  /** What is left of this device's own creature's turn, "5 ft left", or null. */
  left?: (token: Token) => string | null;
  /** The name a token shows on this device when the words are said, or null once it is not in the copy. */
  nameNow?: (tokenId: string) => string | null;
  seq: number;
};

/**
 * Moves and height changes between two confirmed states (A3): a token held
 * in both whose `x`, `y` or `sceneId` changed moves, and one whose
 * `elevation` alone changed changes height. A size, squeeze or nudge change
 * is never a move, and a token that appears or leaves says nothing.
 */
export function moveItems(prev: ReadonlyMap<string, Place>, next: ReadonlyMap<string, Place>, view: View, ctx: MoveContext): Item[] {
  const items: Item[] = [];
  for (const [id, now] of next) {
    const was = prev.get(id);
    const token = view.tokens[id];
    if (!was || !token) continue;
    const name = displayName(token, ctx.labels);
    const left = ctx.left?.(token) ?? null;
    const moved = moveText(name, now.where, left);
    const { nameNow } = ctx;
    const reading = (words: (name: string) => string) => () => {
      const shown = nameNow!(id);
      return shown === null ? null : words(shown);
    };
    const movedRead = nameNow ? reading((shown) => moveText(shown, now.where, left)) : undefined;
    if (was.x !== now.x || was.y !== now.y || was.sceneId !== now.sceneId) {
      items.push({ key: `move:${id}:${ctx.seq}`, text: moved, channel: "room", kind: "move", settle: id, where: now.where, ...(movedRead ? { read: movedRead } : null) });
    } else if (was.elevation !== now.elevation) {
      items.push({ key: `move:${id}:${ctx.seq}`, text: heightText(name, now.elevation), movedText: moved, channel: "room", kind: "move", settle: id, where: now.where, ...(movedRead ? { movedRead, read: reading((shown) => heightText(shown, now.elevation)) } : null) });
    }
  }
  return items;
}

export type OwnLife = { characterId: string; name: string; life: Exclude<LifeState, "alive">; row: boolean; lineId: string | null };

/**
 * The player's own characters that are not on their feet (FE-10, D-160):
 * characters only, so a companion or a summoned creature gets no notice.
 * `lineId` is the newest life line for that state the live log holds, which
 * the acknowledgment marks while the line is there.
 */
export function ownLives(state: View, memberId: string | null): OwnLife[] {
  if (memberId === null) return [];
  const out: OwnLife[] = [];
  for (const character of Object.values(state.characters)) {
    // Another player's character comes without its owners in this player's copy.
    if (!character || !character.ownerIds?.includes(memberId)) continue;
    const life = character.actor.life;
    if (life === "alive") continue;
    const key = `c:${character.id}`;
    let lineId: string | null = null;
    for (const line of state.log) {
      const d = line.data;
      if (d?.type === "life" && d.life === life && creatureKey(state, d) === key && (lineId === null || compareLogIds(line.id, lineId) > 0)) lineId = line.id;
    }
    const row = (state.encounter?.entries ?? []).some((e) => e.characterId === character.id || (e.tokenId !== undefined && creatureKey(state, { tokenId: e.tokenId }) === key));
    out.push({ characterId: character.id, name: character.name, life, row, lineId });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.characterId.localeCompare(b.characterId));
}

/** The creature keys of the player's own characters. */
export function ownCreatures(state: Pick<RoomState, "characters">, memberId: string | null): Set<string> {
  const out = new Set<string>();
  if (memberId === null) return out;
  for (const character of Object.values(state.characters)) if (character?.ownerIds?.includes(memberId)) out.add(`c:${character.id}`);
  return out;
}
