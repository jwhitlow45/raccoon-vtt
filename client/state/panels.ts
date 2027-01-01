
/** UI state that never leaves the device (design section 14.1, `local`). */
export type LocalUi = {
  /** The active tool's id from client/features/tools.ts. */
  tool: string;
  /**
   * The active tool serves another part's draft while its own part is
   * hidden on this device, as the Area tool aims a trap's rig with Areas
   * hidden (docs/design/design-v1-features.md 8, D-261127-303). Set by
   * `setTool(id, { borrow: true })`, and gone with the next tool change.
   */
  toolBorrowed?: true;
  /** The selected token: the last of `selectedIds`, the one the single-token views show. */
  selectedId: string | null;
  /** Every selected token, in the order picked (state/selection.ts). */
  selectedIds: readonly string[];
  /** "Multi-select": a tap adds a token to the selection or takes it out, instead of picking only it. */
  multi: boolean;
  /** Whether the selected token's action bar shows (design 14.3). It opens on a tap and steps aside for the token's panel. */
  actionBar: boolean;
  /**
   * The viewer's latest opening of the action bar, a new object for each:
   * a tap, Actions or another show, or a select that asks for it, naming
   * the token it opened for. `gather` marks a tap that gathers or takes
   * out a token in Multi-select. An upright phone's strip may move the map
   * once for it to clear the token (state/selection.ts,
   * docs/design/design-v1-bar-compact.md 3.6). Null once the bar is off.
   */
  opening: Opening | null;
  /** The panel open as a sheet on phones, or null. */
  panel: string | null;
  /** A phone's Panels sheet, the list of every panel, is open (pages/Room.tsx). Read with `sheetOpen`. */
  panelList: boolean;
  /** The side panel's tab from 900 px up. */
  tab: string;
  /**
   * The side panel is hidden, from 900 px up (docs/design/design-v1-layout-hierarchy.md
   * 4.1). Its first value on a page comes from this device's choice or the
   * short screen's default (pages/sidePanel.ts).
   */
  sidePanelHidden: boolean;
  /**
   * A phone's open panel is hidden by Hide in its sheet's header (4.2): the
   * panel stays mounted with its state and scroll, and Panels shows it again.
   * Only for this page, never stored.
   */
  sheetHidden: boolean;
  /**
   * The panel below `tab` in the side panel (docs/design/design-v1-split-panel.md),
   * or null with one panel: the split. Kept on a phone and in a side panel
   * too short for two, so the pair shows again once there is room, and
   * never `tab` itself or a phone-only panel.
   */
  below: string | null;
  /**
   * Whether the side panel holds two panels (3.2), set by the Room page:
   * false below 900 px, and null while unknown, as while the side panel is
   * hidden, since a hidden box measures nothing. Only for this page.
   */
  splitFits: boolean | null;
  /** A request to open a panel that waits for the room to be measured before it is placed (5.1, `withSplitFits`). */
  pendingOpen: PendingOpen | null;
  /**
   * A phone's upright sheet fills the screen (docs/design/design-v1-sheet-swipe.md
   * 4.7), by a swipe up or its Expand sheet button. Every open starts at the
   * normal height, and only the sheet's closing or its replacement ends it:
   * a subpage, Hide, a rotation and the crossing of 900 px keep it latent,
   * shaping nothing until the sheet stands upright again. Never stored.
   */
  sheetExpanded: boolean;
};

/**
 * How a panel was asked for (docs/design/design-v1-split-panel.md 5.1): in a pane
 * by name, the top by a tab, More or a phone's list and the bottom by the
 * bar's name, or by a link inside a panel, `from` naming that panel. Left
 * out for every path outside the panels.
 */
export type PanelHow = { pane: "top" | "below" } | { from: string };

export type PendingOpen = { id: string; how?: PanelHow };

export const DEFAULT_TOOL = "select";

/** One opening of the action bar by the viewer (LocalUi `opening`). */
export type Opening = { tokenId: string; gather: boolean };

export const INITIAL_LOCAL: LocalUi = Object.freeze({
  tool: DEFAULT_TOOL,
  selectedId: null,
  selectedIds: Object.freeze([]) as readonly string[],
  multi: false,
  actionBar: false,
  opening: null,
  panel: null,
  panelList: false,
  tab: "tracker",
  sidePanelHidden: false,
  sheetHidden: false,
  below: null,
  splitFits: null,
  pendingOpen: null,
  sheetExpanded: false,
});

/**
 * Whether a sheet covers the bottom of a phone's map: a panel, or the list
 * of panels. What floats over the map, such as the fight's alert cards,
 * steps aside or folds for either. A hidden sheet covers nothing.
 */
export function sheetOpen(local: Pick<LocalUi, "panel" | "panelList" | "sheetHidden">): boolean {
  return (local.panel !== null && !local.sheetHidden) || local.panelList;
}

/**
 * What the panels show (docs/design/design-v1-layout-hierarchy.md 4.2): the panel
 * that is mounted, in a phone's sheet or as the side panel's tab, whether it
 * is on screen, and whether a phone's list of panels shows. A hidden sheet
 * or side panel keeps its panel mounted, so every reader asks this rather
 * than `local.panel`.
 */
export type PanelView = { panel: string | null; shown: boolean; list: boolean };

export function panelView(local: Pick<LocalUi, "panel" | "panelList" | "tab" | "sidePanelHidden" | "sheetHidden">, wide: boolean): PanelView {
  if (wide) {
    return { panel: local.tab, shown: !local.sidePanelHidden, list: false };
  }
  const shown = local.panel !== null && !local.sheetHidden;
  return { panel: local.panel, shown, list: local.panelList && !shown };
}

/*
 * The panels' changes of state, shared by the room's store and a "view as a
 * player" preview (features/dm/preview.ts), so the two follow one rule. Each
 * hands back the same object when nothing changes, so nothing renders.
 */

/** The same object when every field of `patch` already holds, so nothing renders. */
function patched(local: LocalUi, patch: Partial<LocalUi>): LocalUi {
  return (Object.keys(patch) as (keyof LocalUi)[]).every((k) => local[k] === patch[k]) ? local : { ...local, ...patch };
}

/** Whether two panels show: a split is kept and the side panel holds both (3.2). */
export function twoShow(local: Pick<LocalUi, "below" | "splitFits">): boolean {
  return local.below !== null && local.splitFits === true;
}

/** Which panel goes on top and which below, by the rules of docs/design/design-v1-split-panel.md 5.1. Pure and total. */
function placed(local: LocalUi, id: string, how: PanelHow | undefined): Pick<LocalUi, "tab" | "below"> {
  const { tab, below } = local;
  const same = { tab, below };
  const swapped = { tab: below ?? tab, below: below === null ? null : tab };
  // Rule 1: one shows. The panel goes on top, and a kept split never holds it twice.
  if (!twoShow(local)) return id === below ? swapped : { tab: id, below };
  // Rule 2: a pane named. The panel goes there, taken from the other one by a swap.
  if (how && "pane" in how) {
    if (how.pane === "top") return id === tab ? same : id === below ? swapped : { tab: id, below };
    return id === below ? same : id === tab ? swapped : { tab, below: id };
  }
  // Rule 3: a link to a panel already open leaves it where it is.
  if (id === tab || id === below) return same;
  // Rule 4: a link opens in the pane it was not pressed in, so it never covers the panel it sits in.
  return how && how.from === below ? { tab: id, below } : { tab, below: id };
}

/**
 * Opens a panel (docs/design/design-v1-split-panel.md 5.1): as a sheet below
 * 900 px, and from there up on top or below by how it was asked. A hidden
 * side panel or sheet never swallows a request to see a panel. `panel`,
 * the phone's sheet, becomes it, so a rotation shows the panel opened last.
 *
 * A phone-only panel (rule 0) becomes the sheet alone and leaves the pair
 * as it was, so the side panel never meets it. With a split kept and the
 * room unknown, the request waits in `pendingOpen` until the Room page
 * measures it (withSplitFits), since which pane it lands in depends on
 * whether two show. A later request replaces a waiting one.
 */
export function withPanel(local: LocalUi, id: string, how?: PanelHow, phoneOnly = false): LocalUi {
  const shown = { panelList: false, sidePanelHidden: false, sheetHidden: false } as const;
  // Another panel opens at its normal height (docs/design/design-v1-sheet-swipe.md 4.7).
  const sheetExpanded = local.panel === id && local.sheetExpanded;
  if (phoneOnly) return patched(local, { ...shown, panel: id, pendingOpen: null, sheetExpanded });
  if (local.below !== null && local.splitFits === null) return patched(local, { ...shown, pendingOpen: how ? { id, how } : { id } });
  return patched(local, { ...shown, ...placed(local, id, how), panel: id, pendingOpen: null, sheetExpanded });
}

/** The panel the bottom pane starts on (4.2): the role's stats, the DM's Token or a player's Characters, or Initiative when the stats are on top. */
export function startBelow(top: string, role: "dm" | "player"): string {
  const stats = role === "dm" ? "token" : "characters";
  return top === stats ? "tracker" : stats;
}

/**
 * Opens the split ("Two panels", 4.1): the open panel stays on top and the
 * role's start panel goes below. `pair`, a split this device stored (8),
 * sets both instead. An open split, or a pair that names one panel twice,
 * changes nothing.
 */
export function withSplit(local: LocalUi, role: "dm" | "player", pair?: { top: string; below: string }): LocalUi {
  if (pair) return pair.top === pair.below ? local : patched(local, { tab: pair.top, below: pair.below });
  return local.below !== null ? local : { ...local, below: startBelow(local.tab, role) };
}

/**
 * Closes the bottom panel. The phone's sheet, which named it, names the
 * top one instead. A request that waited on the room's measure no longer
 * depends on it, so it is placed at once.
 */
export function withoutBelow(local: LocalUi): LocalUi {
  if (local.below === null) return local;
  const replaced = local.panel === local.below;
  const closed = { ...local, below: null, panel: replaced ? local.tab : local.panel, pendingOpen: null, sheetExpanded: !replaced && local.sheetExpanded };
  return local.pendingOpen ? withPanel(closed, local.pendingOpen.id, local.pendingOpen.how) : closed;
}

/** The two panels change places. */
export function withSwap(local: LocalUi): LocalUi {
  return local.below === null ? local : { ...local, tab: local.below, below: local.tab };
}

/**
 * The Room page's measure of the side panel (3.2): whether it holds two,
 * false below 900 px, null while unknown. A request that waited for it
 * (`pendingOpen`) is placed in the same change, so it never paints a frame
 * in the wrong pane.
 */
export function withSplitFits(local: LocalUi, fits: boolean | null): LocalUi {
  const next = local.splitFits === fits ? local : { ...local, splitFits: fits };
  const waiting = next.pendingOpen;
  if (waiting === null || fits === null) return next;
  return withPanel({ ...next, pendingOpen: null }, waiting.id, waiting.how);
}

/** The same through panelChanges: where the panel that waited for the measure is held up by a form, the measure stands alone, and the panel opens on the form's Discard. */
export function measureSplit(change: ReturnType<typeof panelChanges>["change"], local: LocalUi, fits: boolean | null): void {
  const { pendingOpen } = local;
  change(
    (now) => withSplitFits(patched(now, { pendingOpen }), fits),
    (now) => withSplitFits(patched(now, { pendingOpen: null }), fits),
  );
}

/**
 * Opens or closes a phone's list of panels. Opening it drops a hidden
 * panel, as opening another panel would. Closing it leaves a hidden panel
 * hidden, which would otherwise pop up.
 */
export function withPanelList(local: LocalUi, open: boolean): LocalUi {
  if (open && local.sheetHidden) return { ...local, panel: null, panelList: true, sheetHidden: false, sheetExpanded: false };
  return local.panelList === open ? local : { ...local, panelList: open, sheetExpanded: false };
}

/** Closes the open panel for good. */
export function withoutPanel(local: LocalUi): LocalUi {
  if (local.panel === null && !local.sheetHidden) return local;
  return { ...local, panel: null, sheetHidden: false, sheetExpanded: false };
}

/** Closes whatever sheet stands over a phone's map, hidden or not. */
export function withoutSheets(local: LocalUi): LocalUi {
  if (local.panel === null && !local.panelList && !local.sheetHidden && !local.sheetExpanded) return local;
  return { ...local, panel: null, panelList: false, sheetHidden: false, sheetExpanded: false };
}

/** Fills the screen with a phone's upright sheet, or brings it back to its normal height. With no sheet there is nothing to fill. */
export function withSheetExpanded(local: LocalUi, on: boolean): LocalUi {
  const next = on && (local.panel !== null || local.panelList);
  return local.sheetExpanded === next ? local : { ...local, sheetExpanded: next };
}

/** Hides a phone's open panel, or shows it again. With no panel open there is nothing to hide. */
export function withSheetHidden(local: LocalUi, hidden: boolean): LocalUi {
  const next = hidden && local.panel !== null;
  return local.sheetHidden === next ? local : { ...local, sheetHidden: next };
}

export function withSidePanelHidden(local: LocalUi, hidden: boolean): LocalUi {
  return local.sidePanelHidden === hidden ? local : { ...local, sidePanelHidden: hidden };
}

/** The side panel at rest: its two panels, whether it is hidden, and the panel that a turn below 900 px would open as a sheet. */
export type SideStand = Readonly<Pick<LocalUi, "tab" | "below" | "panel" | "sidePanelHidden">>;

export function sideStand(local: LocalUi): SideStand {
  return { tab: local.tab, below: local.below, panel: local.panel, sidePanelHidden: local.sidePanelHidden };
}

/** Puts the side panel back as it stood, in one change, so what this device stores of it (pages/splitPanes.ts) never sees a step between. */
export function withSide(local: LocalUi, stand: SideStand): LocalUi {
  return patched(local, { ...stand, pendingOpen: null, sheetExpanded: local.panel === stand.panel && local.sheetExpanded });
}

/**
 * Asked before a change that may take a panel off the page, with how the
 * panels would stand. True once a form in one that goes has asked "Throw
 * away your changes?": the change then waits, and `go` makes it once Discard
 * answers (lib/drafts.ts PanelDrafts).
 */
export type PanelHold = (next: LocalUi, go: () => void) => boolean;

/**
 * The changes of panels that a form can hold up, for the room's store and a
 * preview alike. `held` is what a change that waits does meanwhile.
 */
export function panelChanges(read: () => LocalUi, write: (local: LocalUi) => void): { hold(by: PanelHold | null): void; change(next: (local: LocalUi) => LocalUi, held?: (local: LocalUi) => LocalUi): void } {
  let holder: PanelHold | null = null;
  const change = (next: (local: LocalUi) => LocalUi, held?: (local: LocalUi) => LocalUi) => {
    const local = read();
    const then = next(local);
    if (then === local) return;
    if (!holder?.(then, () => change(next, held))) write(then);
    else if (held) write(held(read()));
  };
  return { hold: (by) => void (holder = by), change };
}

/**
 * The layout crossed 900 px. A phone's hidden sheet means nothing beside a
 * side panel, which shows that panel's tab, shown or hidden by its own
 * state. Back below 900 px the side panel's tab opens as a sheet, as
 * `panel` holds it, hidden when the side panel was, so a panel the viewer
 * hid never pops up on a rotation. A sheet that fills the screen stays so,
 * latent, until it closes (withSheetExpanded).
 */
export function crossWide(local: LocalUi, wide: boolean): LocalUi {
  if (wide) return local.sheetHidden ? { ...local, sheetHidden: false } : local;
  return local.sidePanelHidden && local.panel !== null && !local.sheetHidden ? { ...local, sheetHidden: true } : local;
}
