import assert from "node:assert/strict";
import { resolveDiceOp } from "./dice/resolve.ts";
import type { LogEntry, LogEvent, RoomState, Viewer } from "./model.ts";
import { oneRollTable } from "./oneRollTestutil.ts";
import { canApply } from "./permissions.ts";
import { hash128 } from "./project.ts";
import { clientOpSchema, type Op, type OpOf } from "./protocol.ts";
import { SourceTable } from "./sourceTestutil.ts";

/** Fixtures for which attack's critical hit a damage roll spends (docs/design/design-v1-one-roll-once.md 14). */

export type DiceLine = Extract<LogEvent, { type: "dice" }>;
export type Asked = Partial<Omit<OpOf<"dice.roll">, "t">>;

const deps = { canUseAsset: () => true };

/** A table whose free rolls go the whole way a room's do: the client's op checked, drawn and applied. */
export class DiceTable extends SourceTable {
  #tags = 0;
  /** What each roll taken stored, for a replay. */
  readonly stored: { op: Op; who: Viewer }[] = [];

  constructor(state: RoomState = oneRollTable()) {
    super(state);
  }

  /** What the room answers a roll, without rolling it. */
  hears(who: Viewer, asked: Asked): string {
    const op = this.#op(asked);
    assert.ok(clientOpSchema.safeParse(op).success, JSON.stringify(op));
    const said = canApply(op, who, this.state, deps);
    return said.ok ? "taken" : said.message;
  }

  /** A roll with each die at the next of `faces`, the last one again and again, and the id of its line. */
  dice(who: Viewer, asked: Asked, ...faces: number[]): string {
    assert.equal(this.hears(who, asked), "taken");
    const op = this.#op(asked);
    const resolved = resolveDiceOp(op, this.state, { draw: () => (faces.length > 1 ? faces.shift()! : faces[0]!), batch: hash128(`${who.memberId}\n${op.tag}`).slice(0, 16) });
    assert.ok(resolved.ok, JSON.stringify(resolved));
    this.stored.push({ op: resolved.op, who });
    return this.apply(resolved.op, who).log.find((l) => l.data?.type === "dice" && l.copyOf === undefined)!.id;
  }

  #op(asked: Asked): OpOf<"dice.roll"> {
    return { t: "dice.roll", tag: `tag-${++this.#tags}`, to: "all", rolls: [{ formula: "1d20+5" }], ...asked };
  }

  /** An attack's line, at 20 unless said. */
  attack(who: Viewer, asked: Asked = {}, ...faces: number[]): string {
    return this.dice(who, { ac: 15, rolls: [{ formula: "1d20+5", label: "Longsword" }], ...asked }, ...(faces.length > 0 ? faces : [20]));
  }

  line(id: string): LogEntry {
    return this.state.log.find((l) => l.id === id)!;
  }
}

/** Critical damage that spends an attack's critical hit, or none. */
export function damage(spends?: string, over: Asked = {}): Asked {
  return { rolls: [{ formula: "1d8+3", label: "Longsword critical damage, Slashing", critical: true, type: "slashing" }], ...(spends === undefined ? {} : { spends }), ...over };
}

export function diceOn(line: LogEntry | null | undefined): DiceLine | undefined {
  return line?.data?.type === "dice" ? line.data : undefined;
}
