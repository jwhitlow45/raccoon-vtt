import type { LogEntry } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { ActorTarget, Change } from "#shared/protocol.ts";

/**
 * Whether the frame that answers a player's HP change left its creature as
 * it was. The room tells a player no such thing, since its answer could say
 * more than the frame does (docs/design/design-v1-one-roll-once.md
 * D-270101-040), so the page reads it off its copies before the frame and
 * after it. False where either lacks the exact HP, beside more HP changes
 * than this page's own (`own`), as whose did what is not to be seen then, and
 * where two of its own were on that creature, which can make up for each other.
 */
export function hpLeftAsItWas(target: ActorTarget, before: Pick<ProjectedState, "tokens" | "characters">, after: Pick<ProjectedState, "tokens" | "characters">, changes: readonly Change[], own: readonly ActorTarget[]): boolean {
  const lines = changes.filter((c) => "value" in c && (c.value as LogEntry | null)?.data?.type === "hp").length;
  const actorOf = (room: typeof before, of: ActorTarget) => {
    const worn = "characterId" in of ? { ref: of.characterId } : room.tokens[of.tokenId]?.actor;
    return worn && ("inline" in worn ? worn.inline : room.characters[worn.ref]?.actor);
  };
  const [was, now] = [actorOf(before, target), actorOf(after, target)];
  return lines <= own.length && own.filter((of) => actorOf(after, of) === now).length === 1 && was?.hp !== undefined && JSON.stringify(was) === JSON.stringify(now);
}
