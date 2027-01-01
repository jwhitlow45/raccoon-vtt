import { keys, parseKey, readEntity } from "#shared/keys.ts";
import { givesMoreThanWords, hpSettingIdle } from "#shared/dmCharacters.ts";
import type { Character, RoomState, Token } from "#shared/model.ts";
import { coveredToken } from "#shared/players.ts";
import { stableStringify } from "#shared/project.ts";
import type { RestoreEntry } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { guardMatches } from "#shared/reducer/misc.ts";
import { guardHash } from "#shared/reducer/tx.ts";
import { compareById } from "#shared/order.ts";

const POSE_FIELDS = ["sceneId", "x", "y", "elevation", "rotation", "size", "w", "h", "squeeze", "nudge", "path", "attached"] as const;
const POSE_KEYS = new Set<string>(POSE_FIELDS);
/**
 * A creature's number and mark (shared/numbering.ts), which the table
 * gives at a batch's end and so are no edit of the DM's: a meeting since
 * the step never stops its pose from adapting. A pose restore takes them
 * from the step, with its scene, and the restore reconciles them with the
 * creature now (shared/reducer/numbering.ts keepNumbering).
 */
const NUMBERING_FIELDS = ["met", "number"] as const;
const NUMBERING_KEYS = new Set<string>(NUMBERING_FIELDS);

/**
 * The settings of a token an undo compares and gives back one by one: its
 * kind and "Players see HP as". The DM sets each by itself, and a change of
 * whose a character is can move the second (shared/reducer/room.ts
 * hpStartsInWords). A step that changed one of them says nothing of the
 * other, nor of the rest of the token.
 */
const SETTINGS = ["kind", "hpVisibility"] as const;
type Setting = (typeof SETTINGS)[number];
/** What besideSettings leaves out: the settings, and what a kind goes by, which changes with it. */
const SETTING_KEYS = new Set<string>([...SETTINGS, "kindFollows"]);

/** After-values belong to the action that created this entry, including an Undo that created a Redo entry. */
export type DmHistoryValues = {
  after: Record<string, unknown>;
  poseKeys: Set<string>;
  /** The tokens whose "Players see HP as" gives more than words and did nothing when the step was made (shared/dmCharacters.ts hpSettingIdle). */
  idleHp: Set<string>;
  /**
   * The tokens whose settings alone the step may have changed (SETTINGS). An undo or a redo gives back the ones it changed, on the
   * token as it is by then.
   */
  settingKeys: Set<string>;
};
export type HistoryConflict = { key: string; current: unknown; pose: boolean };

function pose(token: Token): string {
  return stableStringify(Object.fromEntries(POSE_FIELDS.filter((key) => token[key] !== undefined).map((key) => [key, token[key]])));
}

function nonPose(token: Token): string {
  return stableStringify(Object.fromEntries(Object.entries(token).filter(([key]) => key !== "rev" && !POSE_KEYS.has(key) && !NUMBERING_KEYS.has(key))));
}

/** The token without its settings, and without its number, as nonPose leaves it out. */
function besideSettings(token: Token): string {
  return stableStringify(Object.fromEntries(Object.entries(token).filter(([key]) => key !== "rev" && !SETTING_KEYS.has(key) && !NUMBERING_KEYS.has(key))));
}

/** The setting as the DM left it. A kind that goes by the token's character is the same setting whichever kind it gives. */
const settingOf = (token: Token, key: Setting): string => (key === "kind" && token.kindFollows ? "its character's" : token[key]);
const sameSetting = (a: Token, b: Token) => (key: Setting): boolean => settingOf(a, key) === settingOf(b, key);
/** The settings the step changed, by the token before it and after. */
const settingsChanged = (before: Token, after: Token): Setting[] => SETTINGS.filter((key) => !sameSetting(before, after)(key));

/** Whether the step wrote the token for its character's sake alone, so that a token gone since is no part of what it takes back. */
function wroteCharacter(entries: readonly RestoreEntry[], token: Token): boolean {
  const { actor } = token;
  return "ref" in actor && entries.some((entry) => entry.key === keys.character(actor.ref));
}

export function dmHistoryValues(inverse: readonly RestoreEntry[], before: RoomState, after: RoomState, adaptPose: boolean): DmHistoryValues {
  const values: DmHistoryValues = { after: {}, poseKeys: new Set(), idleHp: new Set(), settingKeys: new Set() };
  for (const entry of inverse) {
    const current = readEntity(after, entry.key);
    values.after[entry.key] = current;
    const token = parseKey(entry.key)?.kind === "token" ? (entry.value as Token | null | undefined) : null;
    if (token && givesMoreThanWords(token) && hpSettingIdle(before, token)) values.idleHp.add(entry.key);
    if (token && current && besideSettings(token) === besideSettings(current as Token)) values.settingKeys.add(entry.key);
    if (!adaptPose || parseKey(entry.key)?.kind !== "token" || !entry.value || !current) continue;
    if (nonPose(entry.value as Token) === nonPose(current as Token)) values.poseKeys.add(entry.key);
  }
  return values;
}

export function mergeDmHistory(older: DmHistoryValues | undefined, newer: DmHistoryValues | undefined): DmHistoryValues | undefined {
  if (!older || !newer) return undefined;
  // Eligible while every op of the step that touched the key was.
  const throughout = (of: "poseKeys" | "settingKeys") => {
    const out = new Set(older[of]);
    for (const key of Object.keys(newer.after)) {
      if (newer[of].has(key) && (!(key in older.after) || older[of].has(key))) out.add(key);
      else out.delete(key);
    }
    return out;
  };
  // The merged step puts back what a key held before its first op.
  const idleHp = new Set([...older.idleHp, ...[...newer.idleHp].filter((key) => !(key in older.after))]);
  return { after: { ...older.after, ...newer.after }, poseKeys: throughout("poseKeys"), idleHp, settingKeys: throughout("settingKeys") };
}

/** Whether the settings the step changed are still as it left them. */
function settingsMatch(entries: readonly RestoreEntry[], before: Token, after: Token, current: Token | null): boolean {
  return current === null ? wroteCharacter(entries, before) : settingsChanged(before, after).every(sameSetting(current, after));
}

export function historyConflicts(state: RoomState, entries: readonly RestoreEntry[], values?: DmHistoryValues): HistoryConflict[] {
  const conflicts: HistoryConflict[] = [];
  for (const entry of entries) {
    const current = readEntity(state, entry.key);
    const saved = values?.after[entry.key];
    const byPose = values?.poseKeys.has(entry.key) === true && current !== null && saved != null;
    const bySettings = values?.settingKeys.has(entry.key) === true && entry.value != null && saved != null;
    const matches = byPose ? pose(current as Token) === pose(saved as Token) : bySettings ? settingsMatch(entries, entry.value as Token, saved as Token, current as Token | null) : guardMatches(entry, current);
    if (!matches) conflicts.push({ key: entry.key, current, pose: byPose });
  }
  return conflicts;
}

export function attributesConflict(conflict: HistoryConflict, values: DmHistoryValues | undefined): boolean {
  if (!values || !Object.hasOwn(values.after, conflict.key)) return false;
  const after = values.after[conflict.key];
  if (conflict.pose) return after != null && pose(conflict.current as Token) === pose(after as Token);
  return guardHash(conflict.key, conflict.current) === guardHash(conflict.key, after);
}

/**
 * How another state of a token reads beside one that an undo or a redo put
 * back as `now` and not as it stood, `was`: hidden (undo.ts placedBack) or
 * with its HP in words (dmPoseRestore), where that state's HP setting was
 * the one it stood with. Null where the token came back as it stood.
 */
export function asPutBack(was: Token, now: Token): ((token: Token) => Token) | null {
  const hides = was.visibility !== now.visibility;
  const words = was.hpVisibility !== now.hpVisibility;
  if (!hides && !words) return null;
  return (token) => ({
    ...token,
    ...(hides ? { visibility: now.visibility } : {}),
    ...(words && token.hpVisibility === was.hpVisibility ? { hpVisibility: now.hpVisibility } : {}),
  });
}

/** Who owns which character once the restore is made. */
function charactersAfter(state: RoomState, entries: readonly RestoreEntry[]): Pick<RoomState, "members" | "characters"> {
  const characters = { ...state.characters };
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind !== "character") continue;
    if (entry.value) characters[parsed.id] = entry.value as Character;
    else delete characters[parsed.id];
  }
  return { members: state.members, characters };
}

/**
 * Adapt only eligible existing tokens. All other inverses keep their original guards and remain in the atomic restore.
 * A token the restore puts on another floor or scene takes along the areas attached to it since the step
 * (`areasAcross`), as the move itself took those attached then (shared/reducer/tokens.ts areasFollow).
 *
 * A token comes back with the "Players see HP as" it had, but where that did nothing at the step and counts as the
 * restore leaves its character, it comes back in words (shared/reducer/room.ts hpStartsInWords). A kind that goes by
 * the token's character comes back as the character is by then, which the restore's own op settles (kindFollows).
 */
export function dmPoseRestore(state: RoomState, entries: readonly RestoreEntry[], values?: DmHistoryValues): RestoreEntry[] {
  const asItCounts = (entry: RestoreEntry): RestoreEntry => {
    const token = entry.value as Token | null | undefined;
    if (!token || !values?.idleHp.has(entry.key) || !coveredToken(charactersAfter(state, entries), token)) return entry;
    return { ...entry, value: { ...token, hpVisibility: "label" } };
  };
  const adapted = entries.flatMap((entry): RestoreEntry[] => {
    const current = readEntity(state, entry.key) as Token | null;
    const saved = values?.after[entry.key] as Token | null | undefined;
    if (values?.settingKeys.has(entry.key) && saved && entry.value) {
      const before = entry.value as Token;
      const changed = settingsChanged(before, saved);
      const beside = wroteCharacter(entries, before);
      // Its kind went by its character alone, which goes back by itself.
      if (beside && (!current || changed.length === 0)) return [];
      if (!current || !settingsMatch(entries, before, saved, current)) return [asItCounts(entry)];
      const value = { ...current };
      if (changed.includes("kind")) {
        value.kind = before.kind;
        delete value.kindFollows;
        if (before.kindFollows) value.kindFollows = true;
      }
      const back = { key: entry.key, value, expectHash: guardHash(entry.key, current) };
      if (!changed.includes("hpVisibility")) return [back];
      value.hpVisibility = before.hpVisibility;
      return [asItCounts(back)];
    }
    if (!values?.poseKeys.has(entry.key) || !current || !saved || !entry.value || pose(current) !== pose(saved)) return [asItCounts(entry)];
    const before = entry.value as Token;
    const value = { ...current };
    for (const key of [...POSE_FIELDS, ...NUMBERING_FIELDS]) {
      delete (value as unknown as Record<string, unknown>)[key];
      if (before[key] !== undefined) (value as unknown as Record<string, unknown>)[key] = before[key];
    }
    return [{ key: entry.key, value, expectHash: guardHash(entry.key, current) }];
  });
  // An area the step holds keeps the step's own entry and guard, so one changed since still answers as changed.
  return [...adapted, ...areasAcross(state, adapted, new Set(entries.map((entry) => entry.key)))];
}

/**
 * The areas a restore takes across with the creatures it puts on another
 * floor (docs/design/design-v1-floors.md phase 2, 8, FL2-OPUS-1): every
 * area that follows such a creature now and lies on the floor it stands on
 * now, as its value now with only its floor changed. They are read from
 * the room, not from the step, so one cast or attached since the step goes
 * too, and one the DM moved onto another creature that crosses goes with
 * that one: no area is left on a floor apart from what it follows. One
 * gone, attached to a creature that stays or lying on another floor is not
 * among them, so an area the player does not receive never answers.
 * `skip` names areas the caller's own entries already write.
 */
export function areasAcross(state: RoomState, moved: readonly RestoreEntry[], skip: ReadonlySet<string> = new Set()): RestoreEntry[] {
  const across = new Map<string, { now: string; back: string }>();
  for (const entry of moved) {
    if (parseKey(entry.key)?.kind !== "token" || !entry.value) continue;
    const id = entry.key.slice("token:".length);
    const now = ownEntry(state.tokens, id)?.sceneId;
    const back = (entry.value as Token).sceneId;
    if (now !== undefined && now !== back) across.set(id, { now, back });
  }
  if (across.size === 0) return [];
  const out: RestoreEntry[] = [];
  for (const current of Object.values(state.templates).sort(compareById)) {
    const key = keys.template(current.id);
    const follows = current.attachedTo === undefined ? undefined : across.get(current.attachedTo);
    if (!follows || current.sceneId !== follows.now || skip.has(key)) continue;
    out.push({ key, value: { ...current, sceneId: follows.back }, expectHash: guardHash(key, current) });
  }
  return out;
}
