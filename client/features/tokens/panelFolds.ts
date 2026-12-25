import { useSyncExternalStore } from "react";
import { createStore } from "zustand/vanilla";
import type { Size } from "../../lib/camera.ts";
import { theme } from "../../lib/theme.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { layoutSize } from "../device/layout.ts";
import { uiScale } from "../device/settings.ts";

/**
 * A character's page's own folds (docs/design/design-v1-look-pass.md 3.1). A fold
 * key names no creature, and a DM is the `own` viewer of every monster, so
 * a page sharing the token panel's Notes would fold Notes on every
 * monster in the next fight. Only the stat block's folds are shared, the
 * `own` relation's `statBlock` and its parts, so a character's block opens
 * or folds alike in both places.
 */
export const PAGE_FOLD_KEYS = ["page.setup", "page.setupRest", "page.uses", "page.companions", "page.companionsNone", "page.notes", "page.image", "page.stats", "page.owners"] as const;

/*
 * The token panel's folds (docs/design/design-v1-token-panel.md 3.5 and
 * docs/design/design-v1-token-panel-groups.md 5), and a character's page's:
 * which of their sections and groups show open, as this device last left them,
 * kept for the Room so a crossing of 900 px, which remounts the panel in
 * the other tree, never refolds anything. Plain functions and slots, for
 * node --test.
 */

export const FOLD_KEYS = [
  "statBlock",
  "stats",
  "settings",
  "companion",
  "owners",
  "uses",
  "notes",
  "position",
  "image",
  "card.more",
  "block.attacks",
  "block.abilities",
  "block.traits",
  "sheet.abilities",
  "sheet.weapons",
  "sheet.spells",
  "sheet.other",
  "other.statBlock",
  "other.notes",
  ...PAGE_FOLD_KEYS,
] as const;
export type FoldKey = (typeof FOLD_KEYS)[number];

/** The folds kept apart by relation (docs/design/design-v1-token-panel-groups.md 5), so a tap on another creature's Notes never folds the viewer's own. */
export type RelationFold = "statBlock" | "notes";

/** A relation fold's key: the plain key for the viewer's own creatures, `other.` and the key for the rest. */
export function relationKey(key: RelationFold, relation: "own" | "other"): FoldKey {
  return relation === "own" ? key : `other.${key}`;
}
export type Folds = Readonly<Record<FoldKey, boolean>>;

export const FOLDS_KEY = "rvtt.tokenPanelFolds";

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Where each section starts with nothing stored. The stat block opens on a
 * layout at least 900 px wide and 600 tall, where the side panel has room
 * for it beside the map. Elsewhere a block of one to three phone screens
 * would push HP and conditions out of view, so it starts folded, and so
 * does every setup section everywhere.
 */
export function foldDefaults(layout: Size): Folds {
  const wide = layout.width >= theme.layout.wideMinWidth && layout.height >= 600;
  // Another creature's Notes shows only when it holds the DM's note for everyone, which is why a player opens it, so it starts open.
  return {
    statBlock: wide,
    stats: false,
    settings: false,
    companion: false,
    owners: false,
    // What a turn spends and both rests, which hold the character's classes and level too: whoever looks for one of them knows no name to unfold.
    uses: true,
    notes: false,
    position: false,
    image: false,
    // The token card's seldom used rest (canvas/CardParts.tsx).
    "card.more": false,
    // A stat block opens on what a fight needs: a monster's attacks and the boxes its saves and checks are rolled from, a character's abilities and skills.
    "block.attacks": true,
    "block.abilities": true,
    "block.traits": false,
    "sheet.abilities": true,
    "sheet.weapons": false,
    "sheet.spells": false,
    "sheet.other": false,
    "other.statBlock": wide,
    "other.notes": true,
    // First steps shows only while a new character needs it, and leaves on its own.
    "page.setup": true,
    // What is left of them for a character that came with a stat block, whose block a fight needs in view.
    "page.setupRest": false,
    "page.uses": true,
    // A character's companions are a reason to open its page.
    "page.companions": true,
    // For a character with none the part holds only its Add. A fold of its own, so it stays as it was left while the form is open in the page's place.
    "page.companionsNone": false,
    "page.notes": false,
    "page.image": false,
    "page.stats": false,
    "page.owners": false,
  };
}

/** What storage holds, as an object, or nothing for a missing key, bad JSON, something not an object, or storage that throws. */
function stored(storage: ReadStorage | null): Record<string, unknown> {
  try {
    const raw = storage?.getItem(FOLDS_KEY) ?? null;
    if (raw === null) return {};
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The folds: each stored boolean, and the default at this layout for anything else. */
export function resolveFolds(storage: ReadStorage | null, layout: Size): Folds {
  const from = stored(storage);
  const defaults = foldDefaults(layout);
  const out = { ...defaults };
  for (const key of FOLD_KEYS) {
    const value = from[key];
    if (typeof value === "boolean") out[key] = value;
  }
  return out;
}

/** Stores one section's fold beside what is already stored, so a section never tapped keeps following its default. */
export function writeFold(storage: WriteStorage | null, key: FoldKey, open: boolean): void {
  try {
    if (!storage) return;
    const next: Record<string, boolean> = {};
    const from = stored(storage);
    for (const k of FOLD_KEYS) if (typeof from[k] === "boolean") next[k] = from[k] as boolean;
    next[key] = open;
    storage.setItem(FOLDS_KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage full: the fold lasts for this Room, which is all a blocked storage allows.
  }
}

export type PanelFolds = {
  /** The folds, resolved the first time any panel asks, from storage and the defaults at that layout, then kept. */
  get(layout: Size): Folds;
  /** A viewer's tap on a fold. `write` is false in "view as a player", which reads storage and never writes it. It ends that fold's reveal. */
  tap(key: FoldKey, open: boolean, write: boolean): void;
  /** Opens a fold for now, writing nothing, as lib/folds.ts's reveal does: the search's route to a field inside it (features/search/route.ts). */
  reveal(key: FoldKey): void;
  /** Ends every reveal. Room does this once the token's and the characters' panels have both closed. */
  endReveals(): void;
  subscribe(listener: () => void): () => void;
};

export function createPanelFolds(storage: WriteStorage | null): PanelFolds {
  let folds: Folds | null = null;
  const revealed = new Set<FoldKey>();
  // The folds with each reveal open, kept while neither changes: useSyncExternalStore needs the same object back.
  let shown: Folds | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    shown = null;
    for (const listener of listeners) listener();
  };
  return {
    get(layout) {
      folds ??= resolveFolds(storage, layout);
      if (revealed.size === 0) return folds;
      if (!shown) {
        const open = { ...folds };
        for (const key of revealed) open[key] = true;
        shown = open;
      }
      return shown;
    },
    tap(key, open, write) {
      const current = folds ?? resolveFolds(storage, { width: 0, height: 0 });
      folds = { ...current, [key]: open };
      revealed.delete(key);
      if (write) writeFold(storage, key, open);
      changed();
    },
    reveal(key) {
      if (revealed.has(key)) return;
      revealed.add(key);
      changed();
    },
    endReveals() {
      if (revealed.size === 0) return;
      revealed.clear();
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function deviceStorage(): WriteStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Per Room page (state/scope.ts): the Token sheet and the side panel's tab draw in separate trees, and both read this. */
export const panelFoldsSlot = scopeSlot(() => createPanelFolds(deviceStorage()));

/**
 * The stat block a request opened (3.4), shown open whatever the folds
 * say while it names the selected token. In the Room scope, so it lasts
 * through the remount a crossing of 900 px makes. It clears when the
 * selection moves to another token or to none, and when the viewer taps
 * the stat block's fold. It never writes the folds or storage.
 */
export const statBlockOpenedSlot = scopeSlot(() => createStore<{ tokenId: string | null }>(() => ({ tokenId: null })));

/** The override after the selection changes: kept only while it names the selected token. */
export function overrideAfterSelect(override: { tokenId: string | null }, selectedId: string | null): { tokenId: string | null } {
  return override.tokenId !== null && override.tokenId !== selectedId ? { tokenId: null } : override;
}

/** Whether a token's stat block shows open: the request's override, else the folds of the viewer's relation to it. */
export function statBlockOpen(folds: Folds, override: { tokenId: string | null }, tokenId: string, relation: "own" | "other" = "own"): boolean {
  return override.tokenId === tokenId || folds[relationKey("statBlock", relation)];
}

/** The folds for this Room, kept up to date with every tap. */
export function usePanelFolds(): { folds: Folds; slot: PanelFolds } {
  const slot = useScoped(panelFoldsSlot);
  // A render with no window, as the room search's anchor test draws the panel to markup, reads a phone's starts, as the Dice panel's folds do.
  const read = () => slot.get(typeof window === "undefined" ? { width: 0, height: 0 } : layoutSize(window, uiScale()));
  const folds = useSyncExternalStore(slot.subscribe, read, read);
  return { folds, slot };
}
