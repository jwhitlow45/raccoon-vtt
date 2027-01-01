import { GUIDE_PATH } from "./guide.ts";

/** The docs page's path. The page lists every written doc the app serves. */
export const DOCS_PATH = "/docs";
export const QUICK_START_PATH = "/docs/dm-quick-start";
export const PLAYER_GUIDE_PATH = "/docs/player-guide";

export type DocEntry = {
  path: string;
  title: string;
  description: string;
  /** Its source in the repository's docs/, by the name the other docs link to. */
  file: string;
  /** How many of its first sections are steps, which its page numbers from 1. */
  steps?: number;
};

const QUICK_START: DocEntry = {
  path: QUICK_START_PATH,
  title: "DM quick start",
  description: "A new room, a map, monsters and a first fight, in five steps.",
  file: "dm-quick-start.md",
  steps: 5,
};
const PLAYER_GUIDE: DocEntry = { path: PLAYER_GUIDE_PATH, title: "Player guide", description: "Joining, your character and your turn.", file: "player-guide.md" };
export const DM_GUIDE: DocEntry = { path: GUIDE_PATH, title: "DM guide", description: "Building maps and running fights, step by step.", file: "dm-guide.md" };

/** The two short docs, each the first page its readers open (pages/StartGuide.tsx). */
export const STARTS = { dm: QUICK_START, player: PLAYER_GUIDE } as const;
export type StartDoc = keyof typeof STARTS;

/**
 * Every written doc, in the order the Docs page lists them. A new doc is
 * one entry here and one route in lib/router.ts.
 */
export const DOCS: readonly DocEntry[] = [QUICK_START, PLAYER_GUIDE, DM_GUIDE];
