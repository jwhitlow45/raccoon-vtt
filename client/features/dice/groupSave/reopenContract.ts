import { z } from "zod";
import { HARD, LIMITS, serializedBytes } from "#shared/limits.ts";
import { ABILITY_KEYS, CONDITION_KEYS, FALL_RIDERS_MOST, SKILL_KEYS, STATUS_KEYS } from "#shared/model.ts";
import {
  actorTargetSchema,
  castSchemas,
  clientOpSchema,
  combatUseSchemas,
  diceSchemas,
  dmToolSchemas,
  EFFECTS_STORED_MOST,
  fallSchemas,
  MAX_DAMAGE_PARTS,
  rollAnswerSchemas,
} from "#shared/protocol.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { SAVE_DRAFT_BYTES, saveOutcomePageSchema, saveRechargeSpendSchema, type SaveOutcomeIdentity } from "#shared/saveOutcomeContract.ts";
import type { Page, PageCast, Stood } from "./chain.ts";
import type { HeldRow, ListWay, RowState } from "./rows.ts";

export type SaveChoices = {
  sceneId: Page["sceneId"];
  phase: "setup" | "rolled";
  source: Page["source"];
  fill: Page["fill"];
  test: Page["test"];
  dc: Page["dc"];
  secret: Page["secret"];
  spell: Page["spell"];
  switches: Page["switches"];
  rows: Page["rows"];
  states: Record<string, Omit<HeldRow, "batch" | "status" | "says">>;
  monstersRoll?: ListWay;
  named?: string[];
  missed?: string[];
  stood?: Page["stood"];
  took?: Page["took"];
  outcome: Page["outcome"];
  rolls: { tag: string; holders: string[] }[];
  requests: { rollId: string; holders: string[] }[];
  dmRolls: { tag: string; holder: string }[];
  damage: { tag: string; amounts: (number | null)[]; imported?: true; by?: string } | null;
  rolledAt?: string;
  cast?: Omit<PageCast, "closing">;
  castNote?: string;
};

export type SaveCheckpoint = {
  version: 1;
  pageId: string;
  plan: string;
  choices: SaveChoices;
};

/**
 * The outcome status a page last read. `restored` marks an applied status
 * reached from an undone one, by Redo, so the page says "Outcome restored"
 * for it, and only for it, again after a reload. `epoch` is the Undo
 * history's epoch when the page first read it restored, where the Redo's
 * step lives: a restart starts a new epoch with no steps, so a page that
 * reads another one knows no Undo can reach its outcome (D-261101-051).
 */
export type SaveObservation = { revision: number; state: "applied" | "undone"; restored?: true; epoch?: string };

export type SaveDraft = {
  version: 3;
  page: Page;
  tracking?: SaveOutcomeIdentity & { revision: number };
  beforeApply?: SaveCheckpoint;
  redoHeld?: SaveChoices;
  observed?: SaveObservation;
  /** The last few announcements this page made, so a reload never makes them again. */
  announced?: string[];
};

export type SaveOutcomeCheck = "checking" | "applied" | "undone" | "unavailable";

/** How many announcements a draft keeps to stop a reload repeating them. */
export const SAVE_ANNOUNCED = 8;

export type SaveRerollIntent =
  | { kind: "saves"; holders: string[]; tag: string }
  | { kind: "ask"; holders: string[]; requestId: string }
  | { kind: "damage"; tag: string };

const id = z.string().min(1).max(64);
const holder = z.string().regex(/^(?:token|character):.{1,64}$/u);
const integer = z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const counter = integer.min(0);
const iso = z.iso.datetime({ precision: 3 });
// Draft text can still be incomplete or invalid input. Preserve it within the
// storage budget instead of applying command validation to an unfinished form.
const text = z.string().max(SAVE_DRAFT_BYTES);
const way = z.enum(["fails", "ask", "server", "type"]);
const settle = z.enum(["sending", "committed", "refused", "unknown"]);
const phase = z.enum(["setup", "rolled"]);
const ability = z.enum(ABILITY_KEYS);
const holders = z.array(holder).max(LIMITS.outcomeTargets);
const withinDraftBytes = (value: unknown) => serializedBytes(value) <= SAVE_DRAFT_BYTES;
const byteLimit = { message: "a save draft exceeds its byte limit" };

const source = z.discriminatedUnion("kind", [
  // A scene holds up to its far line of tokens, players' seats beside the DM's cap (shared/limits.ts FAR), and a group save can pick them all.
  z.strictObject({ kind: z.literal("selection"), tokenIds: z.array(id).max(HARD.groupSaveTokens), live: z.literal(true).optional(), except: id.optional() }),
  // An area's page holds the floors an opening joins to its own (docs/design/design-v1-floors.md phase 4, 9.2), and after an Apply the creatures it caught then.
  z.strictObject({ kind: z.literal("area"), templateId: id, floors: z.array(z.string().max(64)).min(2).max(LIMITS.floorsPerScene).optional(), tokenIds: z.array(id).max(HARD.groupSaveTokens).optional() }),
  z.strictObject({ kind: z.literal("trap"), trapId: id, due: id, tokenIds: z.array(id).max(HARD.groupSaveTokens), live: z.literal(true).optional() }),
  // A fall card's page holds the creature that fell and the riders that fell with it (docs/design/design-v1-floors.md
  // phase 4, 4.4, D-261120-007), as the card names them. A character's other tokens it settles are among those, so
  // the bound is the card's own, the same the outcome op checks its settled creatures by.
  z.strictObject({ kind: z.literal("fall"), fallId: fallSchemas.fallId, tokenIds: z.array(id).max(FALL_RIDERS_MOST + 1) }),
]) satisfies z.ZodType<Page["source"]>;

const fill = z.strictObject({
  name: text,
  publicName: text.optional(),
  note: text.optional(),
  from: text,
  recharge: z.strictObject({ holder: z.string().regex(/^[tc]:.{1,64}$/u), key: combatUseSchemas.useKey }).optional(),
  damageType: z.enum(DAMAGE_TYPES).optional(),
  caster: id.optional(),
  origin: id.optional(),
}).nullable() satisfies z.ZodType<Page["fill"]>;

const test = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("save"), ability }),
  z.strictObject({ kind: z.literal("check"), ability, skill: z.enum(SKILL_KEYS).optional() }),
  z.strictObject({ kind: z.literal("none") }),
]) satisfies z.ZodType<Page["test"]>;

const row = z.strictObject({
  holder,
  target: actorTargetSchema,
  tokenId: id,
  askRef: actorTargetSchema.optional(),
  name: text,
  ways: z.array(way).min(1).max(4),
  bonus: integer.nullable(),
  fails: z.enum(CONDITION_KEYS).optional(),
  why: text.optional(),
  skip: z.boolean(),
}) satisfies z.ZodType<Page["rows"][number]>;

const rolled = z.strictObject({
  ...diceSchemas.diceResult.shape,
  label: text.optional(),
  tokenId: id.optional(),
  characterId: id.optional(),
  seen: z.literal(true).optional(),
  seenBy: z.array(id).max(LIMITS.membersPerRoom).optional(),
  critOn: diceSchemas.critOn.optional(),
  initiative: z.literal(true).optional(),
  save: ability.optional(),
  hidden: z.literal(true).optional(),
  type: z.enum(DAMAGE_TYPES).optional(),
}) satisfies z.ZodType<NonNullable<RowState["rolled"]>>;

const answerFields = {
  choice: dmToolSchemas.rollChoiceIndex.optional(),
  total: dmToolSchemas.rollTotal.optional(),
  result: dmToolSchemas.rollResult.optional(),
  noRoll: z.literal(true).optional(),
  tag: id.optional(),
  dice: diceSchemas.diceResult.optional(),
  typedBonus: z.literal(true).optional(),
  mark: dmToolSchemas.rollResult.optional(),
  changed: rollAnswerSchemas.rollChange.optional(),
};
const answer = z.strictObject({
  tokenId: id.optional(),
  characterId: id.optional(),
  ...answerFields,
  by: id.optional(),
  previous: z.strictObject(answerFields).optional(),
  change: rollAnswerSchemas.rollChange.optional(),
  retype: z.literal(true).optional(),
}).refine((value) => (value.tokenId === undefined) !== (value.characterId === undefined), {
  message: "a roll answer names one token or one character",
}) satisfies z.ZodType<NonNullable<RowState["answer"]>>;

const choiceState = z.strictObject({
  way: way.optional(),
  mark: z.enum(["fail", "pass", "skip"]).nullable().optional(),
  typed: dmToolSchemas.rollTotal.optional(),
  rolled: rolled.optional(),
  answer: answer.optional(),
  asked: z.strictObject({ rollId: id, dc: dmToolSchemas.rollDc.optional() }).optional(),
  amount: z.union([integer, text]).optional(),
  typedBonus: integer.min(-20).max(30).optional(),
  legendary: z.boolean().optional(),
  evasion: z.boolean().optional(),
  qualifiedOn: z.array(z.string().min(1).max(2_000)).max(100).optional(),
  conditions: z.enum(["on", "off"]).optional(),
  gone: z.boolean().optional(),
  played: z.literal(true).optional(),
}) satisfies z.ZodType<SaveChoices["states"][string]>;

const rowState = z.strictObject({
  ...choiceState.shape,
  batch: z.strictObject({ tag: id, part: counter.max(LIMITS.diceBatchesPerTag - 1) }).optional(),
  status: z.enum(["notRolled", "unknown", "notAsked"]).optional(),
  says: text.optional(),
}) satisfies z.ZodType<HeldRow>;

const outcome = z.strictObject({
  damage: text,
  onPass: z.enum(["half", "none"]),
  conditions: z.array(z.enum(CONDITION_KEYS)).max(LIMITS.outcomeEffectsEach),
  lasts: z.strictObject({
    mode: z.enum(["none", "turnStart", "turnEnd", "rounds"]),
    rounds: integer.min(1).max(1_000),
    anchor: id,
  }),
  saveEnds: z.strictObject({ ability, dc: dmToolSchemas.rollDc.nullable() }).nullable(),
  slot: integer.min(1).max(9).optional(),
}) satisfies z.ZodType<Page["outcome"]>;

const castAsk = z.strictObject({
  ...castSchemas.castInput.shape,
  rev: counter,
  by: id,
  rolled: z.array(castSchemas.castRolled).min(1).max(LIMITS.diceBatchesPerTag * LIMITS.diceRollsPerOp).optional(),
  at: iso,
  // The DM's ask carries where it was made (CastAsk `onFloor`), so a page reopened on one keeps it.
  onFloor: z.literal(true).optional(),
}).refine((value) => (value.area === undefined) !== (value.targets === undefined), {
  message: "an ask names an area or its targets, one of the two",
}) satisfies z.ZodType<PageCast["ask"]>;

const choiceCast = z.strictObject({
  ask: castAsk,
  who: text,
  blocked: text.optional(),
  says: text.optional(),
}) satisfies z.ZodType<NonNullable<SaveChoices["cast"]>>;

const stood = z.strictObject({
  effects: z.array(z.enum([...CONDITION_KEYS, ...STATUS_KEYS, "custom"])).max(EFFECTS_STORED_MOST).optional(),
  hp: integer.optional(),
  legendary: counter.optional(),
  defenses: z.array(z.strictObject({
    kind: z.enum(["immune", "resist", "vulnerable"]),
    of: z.union([z.enum(DAMAGE_TYPES), z.enum(CONDITION_KEYS), z.literal("all")]),
    qualifier: text.optional(),
    source: text,
  })).optional(),
  evasion: z.literal(true).optional(),
}) satisfies z.ZodType<Stood>;

const commonFields = {
  // A setup page can exist before a scene is available.
  sceneId: z.string().max(64),
  source,
  fill,
  test,
  dc: dmToolSchemas.rollDc.nullable(),
  secret: z.boolean(),
  spell: z.boolean(),
  switches: z.strictObject({ dcShown: z.boolean(), resultShown: z.boolean() }),
  rows: z.array(row).max(LIMITS.outcomeTargets),
  monstersRoll: way.extract(["server", "type"]).optional(),
  named: holders.optional(),
  missed: holders.optional(),
  stood: z.record(holder, stood).optional(),
  took: z.record(holder, counter).optional(),
  outcome,
  rolledAt: iso.optional(),
  castNote: text.optional(),
};

// Roll references can accumulate across explicit rerolls. The aggregate byte
// limit bounds that history without treating old references as pending work.
export const saveChoicesSchema = z.strictObject({
  ...commonFields,
  phase,
  states: z.record(holder, choiceState),
  rolls: z.array(z.strictObject({ tag: id, holders })).max(SAVE_DRAFT_BYTES),
  requests: z.array(z.strictObject({ rollId: id, holders })).max(SAVE_DRAFT_BYTES),
  dmRolls: z.array(z.strictObject({ tag: id, holder })).max(SAVE_DRAFT_BYTES),
  damage: z.strictObject({
    tag: id,
    amounts: z.array(integer.nullish().transform((amount) => amount ?? null)).max(MAX_DAMAGE_PARTS),
    imported: z.literal(true).optional(),
    by: id.optional(),
  }).nullable(),
  cast: choiceCast.optional(),
}).refine(withinDraftBytes, byteLimit) satisfies z.ZodType<SaveChoices>;

export const saveCheckpointSchema = z.strictObject({
  version: z.literal(1),
  pageId: id,
  plan: z.uuidv7(),
  choices: saveChoicesSchema,
}).refine(withinDraftBytes, byteLimit) satisfies z.ZodType<SaveCheckpoint>;

// The protocol's own outcome validator, so a stored plan meets the same
// fields and guards as one sent now.
const outcomeShape = clientOpSchema.options.find((schema) => "shape" in schema && schema.shape.t.value === "actor.outcome")! as z.ZodObject;
const outcomePlan = outcomeShape.safeExtend({ page: saveOutcomePageSchema.optional(), recharge: saveRechargeSpendSchema.optional() }) as unknown as z.ZodType<NonNullable<Page["plan"]>>;
// A draft from before the room was asked which requests are open marked those it had closed itself. Drafts live in session storage, so
// this can go with the release after v0.6.8, and with it the reading of an applied page that lacks `hurt` or `did` (landings.ts withTook,
// lifecycle.ts appliedWords).
const requestState = z.enum(["sending", "open", "refused", "closed"]).transform((state) => (state === "closed" ? "open" : state));
const page = z.strictObject({
  ...commonFields,
  id,
  phase: z.enum(["setup", "rolled", "applying", "applied"]),
  states: z.record(holder, rowState),
  rolls: z.array(z.strictObject({ tag: id, holders, state: settle, says: text.optional() })).max(SAVE_DRAFT_BYTES),
  requests: z.array(z.strictObject({ rollId: id, holders, state: requestState, says: text.optional(), selected: holders.optional(), replaces: z.array(id).max(LIMITS.openRollsPerRoom).optional(), dc: dmToolSchemas.rollDc.optional(), refs: z.record(holder, actorTargetSchema).optional() })).max(SAVE_DRAFT_BYTES),
  dmRolls: z.array(z.strictObject({ tag: id, holder, state: settle, says: text.optional() })).max(SAVE_DRAFT_BYTES),
  damage: z.strictObject({
    tag: id,
    state: settle,
    // JSON stores sparse slots as null. Page still uses undefined for a slot
    // without a result, while checkpoints use null explicitly.
    amounts: z.array(integer.nullish().transform((amount) => amount ?? undefined)).max(MAX_DAMAGE_PARTS).optional(),
    says: text.optional(),
    imported: z.literal(true).optional(),
    by: id.optional(),
  }).nullable(),
  plan: outcomePlan.nullable(),
  apply: z.enum(["idle", "sending", "unknown", "refused", "taken"]),
  applySays: text.optional(),
  hurt: counter.optional(),
  did: text.optional(),
  touched: z.literal(true).optional(),
  rollNow: z.strictObject({ sources: z.array(z.strictObject({ kind: z.enum(["adv", "dis"]), from: text })).max(SAVE_DRAFT_BYTES) }).optional(),
  cast: z.strictObject({ ...choiceCast.shape, closing: phase.optional() }).optional(),
}) satisfies z.ZodType<Page>;

const draftFields = {
  page,
  tracking: z.strictObject({ id: z.uuidv7(), plan: z.uuidv7(), revision: counter }).optional(),
  beforeApply: saveCheckpointSchema.optional(),
  redoHeld: saveChoicesSchema.optional(),
  observed: z.strictObject({ revision: counter, state: z.enum(["applied", "undone"]), restored: z.literal(true).optional(), epoch: z.string().min(1).max(64).optional() }).optional(),
  announced: z.array(z.string().max(1_000)).max(SAVE_ANNOUNCED).optional(),
};
export const saveDraftSchema = z.strictObject({ version: z.literal(3), ...draftFields }).refine(withinDraftBytes, byteLimit) satisfies z.ZodType<SaveDraft>;

/**
 * Until version 3 a kept row always said its Skip, so one kept with no mark
 * was never on Skip. No mark now reads as the row's usual one, Skip for an
 * object or the dead, so it says null. A page in setup keeps no rows that
 * could tell which of them start on Skip, and null is no mark for the rest.
 */
function marksSaid<T extends Pick<SaveChoices, "states">>(kept: T): T {
  return { ...kept, states: Object.fromEntries(Object.entries(kept.states).map(([key, state]) => [key, state.mark === undefined ? { ...state, mark: null } : state])) };
}

/** A draft as a tab may still hold it, read as today's. */
export const storedDraftSchema = z.union([
  saveDraftSchema,
  z.strictObject({ version: z.literal(2), ...draftFields }).transform(({ page: kept, beforeApply, redoHeld, ...rest }): SaveDraft => ({
    ...rest,
    version: 3,
    page: marksSaid(kept),
    ...(beforeApply ? { beforeApply: { ...beforeApply, choices: marksSaid(beforeApply.choices) } } : {}),
    ...(redoHeld ? { redoHeld: marksSaid(redoHeld) } : {}),
  })),
]);
