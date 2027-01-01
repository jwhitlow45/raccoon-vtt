import { GUIDE_PATH } from "./guide.ts";

/** The docs page's path. The page lists every written doc the app serves. */
export const DOCS_PATH = "/docs";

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
  path: "/docs/dm-quick-start",
  title: "DM quick start",
  description: "A new room, a map, monsters and a first fight, in five steps.",
  file: "dm-quick-start.md",
  steps: 5,
};
const PLAYER_GUIDE: DocEntry = { path: "/docs/player-guide", title: "Player guide", description: "Joining, your character and your turn.", file: "player-guide.md" };
export const DM_GUIDE: DocEntry = { path: GUIDE_PATH, title: "DM guide", description: "Building maps and running fights, step by step.", file: "dm-guide.md" };

/** The two short docs, each the first page its readers open (pages/StartGuide.tsx). */
export const STARTS = { dm: QUICK_START, player: PLAYER_GUIDE } as const;
export type StartDoc = keyof typeof STARTS;

/**
 * Every written doc, in the order the Docs page lists them. A new doc is
 * one entry here, one route in lib/router.ts and its text in the page that
 * draws it (pages/StartGuide.tsx for a short one). Its file is named in the
 * Dockerfile, and in .dockerignore, which leaves out the rest of docs/.
 */
export const DOCS: readonly DocEntry[] = [QUICK_START, PLAYER_GUIDE, DM_GUIDE];
