import { splitAbilityTable, type AbilityBox } from "../monsters/abilityTable.ts";

/** A monster's block taken apart at its headings, each part's text as it is written. */
export type BlockParts = {
  /** Its name and the line under it. */
  title: string;
  /** Actions and every heading after it: Bonus Actions, Reactions, Legendary Actions. */
  actions: string;
  actionNames: string[];
  abilities: { before: string; boxes: AbilityBox[]; after: string; value: string };
  traits: string | null;
  traitNames: string[];
};

const ACTIONS = "### Actions";
const TRAITS = "### Traits";

/**
 * A block in the parts a DM reads at different times, or null for one that
 * has no actions or not the exact ability table every block is written with
 * (shared/statBlock.ts, the SRD's own), which draws whole.
 */
export function blockParts(text: string): BlockParts | null {
  const split = splitAbilityTable(text);
  if (!split) return null;
  const head = split.before.split("\n");
  const ac = head.findIndex((line) => line.startsWith("**AC**"));
  const lines = split.after.split("\n");
  const headings = lines.flatMap((line, i) => (line.startsWith("### ") ? [i] : []));
  const at = lines.indexOf(ACTIONS);
  if (ac < 0 || at < 0) return null;
  const traitsAt = lines.indexOf(TRAITS);
  // Traits come before Actions in every block. One written the other way round draws whole rather than lose a part.
  if (headings[0] !== (traitsAt < 0 ? at : traitsAt) || (traitsAt >= 0 && headings[1] !== at)) return null;
  const body = (from: number, to?: number) => lines.slice(from, to).join("\n").trim();
  const actions = body(at + 1);
  const traits = traitsAt < 0 ? null : body(traitsAt + 1, at);
  const after = body(0, headings[0]);
  return {
    title: head.slice(0, ac).join("\n").trim(),
    actions,
    actionNames: entryNames(actions),
    abilities: { before: head.slice(ac).join("\n").trim(), boxes: split.abilities, after, value: numbersWords(head[ac]!, after) },
    traits,
    traitNames: traits === null ? [] : entryNames(traits),
  };
}

/** What each entry is called: "Rend", "Fire Breath", without its uses in brackets. */
function entryNames(text: string): string[] {
  return [...text.matchAll(/^\*\*(.+?)\.\*\*/gm)].map((m) => m[1]!.replace(/\s*\(.*\)$/, "").replace(/\\(.)/g, "$1"));
}

/** "AC 19, CR 17". */
function numbersWords(acLine: string, after: string): string {
  const ac = /^\*\*AC\*\* (\S+)/.exec(acLine)?.[1];
  const cr = /^\*\*CR\*\* (\S+)/m.exec(after)?.[1];
  return [ac === undefined ? "" : `AC ${ac}`, cr === undefined ? "" : `CR ${cr}`].filter(Boolean).join(", ");
}

/** What a folded part holds by name: the first two, and how many more. */
export function namesWords(names: readonly string[]): string {
  const more = names.length - 2;
  return names.slice(0, 2).join(", ") + (more > 0 ? `, ${more} more` : "");
}
