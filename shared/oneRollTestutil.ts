import type { EntityKey } from "./keys.ts";
import { creatureSeen } from "./landings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { hashValue, projectState, type ProjectedState } from "./project.ts";
import type { Op } from "./protocol.ts";
import type { Applied } from "./reducer.ts";
import { SourceTable, sourceTable, type DiceAsked } from "./sourceTestutil.ts";
import { DM, member, P1, P2, pick, token } from "./testutil.ts";

/**
 * Random rooms for who reads which roll a hit came from
 * (docs/design/design-v1-one-roll-once.md 1.2). Five rolls are made, each
 * creature is shown or hidden, and then three batches of three steps show
 * or hide one, put a disguise on one of Thistle's two tokens or take it
 * off, change something private, or make the hit: an HP change by the DM
 * or by Morgan's player, or a group save with or without an acting
 * creature, on Morgan and a second creature, whose row may be typed by
 * hand. The roll it came from is
 *
 *   X  open, one to four creatures' dice      Z  secret, the Skeleton's
 *   N  open, by the DM, naming no creature    S  secret, by Morgan's player, naming no creature
 *   P  open, by Thistle's player, naming the character, or one of its two tokens
 *
 * or none. `twin` is the same room with one or two things changed that
 * Morgan's player may not be able to tell.
 */
export type Used = "X" | "Z" | "N" | "P" | "S" | "typed";
export type Script = {
  rolled: string[];
  /** Whom Thistle's player rolled as. */
  as: "thistle-c" | "thistle" | "thistle2";
  hidden: string[];
  steps: string[];
  used: Used;
  save: boolean;
  origin: string | null;
  typedRow: boolean;
  byPlayer: boolean;
};

export const WHO = ["g2", "g3", "sk1", "sk2"];
const SHOWN = [...WHO, "thistle", "thistle2"];
/** Someone who joins after the hit. */
export const LATE: Viewer = { memberId: "p3", role: "player" };
/** The batches a page is sent: three of them, each of three steps. */
export const BATCH_STEPS = 3;
export const BATCHES = 3;

/** One batch of ops, as a room's fan-out reads it. */
export type Batch = { before: RoomState; after: RoomState; touched: EntityKey[]; global: boolean };

export type Played = {
  script: Script;
  /** The room before the first batch, and each batch after it. */
  start: RoomState;
  batches: Batch[];
  state: RoomState;
  /** The dice line of each roll, and the `batch` of the one the hit came from. */
  rolls: Record<Exclude<Used, "typed">, string>;
  batch: string | null;
  /** The stored lines of the hit, and its op. */
  hits: LogEntry[];
  /** Every op that was applied, in order, for a run op by op. */
  ops: { op: Op; who: Viewer }[];
};

/** The table of sourceTestutil.ts with a second token of Thistle's and players who may apply damage to anyone they see. */
export function oneRollTable(): RoomState {
  const state = sourceTable();
  state.meta.settings = { ...state.meta.settings, playersApplyDamage: true };
  state.tokens.thistle2 = token("thistle2", { kind: "pc", name: "Thistle", x: 8, y: 6, ownerIds: ["p2"], actor: { ref: "thistle-c" } });
  return state;
}

/** Dice to roll, each for a token, for a character (an id that ends in `-c`), or for nobody. */
export function diceOf(...ids: (string | null)[]): DiceAsked[] {
  return ids.map((id) => ({ formula: "1d8", ...(id === null ? {} : { creature: id.endsWith("-c") ? { characterId: id } : { tokenId: id } }) }));
}

export function play(script: Script): Played {
  const t = new SourceTable(oneRollTable());
  const ops: Played["ops"] = [];
  let note = 0;
  let batch: string | null = null;
  let hits: LogEntry[] = [];
  const apply = (op: Op, who: Viewer = DM): Applied => {
    ops.push({ op, who });
    return t.apply(op, who);
  };
  const update = (tokenId: string, patch: object) => apply({ t: "token.update", tokenId, patch } as Op);
  // A change no player reads, so a room whose step differs still takes as many numbers.
  const quiet = () => update("shadow", { notes: `n${note++}` });
  const rolls = {
    X: t.roll(DM, "all", diceOf(...script.rolled)),
    Z: t.roll(DM, "dm", diceOf("sk1")),
    N: t.roll(DM, "all", diceOf(null)),
    P: t.roll(P2, "all", diceOf(script.as)),
    S: t.roll(P1, "dm", diceOf(null)),
  };
  for (const id of SHOWN) {
    if (script.hidden.includes(id)) update(id, { visibility: "dm" });
    else quiet();
  }
  const start = t.state;
  ops.length = 0;
  const batches: Batch[] = [];
  let open: Batch = { before: start, after: start, touched: [], global: false };
  script.steps.forEach((step, i) => {
    let done: Applied;
    if (step === "hit") {
      const cited = script.used === "typed" ? undefined : rolls[script.used];
      batch = null;
      const line = cited === undefined ? undefined : t.state.log.find((l) => l.id === cited);
      if (line?.data?.type === "dice") batch = line.data.batch ?? null;
      const op = script.save
        ? { t: "actor.outcome", plan: "plan-1", targets: [{ target: { tokenId: "morgan" }, amount: 2 }, { target: { tokenId: "g5" }, amount: script.typedRow ? 3 : 2 }], ...(script.origin ? { origin: { tokenId: script.origin } } : {}), ...(cited ? { roll: cited } : {}) }
        : { t: "actor.hp", target: { tokenId: "morgan" }, change: { kind: "damage", amount: 2 }, ...(cited ? { roll: cited } : {}) };
      done = apply(op as Op, script.byPlayer && !script.save ? P1 : DM);
      hits = done.log.filter((l) => l.data?.type === "hp" && l.copyOf === undefined);
    } else if (step === "quiet") done = quiet();
    else if (step[0] === "~") {
      const [id, on] = step.slice(1).split(":");
      done = update(id!, { nameHidden: on === "on" });
    } else done = update(step.slice(1), { visibility: step[0] === "+" ? "all" : "dm" });
    open.touched.push(...done.touched);
    open.global ||= done.global;
    if (i % BATCH_STEPS === BATCH_STEPS - 1) {
      batches.push({ ...open, after: t.state });
      open = { before: t.state, after: t.state, touched: [], global: false };
    }
  });
  return { script, start, batches, state: t.state, rolls, batch, hits, ops };
}

/** The room with one more player, who owns nothing. */
export function joined(state: RoomState): RoomState {
  return { ...state, members: { ...state.members, [LATE.memberId]: member(LATE.memberId) } };
}

/** What a viewer holds of the room, hashed, `plain` without the roll on each HP line, which is what a page from before it held. */
export function viewOf(state: RoomState, who: Viewer, plain = false): string {
  const view = projectState(state, who, { sceneId: "s1" });
  return hashValue(plain ? { ...view, log: view.log.map(withoutRoll) } : view);
}

function withoutRoll(line: LogEntry): LogEntry {
  if (line.data?.type !== "hp") return line;
  const { batch: _batch, ...data } = line.data;
  return { ...line, data };
}

/** The roll a viewer reads on each line of the hit, by the stored line's id. */
export function linksOf(view: ProjectedState, hits: readonly LogEntry[], state: RoomState): (string | undefined)[] {
  return hits.map((hit) => {
    const ids = new Set(state.log.filter((l) => l.id === hit.id || l.copyOf === hit.id).map((l) => l.id));
    const data = view.log.find((l) => ids.has(l.id))?.data;
    return data?.type === "hp" ? data.batch : undefined;
  });
}

/**
 * The rule of 1.2 worked out from nothing but what the player holds, their
 * projected copies of the two lines and of the tokens, and the roll the
 * stored line keeps: a die of it in their log by someone the line names.
 */
export function namesARollersDie(view: ProjectedState, line: LogEntry, batch: string): boolean {
  const source = line.data?.type === "hp" ? line.data.source : undefined;
  const named = new Set((source?.creatures ?? []).map((ref) => creatureSeen(view.tokens, ref)));
  return view.log.some(({ data }) => {
    if (data?.type !== "dice" || data.batch !== batch) return false;
    return data.rolls.some((die) => {
      if (die.tokenId !== undefined || die.characterId !== undefined) return named.has(creatureSeen(view.tokens, die));
      return source?.roller === data.by || (named.size > 0 && source?.rolled === undefined && source?.by === data.by);
    });
  });
}

function step(r: () => number): string {
  const x = r();
  if (x < 0.25) return "quiet";
  if (x < 0.4) return `~${pick(r, ["thistle", "thistle", "thistle2"])}:${pick(r, ["on", "off"])}`;
  return `${r() < 0.5 ? "+" : "-"}${pick(r, SHOWN)}`;
}

export function randomScript(r: () => number): Script {
  const rolled = WHO.filter(() => r() < 0.6);
  const steps = Array.from({ length: BATCHES * BATCH_STEPS }, () => step(r));
  steps[Math.floor(r() * steps.length)] = "hit";
  const save = r() < 0.6;
  return {
    rolled: rolled.length > 0 ? rolled : ["sk1"],
    as: pick(r, ["thistle-c", "thistle-c", "thistle", "thistle2"] as const),
    hidden: SHOWN.filter(() => r() < 0.5),
    steps,
    used: pick(r, ["X", "X", "Z", "N", "N", "P", "P", "S", "typed"] as const),
    save,
    origin: save && r() < 0.85 ? pick(r, ["sk1", "g2", "thistle", "thistle2"]) : null,
    typedRow: save && r() < 0.4,
    byPlayer: r() < 0.3,
  };
}

export function twin(r: () => number, s: Script): Script {
  const out: Script = { ...s, rolled: [...s.rolled], hidden: [...s.hidden], steps: [...s.steps] };
  for (let n = r() < 0.5 ? 1 : 2; n > 0; n--) {
    const x = r();
    if (x < 0.25) {
      const id = pick(r, WHO);
      const has = out.rolled.includes(id);
      if (has && out.rolled.length > 1) out.rolled = out.rolled.filter((y) => y !== id);
      else if (!has) out.rolled = WHO.filter((y) => y === id || out.rolled.includes(y));
    } else if (x < 0.35) out.as = pick(r, ["thistle-c", "thistle", "thistle2"]);
    else if (x < 0.5 && out.save) out.origin = pick(r, ["sk1", "g2", "thistle", "thistle2", null]);
    else {
      const i = Math.floor(r() * out.steps.length);
      if (out.steps[i] !== "hit") out.steps[i] = step(r);
    }
  }
  return out;
}

/** A room in one line, for a failure. */
export function say(s: Script): string {
  const rolls = s.used === "X" ? `(${s.rolled.join("+")})` : s.used === "P" ? `(${s.as})` : "";
  const how = s.save ? `a save for ${s.origin ?? "nobody"}${s.typedRow ? ", second row typed" : ""}` : `hp${s.byPlayer ? " by p1" : ""}`;
  return `${s.used}${rolls} by ${how}, hidden: ${s.hidden.join(" ") || "none"}, ${s.steps.map((x, i) => x + (i % BATCH_STEPS === BATCH_STEPS - 1 ? " |" : "")).join(" ")}`;
}
