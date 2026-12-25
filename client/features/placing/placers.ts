import type { TokenInput } from "#shared/protocol.ts";
import type { Point } from "../../lib/camera.ts";
import { scopeSlot } from "../../state/scope.ts";
import type { ToolContext } from "../tools.ts";

/** One thing the next tap would put down, as the marker draws it. */
export type Ghost = { kind: "token"; token: TokenInput } | { kind: "point"; at: Point };

/**
 * What a commit made: the id placed (the last token, or the pin), or null
 * with nothing placed. `why` then says why where nothing was sent, such as
 * a character deleted meanwhile, and is null for a refused op, whose
 * refusal the room has already shown. `leftOut` says who of several had no
 * room where the others were placed.
 */
export type Placed = { placed: string; leftOut?: string } | { placed: null; why: string | null };

/** What the room says of a commit beside the thing placed, or null for nothing. */
export function placedNote(out: Placed): string | null {
  return out.placed === null ? out.why : (out.leftOut ?? null);
}

/**
 * How a tool places what waits for the next tap, for the placement marker
 * (PlaceMarker.tsx) and the options row's Place button. A placer plans and
 * commits with the tap's own code, so a placement by keys never differs
 * from a tap at the same point.
 */
export type Placer = {
  tool: string;
  /** What the next tap at `world` would make, planned by the commit's own code. */
  ghosts(world: Point, ctx: ToolContext): readonly Ghost[];
  /** The tap's commit at `world`. `saidHidden` says that the options said hidden as the press began. */
  commit(world: Point, ctx: ToolContext, saidHidden?: boolean): Placed;
  /** What waits, in the words of the options row: "3 × Goblin Warrior", "a pin". */
  what(ctx: ToolContext): string;
  /** What the next commit would open to players for good, for the marker's description, or null. A tool whose things open nothing leaves it out. */
  warns?(ctx: ToolContext): string | null;
};

/** The placers of this Room page by their tool's id. Each tool puts its own in as it activates. */
export const placersSlot = scopeSlot(() => new Map<string, Placer>());
