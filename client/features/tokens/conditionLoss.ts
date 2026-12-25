import type { Effect } from "#shared/model.ts";
import { aboutOf } from "../../components/kinds/asking.ts";

type Details = Pick<Effect, "id" | "key" | "duration" | "ends" | "save" | "spell" | "label" | "glyph" | "level">;

/**
 * What goes with these conditions as they come off and one tap would not put
 * back: how long each lasts, the save that ends it, its spell, trigger or
 * own words, and a number on it. Null where each is as the tap that puts it
 * on leaves it. A player has no Undo for a condition, so theirs asks first
 * where this is not null. What it returns is what the question is about
 * (components/kinds/asking.ts aboutOf): all of these conditions with their
 * details, so the question falls once another device changes any of them.
 * They go by id, since a group's creatures come as they draw, and one that
 * is resized would trade places with another.
 */
export function conditionLoss(effects: readonly Details[]): string | null {
  const details = (e: Details) => [e.duration, e.ends, e.save, e.spell, e.label, e.glyph, e.key === "exhaustion" && e.level === 1 ? undefined : e.level];
  if (!effects.some((e) => details(e).some((d) => d !== undefined && d !== ""))) return null;
  return aboutOf([...effects].sort((a, b) => (a.id < b.id ? -1 : 1)).map((e) => [e.id, ...details(e)]));
}
