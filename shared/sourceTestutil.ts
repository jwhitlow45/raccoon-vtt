import assert from "node:assert/strict";
import { keys } from "./keys.ts";
import type { DiceResult, HpSource, LogEntry, LogEvent, RoomState, SourceRef, Viewer } from "./model.ts";
import { projectEntity, projectState } from "./project.ts";
import type { ActorTarget, Op } from "./protocol.ts";
import { applyOp, type Applied } from "./reducer.ts";
import { character, DM, env, member, reveal, room, scene, token } from "./testutil.ts";

/**
 * Fixtures for where an HP change came from (docs/design/design-v1-damage-source.md):
 * a table of skeletons and goblins in the players' sight, a Shadow only the
 * DM sees, Morgan (p1's) and Thistle (p2's), on a fogged scene whose
 * revealed part is x 0 to 19.
 */
export const BATCH = "AbCdEfGhIjKlMnOp";
export const P3: Viewer = { memberId: "p3", role: "player" };
export type HpLine = Extract<LogEvent, { type: "hp" }>;
export type DiceAsked = { formula: string; label?: string; creature?: ActorTarget };

export function sourceTable(overrides: Partial<RoomState> = {}): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1 }) },
    tokens: {
      sk1: token("sk1", { name: "Skeleton", x: 2, y: 2 }),
      sk2: token("sk2", { name: "Skeleton", x: 3, y: 2 }),
      shadow: token("shadow", { name: "Shadow", x: 4, y: 4, visibility: "dm" }),
      dark: token("dark", { name: "Ghoul", x: 30, y: 2 }),
      ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`g${i + 1}`, token(`g${i + 1}`, { name: "Goblin", x: 2 + i, y: 8 })])),
      morgan: token("morgan", { kind: "pc", name: "Morgan", x: 6, y: 6, ownerIds: ["p1"], actor: { ref: "morgan-c" } }),
      thistle: token("thistle", { kind: "pc", name: "Thistle", x: 7, y: 6, ownerIds: ["p2"], actor: { ref: "thistle-c" } }),
    },
    characters: {
      "morgan-c": character("morgan-c", { name: "Morgan", ownerIds: ["p1"], actor: { ...character("x").actor, hp: { cur: 24, max: 24, temp: 0 } } }),
      "thistle-c": character("thistle-c", { name: "Thistle", ownerIds: ["p2"] }),
    },
    ...overrides,
  });
  reveal(state, "s1", { x: 0, y: 0, w: 20, h: 30 });
  return state;
}

/** One table's ops in order, each at the next number, as a room applies them. */
export class SourceTable {
  state: RoomState;
  seq: number;
  readonly opVersion: number | undefined;

  constructor(state: RoomState = sourceTable(), opVersion?: number, seq = 1) {
    this.state = state;
    this.opVersion = opVersion;
    this.seq = seq;
  }

  apply(op: Op, who: Viewer = DM): Applied {
    const result = applyOp(this.state, op, who, { ...env(this.seq++), ...(this.opVersion === undefined ? {} : { opVersion: this.opVersion }) });
    assert.ok(result.ok, `expected ${op.t} to apply, got ${result.ok ? "" : `${result.code}: ${result.message}`}`);
    this.state = result.state;
    return result;
  }

  /**
   * A free roll as the server logs it, every result 4, and the id of the
   * first line it wrote. Each roll is a batch of its own unless `batch`
   * names one another roll of the same roller shares.
   */
  roll(who: Viewer, to: "all" | "dm", rolls: DiceAsked[], extra: { batch?: string; tag?: string } = {}): string {
    const results: DiceResult[] = rolls.map(() => ({ formula: "1d8", faces: [4], total: 4 }));
    const batch = extra.batch ?? `B${String(this.seq).padStart(15, "0")}`;
    const op = { t: "sys.dice", asked: { t: "dice.roll", tag: extra.tag ?? `tag-${this.seq}`, to, rolls }, batch, results } as unknown as Op;
    const applied = this.apply(op, who);
    const line = applied.log.find((l) => l.data?.type === "dice");
    assert.ok(line, "the roll wrote a line");
    return line.id;
  }

  /** An HP change, and the stored lines it wrote about HP, the DM's first. */
  hp(who: Viewer, target: ActorTarget, change: Extract<Op, { t: "actor.hp" }>["change"], roll?: string): LogEntry[] {
    const applied = this.apply({ t: "actor.hp", target, change, ...(roll !== undefined ? { roll } : {}) } as Op, who);
    return hpLinesOf(applied.log);
  }

  /** The line `id` as `viewer` holds it, or null. */
  seen(id: string, viewer: Viewer): LogEntry | null {
    return projectEntity(keys.log(id), this.state, viewer, { sceneId: "s1" }) as LogEntry | null;
  }

  /** Every line `viewer`'s projection holds. */
  log(viewer: Viewer): LogEntry[] {
    return projectState(this.state, viewer, { sceneId: "s1" }).log;
  }
}

export function hpLinesOf(lines: readonly LogEntry[]): LogEntry[] {
  return lines.filter((l) => l.data?.type === "hp");
}

/** The source of an HP line, or undefined. */
export function sourceOf(line: LogEntry | null | undefined): HpSource | undefined {
  return line?.data?.type === "hp" ? line.data.source : undefined;
}

/** The ids of a source's creatures, tokens and characters alike. */
export function named(source: HpSource | undefined): string[] {
  return (source?.creatures ?? []).map((ref: SourceRef) => ("tokenId" in ref ? ref.tokenId : ref.characterId));
}

/** The HP line a player's projected log holds for the op numbered `seq`. */
export function hpLineFor(lines: readonly LogEntry[], seq: number): LogEntry | undefined {
  return lines.find((l) => l.data?.type === "hp" && l.id.startsWith(`${seq}:`));
}

/** A token hidden from players by the DM. */
export function hide(state: RoomState, tokenId: string): RoomState {
  return { ...state, tokens: { ...state.tokens, [tokenId]: { ...state.tokens[tokenId]!, visibility: "dm" } } };
}

/** A token shown to players. */
export function show(state: RoomState, tokenId: string): RoomState {
  return { ...state, tokens: { ...state.tokens, [tokenId]: { ...state.tokens[tokenId]!, visibility: "all" } } };
}
