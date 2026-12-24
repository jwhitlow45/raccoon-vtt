import type { ClassResource } from "#shared/model.ts";
import { left } from "../resources/logic.ts";

/** What is left of the first two class resources, for the folded line of Uses and rest: "Rage 2/3, Ki 4/5, 1 more". */
export function usesWords(resources: readonly Pick<ClassResource, "name" | "max" | "used">[] | undefined): string {
  if (!resources || resources.length === 0) return "No class resources yet";
  const more = resources.length - 2;
  return [...resources.slice(0, 2).map((r) => `${r.name} ${left(r)}/${r.max}`), ...(more > 0 ? [`${more} more`] : [])].join(", ");
}
