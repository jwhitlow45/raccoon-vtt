import { clockNow, lineDate } from "./calendar.ts";
import { dayApartDates, dmCharacters } from "./migrate.ts";
import { keys, parseKey, readEntity } from "./keys.ts";
import type { Character, ClockLogEvent, CorrectionWitness, LineParts, LogEvent, PcRoll, RoomState, Token, Viewer } from "./model.ts";
import { ownsCharacter, ownsToken, projectEntityForOp, stableStringify } from "./project.ts";
import { coveredToken } from "./players.ts";
import type { Env } from "./reducer/tx.ts";
import { unknownOnPass } from "./rules/pcStats.ts";
import type { CorrectionLogEvent, HistoryDirection, HistoryScope } from "./undoContract.ts";
import { ownEntry } from "./records.ts";
import { cutText } from "./storable.ts";

const ACTOR_FIELDS = ["hp", "hpLabel", "hpBar", "life", "ac", "speeds", "initBonus", "initScore", "passivePerception", "senses", "creatureType", "cr", "xp", "srdId", "blockId", "wildShape", "effects", "deathSaves", "legendary", "uses", "hurt"];
const POSE_FIELDS = ["sceneId", "x", "y", "elevation", "rotation", "size", "w", "h", "squeeze", "nudge", "path", "attached"];
type Value = Record<string, unknown>;

function object(value: unknown): Value {
  return value !== null && typeof value === "object" ? value as Value : {};
}

function pick(value: Value, fields: readonly string[]): Value {
  return Object.fromEntries(fields.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]));
}

function without(value: Value, fields: readonly string[]): Value {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key)));
}

function mechanics(key: string, projected: Value, owner: boolean): Value {
  const kind = parseKey(key)?.kind;
  if (kind === "companionBlock") return without(projected, ["id", "rev", "characterId", "fromSrd", "name", "defaultImage"]);
  const actor = object(projected.actor);
  const actorFields = pick(kind === "token" ? object(actor.inline) : actor, ACTOR_FIELDS);
  if (Array.isArray(actorFields.effects)) actorFields.effects = actorFields.effects.map((effect) => without(object(effect), ["id", "due", "color", "glyph"]));
  const out: Value = { actor: actorFields };
  if (owner) out.prompts = pick(object((kind === "token" ? object(actor.inline) : actor).turnRecord), ["settled", "due"]);
  if (kind === "token" && owner) out.pose = pick(projected, POSE_FIELDS);
  if (kind === "character" && owner) {
    const stats = object(projected.stats);
    const rolls = Array.isArray(stats.rolls) ? stats.rolls.map((roll) => {
      const clean = without(object(roll), ["id", "name", "ddb"]);
      // A spell's name supplies its default successful-save behavior.
      const saved = roll as PcRoll;
      if (saved.save) clean.save = { ...saved.save, onPass: saved.save.onPass ?? unknownOnPass(saved) };
      if (Array.isArray(clean.dice)) clean.dice = clean.dice.map((part) => without(object(part), ["name"]));
      return clean;
    }) : undefined;
    out.stats = { ...without(stats, ["rolls"]), ...(rolls ? { rolls } : {}) };
    out.level = projected.level;
    out.knownForms = projected.knownForms;
    out.resources = Array.isArray(projected.resources) ? projected.resources.map((resource) => without(object(resource), ["id", "edited", "atLevel"])) : projected.resources;
    // A character's classes and what it has spent of them (docs/design/design-v1-slots.md 6), its owners' alone.
    out.classes = projected.classes;
    out.spent = projected.spent;
  }
  return out;
}

function ownerOf(state: RoomState, viewer: Viewer, key: string): boolean {
  const value = readEntity(state, key);
  if (!value) return false;
  switch (parseKey(key)?.kind) {
    case "token": return ownsToken(state, viewer, value as Token);
    case "character": return ownsCharacter(viewer, value as Character);
    case "companionBlock": {
      const character = ownEntry(state.characters, object(value).characterId as string);
      return character !== undefined && ownsCharacter(viewer, character);
    }
    default: return false;
  }
}

/** The covered tokens that play a touched character. */
function coveredOf(state: RoomState, touched: readonly string[]): string[] {
  const characters = new Set(touched.filter((key) => parseKey(key)?.kind === "character"));
  if (characters.size === 0) return [];
  return Object.values(state.tokens).flatMap((t) => ("ref" in t.actor && characters.has(keys.character(t.actor.ref)) && coveredToken(state, t) ? [keys.token(t.id)] : []));
}

/** Whether the restore brings back, or takes away, a character along with a token. */
function characterOnMap(before: RoomState, after: RoomState, touched: readonly string[]): boolean {
  const kinds = new Set(touched.filter((key) => (readEntity(before, key) === null) !== (readEntity(after, key) === null)).map((key) => parseKey(key)?.kind));
  return kinds.has("character") && kinds.has("token");
}

/**
 * One copy per reader. The copy's private witnesses keep later access from
 * widening the frozen audience. The audience is stored, so each projection
 * takes the op's envelope (project.ts projectEntityForOp).
 *
 * A character's change is read on its covered tokens too (players.ts
 * coveredToken), since those are all that whoever does not play it may
 * hold of it. A character that comes or goes with its tokens reads as a
 * change of play, as any creature's token does.
 */
export function correctionViews(before: RoomState, after: RoomState, touched: readonly string[], { from, ops }: { from: HistoryDirection; ops?: number[] }, scope: HistoryScope, env: Pick<Env, "opVersion">): [string, LogEvent, LineParts][] {
  const shown = dmCharacters(env.opVersion);
  const played = shown ? coveredOf(after, touched) : [];
  const readAs: HistoryScope = shown && characterOnMap(before, after, touched) ? "play" : scope;
  const targets = [...new Set([...touched, ...played])].filter((key) => ["token", "character", "companionBlock"].includes(parseKey(key)?.kind ?? "")).sort();
  const views: [string, LogEvent, LineParts][] = [];
  for (const member of Object.values(after.members).filter((m) => m.kind === "player").sort((a, b) => a.id.localeCompare(b.id))) {
    const viewer: Viewer = { memberId: member.id, role: "player" };
    const witnesses: CorrectionWitness[] = [];
    for (const key of targets) {
      const was = projectEntityForOp(key, before, viewer, { sceneId: null }, env);
      const now = projectEntityForOp(key, after, viewer, { sceneId: null }, env);
      const oldValue = readEntity(before, key);
      const newValue = readEntity(after, key);
      const characterId = parseKey(key)?.kind === "companionBlock" ? object(newValue ?? oldValue).characterId as string | undefined : undefined;
      const characterOwner = characterId !== undefined && ownEntry(before.characters, characterId)?.ownerIds.includes(member.id) === true && ownEntry(after.characters, characterId)?.ownerIds.includes(member.id) === true;
      // A reveal or loss of sight alone is not evidence of a mechanical correction. A missing definition still belongs to its character.
      if ((!was && oldValue !== null) || (!now && newValue !== null) || (!now && !characterOwner)) continue;
      const owner = characterOwner || ((oldValue === null || ownerOf(before, viewer, key)) && ownerOf(after, viewer, key));
      const a = mechanics(key, object(was), owner);
      const b = mechanics(key, object(now), owner);
      if (!owner) {
        // A change in who can see a field is not itself a correction to that field.
        const common = ACTOR_FIELDS.filter((field) => object(a.actor)[field] !== undefined && object(b.actor)[field] !== undefined);
        a.actor = pick(object(a.actor), common);
        b.actor = pick(object(b.actor), common);
      }
      if (stableStringify(a) === stableStringify(b)) continue;
      const fields = ACTOR_FIELDS.filter((field) => stableStringify(object(a.actor)[field] ?? null) !== stableStringify(object(b.actor)[field] ?? null));
      const name = owner && typeof object(now ?? was).name === "string" ? cutText(object(now ?? was).name as string, 200) : undefined;
      witnesses.push({ key, owner, ...(characterId ? { characterId } : {}), ...(!owner ? { fields } : {}), ...(name ? { name } : {}) });
    }
    if (witnesses.length === 0) continue;
    const names = new Set(witnesses.flatMap((w) => w.name ? [w.name] : []));
    const name = names.size === 1 && witnesses.every((w) => w.name !== undefined) ? [...names][0] : undefined;
    views.push([member.id, { type: "correction", from, scope: readAs, ...(name ? { name } : {}), ...(ops ? { ops } : {}) }, { correction: witnesses }]);
  }
  return views;
}

/**
 * A player's copy as they read it now, null once they may read none of its
 * creatures. `lines` gives their own lines of the ops it names about some
 * creatures, and is asked only for those they may read it of, so nothing
 * tells that one out of their sight was put back too.
 */
export function projectCorrection(
  state: RoomState,
  viewer: Viewer,
  data: CorrectionLogEvent,
  witnesses: readonly CorrectionWitness[] | undefined,
  project: (key: string) => unknown,
  lines: (creatures: ReadonlySet<string>) => string[],
): CorrectionLogEvent | null {
  const eligible = (witnesses ?? []).filter((w) => {
    const value = project(w.key);
    if (w.characterId !== undefined) {
      const character = ownEntry(state.characters, w.characterId);
      if (!character || !ownsCharacter(viewer, character)) return false;
      const current = readEntity(state, w.key);
      return current === null || (value !== null && object(current).characterId === w.characterId);
    }
    if (!value) return false;
    if (w.owner) return ownerOf(state, viewer, w.key);
    const actor = object(object(value).actor);
    const seen = parseKey(w.key)?.kind === "token" ? object(actor.inline) : actor;
    return w.fields?.some((field) => seen[field] !== undefined) === true;
  });
  if (eligible.length === 0) return null;
  const name = data.name && eligible.some((w) => w.name === data.name) ? data.name : undefined;
  const named = lines(new Set(eligible.map((w) => w.key)));
  return { type: "correction", from: data.from, scope: data.scope, ...(name ? { name } : {}), ...(named.length > 0 ? { lines: named } : {}) };
}

/**
 * The clock line of the DM's Undo or Redo (docs/design/design-v1-calendar.md
 * 4.7, 6.3), beside the correction lines and under their gate (reducer.ts):
 * only with a clock before and after, only when the stored time changed,
 * and only when the current time's date text reads differently after, so
 * players never keep a line for time that no longer passed. An undo or redo that brings back or ends a fight writes
 * none, though the fight's seconds move the time: the DM took back the
 * fight's end, not a clock change. Its audience is the clock's after the
 * restore (project.ts lineReader). `claim` is the head of the history step
 * the DM's command named, so the device that sent it knows the line
 * (docs/design/design-v1-calendar-c2c3.md 4.6). `opVersion` is the op's
 * stored version, which decides the date's words (dayApartDates).
 */
export function clockCorrection(before: RoomState, after: RoomState, from: HistoryDirection, opVersion: number | undefined, claim?: string): ClockLogEvent | null {
  const was = before.clock;
  const now = after.clock;
  if (!was || !now) return null;
  // The stored time is what a clock change moves. A round's Next, Previous or a calendar rename moves only how it reads.
  if (was.t === now.t) return null;
  if ((before.encounter === null) !== (after.encounter === null)) return null;
  const apart = dayApartDates(opVersion);
  const date = lineDate(clockNow(now, after.encounter), now.calendar, apart);
  return date === lineDate(clockNow(was, before.encounter), was.calendar, apart) ? null : { type: "clock", date, from, ...(claim !== undefined ? { claim } : {}) };
}
