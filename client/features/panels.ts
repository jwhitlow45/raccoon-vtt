import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import type { IconName } from "../components/Icon.tsx";
import type { HeaderMenu } from "../components/HeaderDots.tsx";
import type { HeaderAsks, HeaderBack } from "../components/SheetHeader.tsx";
import { findOpener, markedControl, openerOf, type Opener } from "../lib/opener.ts";
import { retryableLazy } from "../lib/retryableLazy.ts";
import { useLeaveFirst } from "../lib/sheetSwipe.ts";
import { claimShown } from "./modules/gate.ts";
import type { FeatureChoices } from "./modules/store.ts";
import { scopeSlot, useScopedIfAny } from "../state/scope.ts";
import { useRoomHereIfAny } from "../state/view.ts";
// The starter catalog's background load joins the panels' (features/starter/catalog.ts). Its pickers live in lazy panels, too late to register it.
import "./starter/catalog.ts";

/**
 * The room's panels (design section 14.4): bottom sheets on phones, sheets
 * docked on the right in phone landscape, tabs of the side panel from
 * 900 px up.
 *
 * Why a registry: each feature owns its panel in its own file, and the Room
 * page renders whatever is listed here. Every panel loads lazily (section
 * 14.1), so a player's first load carries none of them, and a DM-only panel
 * never loads for a player at all. A load that fails can be tried again
 * (lib/retryableLazy.ts), so a panel opened offline opens once back online.
 *
 * A panel is a default-exported React component that takes PanelProps and
 * reads the room with the hooks in state/view.ts. A minimal one, say
 * client/panels/HandoutsPanel.tsx:
 *
 *   export default function HandoutsPanel(props: PanelProps) {
 *     const handouts = useRoomView((s) => s.view?.handouts);
 *     return <ul>{Object.values(handouts ?? {}).map((h) => <li key={h.id}>{h.title}</li>)}</ul>;
 *   }
 *
 * and here, with its icon from components/Icon.tsx: `panel({ id: "handouts", title: "Handouts", icon: "library", order: 60, load: () => import("../panels/HandoutsPanel.tsx") }),`
 */

/**
 * A panel's close (PanelProps.close). A press that picks a tool which waits
 * for a tap on the map, such as Place a token or Pin to the map, says so
 * with `placing`: on a wide screen the side panel then keeps its panel
 * tucked away, so a turn below 900 px shows the map and the tool's options
 * (pages/Room.tsx closeSidePanel). Any other close leaves the side panel's
 * panel open, as Add and place does.
 */
export type PanelClose = (options?: { placing?: boolean }) => void;

export type PanelProps = {
  /** The token selected on the map, if any. */
  selectedTokenId: string | null;
  /** Closes the panel's sheet on phones. On wide screens the side panel stays, tucked away when `placing` (PanelClose). */
  close: PanelClose;
  /**
   * Whether the panel is on screen. A hidden sheet or side panel keeps its
   * panel mounted (docs/design/design-v1-layout-hierarchy.md 4.2), so whatever
   * marks content read asks this first.
   */
  shown: boolean;
};

/**
 * Which group a panel is in (docs/design/design-v1-layout-hierarchy.md M3): the
 * ones a table reaches for in play, the ones that run the table, the ones for
 * preparing, and the room's own: Chat, whose button stands in the top bar,
 * and Menu. The groups keep to the order's ranges: play 10 to 20, table 30
 * to 39, prepare 40 to 48, and the room's 80 to 90. A player's list is not
 * grouped, so a player's Sound and Time follow Areas
 * (docs/design/design-v1-panel-groups.md 3), and Characters, which a player
 * reaches for in play, follows Dice (`playerOrder`). tabGroup gives all
 * three In play's gaps in a player's tab row.
 */
export type PanelGroup = "play" | "table" | "prepare" | "room";

export type PanelDef = {
  id: string;
  title: string;
  /** Its icon, before its name in a tab, More's list and a phone's Panels list, or over it in a tab row too narrow for both side by side (docs/design/design-v1-icons-2.md 3). */
  icon: IconName;
  dmOnly: boolean;
  /** Only where panels are sheets, below 900 px: from there up the side panel shows it another way. */
  narrowOnly: boolean;
  /** Position among the tabs and toolbar buttons, lowest first. */
  order: number;
  /** Its position in a player's list, where that is not `order`: a DM prepares characters, while a player opens theirs in play. */
  playerOrder?: number;
  group: PanelGroup;
  /**
   * It has a button in the top bar at every size, so the side panel's row
   * keeps no tab for it unless this device's Tab row asks for one
   * (inTabRow). That tab then stands here among the others, not at the
   * lists' end, where the row would never reach it.
   */
  tabOnAsk?: { order: number; group: PanelGroup };
  /** It shows its newest line at its foot, so it opens there each time it shows, never where it was left. */
  opensAtEnd?: true;
  /** Its close throws nothing away, so a swipe closes its sheet, or goes back to the list, whatever is typed in it. */
  keeps?: true;
  /** What the panel is about, where that comes from outside it: "selection", the selected token (panelSubject). */
  subject?: "selection";
  /** Listed for a player only while their view holds the room's clock, or the panel is open (panelsFor). The DM always has it. */
  needsClock: boolean;
  /** Listed for a player only while the room plays something they receive, or the panel is open (panelsFor). The DM always has it. */
  needsSound: boolean;
  /** The DM guide's section on this panel, a heading's anchor in docs/dm-guide.md, for the DM's Guide link at its foot (panels/Panels.tsx). */
  guide?: string;
  Component: ComponentType<PanelProps>;
};

function panel(def: {
  id: string;
  title: string;
  icon: IconName;
  order: number;
  playerOrder?: number;
  group: PanelGroup;
  tabOnAsk?: { order: number; group: PanelGroup };
  opensAtEnd?: true;
  keeps?: true;
  dmOnly?: boolean;
  narrowOnly?: boolean;
  needsClock?: boolean;
  needsSound?: boolean;
  subject?: "selection";
  guide?: string;
  load: () => Promise<{ default: ComponentType<PanelProps> }>;
}): PanelDef {
  const dmOnly = def.dmOnly ?? false;
  const Component = retryableLazy(def.load, { roles: dmOnly ? ["dm"] : ["dm", "player"] });
  return {
    id: def.id,
    title: def.title,
    icon: def.icon,
    order: def.order,
    ...(def.playerOrder === undefined ? null : { playerOrder: def.playerOrder }),
    group: def.group,
    ...(def.tabOnAsk ? { tabOnAsk: def.tabOnAsk } : null),
    ...(def.opensAtEnd ? { opensAtEnd: def.opensAtEnd } : null),
    ...(def.keeps ? { keeps: def.keeps } : null),
    dmOnly,
    narrowOnly: def.narrowOnly ?? false,
    needsClock: def.needsClock ?? false,
    needsSound: def.needsSound ?? false,
    ...(def.subject ? { subject: def.subject } : null),
    ...(def.guide ? { guide: def.guide } : null),
    Component,
  };
}

/** The Sound and Time panels' ids, for whatever opens them or reads whether they show. */
export const SOUND_PANEL = "sound";
export const TIME_PANEL = "time";
/** The panel of messages and the log. Its id is the one stored tab choices, links and unread keys have always held. */
export const CHAT_PANEL = "log";

/**
 * Every panel, one per line, ordered by use (docs/design/design-v1-layout-hierarchy.md
 * M3): in play the DM and the players look for the token, Initiative and the
 * party first, so they lead, and the panels for preparing a session follow.
 * The Token panel stays first and Initiative second, the side panel's
 * default tab. Chat stands at the end, before Menu: its own button in the
 * top bar (pages/RoomChrome.tsx ChatButton) is the way to it, and the lists
 * keep it for whoever looks there.
 */
export const PANELS: readonly PanelDef[] = [
  panel({ id: "token", title: "Token", icon: "token", order: 10, group: "play", subject: "selection", guide: "tokens", load: () => import("../panels/TokenPanel.tsx") }),
  panel({ id: "tracker", title: "Initiative", icon: "combat", order: 12, group: "play", guide: "initiative", load: () => import("../panels/TrackerPanel.tsx") }),
  panel({ id: "dice", title: "Dice", icon: "dice", order: 15, group: "play", subject: "selection", guide: "dice", load: () => import("./dice/DicePanel.tsx") }),
  panel({ id: "scenes", title: "Scenes", icon: "scenes", order: 32, group: "table", dmOnly: true, guide: "scenes", load: () => import("../panels/ScenesPanel.tsx") }),
  panel({ id: "library", title: "Library", icon: "library", order: 48, group: "prepare", load: () => import("../panels/LibraryPanel.tsx") }),
  panel({ id: "areas", title: "Areas", icon: "areas", order: 20, group: "play", guide: "areas", load: () => import("./areas/AreasPanel.tsx") }),
  // Sound before Time: at 640 px the tab row holds nine tabs, and the ninth is the first of Run the table after Scenes (docs/design/design-v1-sound-layout.md 3.1).
  panel({ id: SOUND_PANEL, title: "Sound", icon: "music", order: 34, group: "table", needsSound: true, guide: "music-and-sound", load: () => import("./sound/panel/SoundPanel.tsx") }),
  panel({ id: TIME_PANEL, title: "Time", icon: "time", order: 36, group: "table", needsClock: true, guide: "time-and-the-calendar", load: () => import("./clock/TimePanel.tsx") }),
  panel({ id: CHAT_PANEL, title: "Chat", icon: "log", order: 80, group: "room", tabOnAsk: { order: 16, group: "play" }, opensAtEnd: true, keeps: true, load: () => import("../panels/LogPanel.tsx") }),
  panel({ id: "journal", title: "Journal", icon: "journal", order: 18, group: "play", load: () => import("./journal/JournalPanel.tsx") }),
  panel({ id: "characters", title: "Characters", icon: "characters", order: 44, playerOrder: 17, group: "prepare", guide: "characters-and-their-stat-blocks", load: () => import("./tokens/CharactersPanel.tsx") }),
  panel({ id: "monsters", title: "Monsters", icon: "monsters", order: 40, group: "prepare", dmOnly: true, guide: "monsters", load: () => import("./tokens/MonstersPanel.tsx") }),
  panel({ id: "encounters", title: "Encounters", icon: "encounters", order: 42, group: "prepare", dmOnly: true, guide: "encounters", load: () => import("./encounters/EncountersPanel.tsx") }),
  // From 900 px up the party bar sits atop the side panel instead (features/party/PartyDock.tsx).
  panel({ id: "party", title: "Party", icon: "group", order: 14, group: "play", dmOnly: true, narrowOnly: true, load: () => import("./party/PartyPanel.tsx") }),
  panel({ id: "dm", title: "DM", icon: "dm", order: 30, group: "table", dmOnly: true, guide: "dm-panel", load: () => import("../panels/DmPanel.tsx") }),
  panel({ id: "outliner", title: "Outliner", icon: "outliner", order: 46, group: "prepare", guide: "outliner", load: () => import("./outliner/OutlinerPanel.tsx") }),
  panel({ id: "menu", title: "Menu", icon: "more", order: 90, group: "room", load: () => import("../panels/MenuPanel.tsx") }),
];

/**
 * What a player's view holds that some panels wait for, each counting the
 * panel already open too (docs/design/design-v1-sound-layout.md 3.2).
 * `clock`: the room's clock, or Time open, so Time is listed
 * (docs/design/design-v1-calendar.md 4.4). `sound`: something playing that
 * they receive, or Sound open, so Sound is listed
 * (docs/design/design-v1-music.md 4.1). The DM has both panels always. Room
 * works these out (pages/Room.tsx), so this only decides what is listed.
 */
export type PanelsForOptions = {
  clock?: boolean;
  sound?: boolean;
  /** This page's parts choices (features/modules/gate.ts): EVERYTHING in a preview or on a table display. Left out, this device's. */
  choices?: FeatureChoices;
  /** Whether a panel is open now, so a hidden part's panel that a link opened stays listed while it is open (D-261127-129). */
  open?: (id: string) => boolean;
};

/** Whether a role is offered a panel (panelsFor). A panel of a part hidden on this device is not, but while it is open. */
export function panelOffered(p: PanelDef, role: "dm" | "player", wide = false, opts: PanelsForOptions = {}): boolean {
  if (p.dmOnly && role !== "dm") return false;
  if (!claimShown("panel", p.id, role, opts.choices) && opts.open?.(p.id) !== true) return false;
  if (wide && p.narrowOnly) return false;
  if (role === "player" && p.needsClock && !opts.clock) return false;
  if (role === "player" && p.needsSound && !opts.sound) return false;
  return true;
}

/** Where a panel stands in a role's lists. */
const placeOf = (p: PanelDef, role: "dm" | "player"): number => (role === "player" ? p.playerOrder : undefined) ?? p.order;

/** The panels a role is offered, in the registry's order for that role: the side panel's from 900 px up (`wide`), a phone's list below. */
export function panelsFor(role: "dm" | "player", wide = false, opts: PanelsForOptions = {}): PanelDef[] {
  return PANELS.filter((p) => panelOffered(p, role, wide, opts)).sort((a, b) => placeOf(a, role) - placeOf(b, role));
}

/** `panels` as the side panel's row of tabs reads them, where a tab this device asked for has a place of its own (PanelDef.tabOnAsk). */
export function tabOrder(panels: readonly PanelDef[], role: "dm" | "player"): PanelDef[] {
  const place = (p: PanelDef) => p.tabOnAsk?.order ?? placeOf(p, role);
  return [...panels].sort((a, b) => place(a) - place(b));
}

/** The labels of a DM's groups of panels (docs/design/design-v1-layout-hierarchy.md M3). The room's own, Chat and Menu, follow a plain line instead. */
const GROUP_LABELS: Partial<Record<PanelGroup, string>> = { play: "In play", table: "Run the table", prepare: "Prepare" };

/**
 * The group whose gaps a panel's tab follows in the side panel's row. Run the
 * table is a DM's group: in a player's ungrouped row Sound and Time keep In
 * play's gaps, and so does Characters, which stands among In play's panels
 * there and would otherwise open a gap on each side of itself.
 */
export function tabGroup(p: PanelDef, grouped: boolean): PanelGroup {
  if (p.tabOnAsk) return p.tabOnAsk.group;
  return !grouped && (p.group === "table" || p.playerOrder !== undefined) ? "play" : p.group;
}

export type PanelSection = {
  /** The group, or "all" for a list with no groups. */
  key: PanelGroup | "all";
  /** "In play", "Run the table" or "Prepare" over the section's panels. */
  label?: string;
  /** A plain line before the section, as before Chat and Menu. */
  line: boolean;
  panels: PanelDef[];
};

/**
 * Panels in sections, one rule for a DM's phone list of panels and the
 * side panel's More (docs/design/design-v1-panel-tabs.md 4.1), so a phone and a
 * computer group them one way. Grouped, for a DM, each group in the slice
 * opens a section, under its label, and Chat and Menu after a plain line. A group
 * with no panel in the slice has no section, so More's list shows a label
 * only over panels it holds. A player's list is not grouped: five panels
 * read at a glance. The order stays the slice's, the registry's.
 */
export function panelSections(panels: readonly PanelDef[], grouped: boolean): PanelSection[] {
  if (!grouped) return panels.length > 0 ? [{ key: "all", line: false, panels: [...panels] }] : [];
  const sections: PanelSection[] = [];
  for (const p of panels) {
    const last = sections[sections.length - 1];
    if (last?.key === p.group) {
      last.panels.push(p);
      continue;
    }
    const label = GROUP_LABELS[p.group];
    sections.push({ key: p.group, ...(label ? { label } : null), line: label === undefined, panels: [p] });
  }
  return sections;
}

export function panelById(id: string | null): PanelDef | undefined {
  return id === null ? undefined : PANELS.find((p) => p.id === id);
}

/**
 * Panel ids that left the registry, and the panel that took each one's
 * place (docs/design/design-v1-sound-layout.md 3.3): Ambiance went, and
 * Time and Sound are panels again. Ambiance names Sound, since a running
 * clock kept its Time folded, so a DM who kept Ambiance open kept it for
 * sound. "time" and "sound" are real ids again, so a split stored before
 * Ambiance reads as it was. Never aliases in the registry, which a list
 * could show twice.
 */
export const PANEL_RENAMES: Readonly<Record<string, string>> = Object.freeze({ ambiance: SOUND_PANEL });

/**
 * A panel id as the registry knows it now, for an id that may be old: a
 * stored split, a reopen after a reload, or a stale caller of openPanel. An
 * id that was never renamed comes back as it is. Only the map's own keys
 * count, so a stored "constructor" never reads the object's prototype.
 */
export function canonicalPanelId(id: string): string {
  return Object.hasOwn(PANEL_RENAMES, id) ? (PANEL_RENAMES[id] as string) : id;
}

/**
 * A panel's subpage, as the sheet or side panel shows it in its header
 * (docs/design/design-v1-visual.md 2.3): Members inside Menu, a journal page, the
 * encounter editor. `title` is the subpage's name and `parent` the panel's,
 * for the back button's name, "Back to Menu". `armed` is a question the
 * back button asks first, such as "Discard changes?", and `onStay` takes it
 * back (SheetHeader.tsx HeaderBack).
 *
 * `id` names the subpage for good, for a subpage whose title can change
 * while it is open: the encounter editor, named by the draft's name as it
 * is typed, or a journal page renamed from another device. Focus follows
 * a change of subpage (useSubpageFocus), and with an `id` a new title is
 * not one. Without it the title is the subpage's identity.
 *
 * `backTo` names, by their `data-opener` ids, where focus goes as the
 * subpage closes when the control pressed to open it is not there: a
 * subpage the panel opened onto, or one whose opener went, or a subpage
 * opened from another subpage, such as a form from a character's page,
 * whose opener lives on that page. The first found wins, so a character's
 * page names its row and then the rows around it, and focus survives the
 * page's own delete.
 *
 * `menu` holds what can be done to the page as a whole, such as Delete
 * encounter, behind three dots in the header (components/HeaderDots.tsx).
 */
export type PanelHeader = {
  title: string;
  parent: string;
  onBack(): void;
  id?: string;
  backTo?: readonly string[];
  /** Back takes nothing away: both pages stay mounted, so a form on the other one only comes back into sight and has nothing to ask. */
  keeps?: boolean;
  menu?: HeaderMenu | null;
} & HeaderAsks;

/**
 * Which subpage shows, not what it is called: a title typed or renamed in
 * place is no change of page, and two pages with one title differ by their
 * ids. Focus follows it (useSubpageFocus), and a sheet's swipe ends when it
 * changes (lib/sheetSwipe.ts).
 */
export function subpageKey(subpage: Pick<PanelHeader, "parent" | "title" | "id">): string {
  return `${subpage.parent}\n${subpage.id ?? subpage.title}`;
}

/** Publishes a panel's subpage to its host, and hands back what withdraws it. */
type PublishHeader = (header: PanelHeader) => () => void;

const PanelHeaderContext = createContext<PublishHeader | null>(null);

const PanelHereContext = createContext<string | null>(null);

const PanelShownContext = createContext(true);

/**
 * Whether the panel the calling code is drawn in is on screen. A hidden
 * sheet or pane keeps its panel mounted, so whatever watches a roll for the
 * sake of saying it (a stat block's result line) stops while this is false
 * and leaves the roll to the surface that is shown. True outside the panels.
 */
export function usePanelShown(): boolean {
  return useContext(PanelShownContext);
}

/**
 * The id of the panel the calling code is drawn in, or null outside the
 * panels, such as on the map or in the token window. A link inside a
 * panel passes it as `from` when it opens another panel (state/panels.ts
 * PanelHow), so with two panels it opens in the other pane and never
 * covers the one it was pressed in (docs/design/design-v1-split-panel.md 5.1). A
 * panel never names itself, since the same code may draw in either pane.
 */
export function usePanelHere(): string | null {
  return useContext(PanelHereContext);
}

/** Names the panel inside it for usePanelHere. PanelBody wraps each panel in one. */
export function PanelHere(props: { id: string; shown?: boolean; children?: ReactNode }): ReactElement {
  return createElement(PanelHereContext.Provider, { value: props.id }, createElement(PanelShownContext.Provider, { value: props.shown ?? true }, props.children));
}

/**
 * Names the subpage a panel shows, or null while it shows its own first
 * page. The host around the panel (PanelHeaderHost) then titles its header
 * with the subpage and wires its back button to `onBack`, so a phone sheet
 * says "Members" with "Back to Menu" instead of a second back link in the
 * body.
 *
 * Why a context and not a prop: the panels are lazy components behind one
 * registry, and only some of them have subpages. A panel that names none
 * changes nothing, and where no host listens (a panel rendered outside the
 * room, or before the room wires it) the hook does nothing at all, so a
 * panel can adopt it on its own.
 *
 * `onBack`, `onStay` and the menu's `onPick` may be new functions on every render:
 * the host always calls the latest one. A change of title, parent, armed
 * label or of what the menu shows publishes again, in a layout effect, so
 * the header never paints a frame behind.
 *
 * A form on the page that asks before it goes (components/useLeaveAsk.tsx)
 * answers Back first, so the page's owner hears only of a Back that leaves.
 */
export function usePanelHeader(header: PanelHeader | null): void {
  const publish = useContext(PanelHeaderContext);
  const leaveFirst = useLeaveFirst();
  const onBack = useRef(header?.onBack);
  onBack.current = header?.onBack;
  const onStay = useRef(header?.onStay);
  onStay.current = header?.onStay;
  const onPick = useRef(header?.menu?.onPick);
  onPick.current = header?.menu?.onPick;
  const title = header?.title ?? null;
  const parent = header?.parent ?? null;
  const armed = header?.armed ?? null;
  const keeps = header?.keeps === true;
  const id = header?.id;
  // By value, so a list made anew on every render publishes nothing new.
  const backTo = header?.backTo?.join("\n");
  const menu = menuKey(header?.menu);
  useLayoutEffect(() => {
    if (!publish || title === null || parent === null) return;
    return publish({
      title,
      parent,
      armed,
      onBack: () => (keeps ? onBack.current?.() : leaveFirst(() => onBack.current?.())),
      onStay: () => onStay.current?.(),
      ...(id === undefined ? null : { id }),
      ...(backTo === undefined ? null : { backTo: backTo.split("\n") }),
      ...(menu === null ? null : { menu: menuFrom(menu, (...pick) => onPick.current?.(...pick)) }),
    });
  }, [publish, leaveFirst, title, parent, armed, keeps, id, backTo, menu]);
}

/** What a page's menu shows, as one value to compare: a menu is made anew on every render. Its items hold nothing but words and marks. Null for none, and for one with nothing in it. */
export function menuKey(menu: HeaderMenu | null | undefined): string | null {
  return menu && menu.items.length > 0 ? JSON.stringify([menu.label, menu.items]) : null;
}

export function menuFrom(key: string, onPick: HeaderMenu["onPick"]): HeaderMenu {
  const [label, items] = JSON.parse(key) as [string, HeaderMenu["items"]];
  return { label, items, onPick };
}

/**
 * The host's side of usePanelHeader: a subpage goes to the host's latest
 * `onHeader`, and its withdrawal goes back to the same one. A host reused
 * for another panel, as the phone's sheet reuses its body when one panel
 * replaces another, has already taken the incoming panel's `onHeader` when
 * the outgoing panel's cleanup runs, so a withdrawal sent to the latest
 * would clear the incoming panel's header and leave the outgoing one's
 * behind, its Back doing nothing the next time that panel opens.
 */
export function headerSink(latest: { readonly current: (header: PanelHeader | null) => void }): PublishHeader {
  return (header) => {
    const target = latest.current;
    target(header);
    return () => target(null);
  };
}

/**
 * Listens for the subpage of the panel inside it (usePanelHeader). Wrap
 * each panel's body in one, and keep what `onHeader` receives in state:
 * null while the panel shows its first page. `onHeader` may change between
 * renders without the panel publishing again.
 */
export function PanelHeaderHost(props: { onHeader(header: PanelHeader | null): void; children?: ReactNode }): ReactElement {
  const latest = useRef(props.onHeader);
  latest.current = props.onHeader;
  const [sink] = useState(() => headerSink(latest));
  return createElement(PanelHeaderContext.Provider, { value: sink }, props.children);
}

/** A subpage's back button for SheetHeader: named "Back to" and the panel's name, asking the armed question first. */
export function subpageBack(header: PanelHeader): HeaderBack {
  return { label: `Back to ${header.parent}`, onBack: header.onBack, armed: header.armed ?? null, onStay: () => header.onStay?.() };
}

/**
 * A subpage's opener is kept as lib/opener.ts describes a layer's: found
 * again by element, mark, or tag, name and place once its page mounted
 * anew.
 */
/** The first control a closing subpage's `backTo` names that the page under it holds (PanelHeader). */
function firstMarked(body: HTMLElement | null, ids: readonly string[] | null): HTMLElement | null {
  if (!body || !ids) return null;
  for (const id of ids) {
    const found = markedControl(body, id);
    if (found) return found;
  }
  return null;
}

/**
 * Moves focus as a panel's subpage comes and goes, for whatever draws the
 * header (the phone Sheet, the desktop side panel), so every panel with
 * subpages gets it without code of its own. Entering a subpage unmounts
 * the row that opened it, and leaving unmounts the subpage, and either
 * way focus fell to the page.
 *
 * - On entry, focus goes to the header's title, a heading that takes focus
 *   from script (SheetHeader `titleRef`), so a screen reader starts at the
 *   subpage's name.
 * - On Back, it goes to the control that opened the subpage, found again
 *   on the page that mounted anew (findOpener): by its `data-opener` id
 *   (Row's `opener`), else by its tag, name and place among its
 *   namesakes. When it is gone, or none was pressed, it goes to the first
 *   control the subpage's `backTo` names. With none of them, focus goes
 *   to the title, or where the header goes with the subpage (the desktop
 *   side panel's), to `fallback`: something that stays, such as the
 *   panel's chosen tab.
 * - From one subpage to another, it goes to the title, unless the subpage
 *   that closed names a control on the new one in its `backTo`: a form
 *   going back to the page it was opened from.
 *
 * Focus moves only when it was in the panel or lost to the page, so a
 * change made elsewhere never takes focus from where the person is.
 * `root` holds both the header and the body: the body's parent unless
 * given.
 */
export function useSubpageFocus(
  subpage: PanelHeader | null,
  refs: {
    title: RefObject<HTMLElement | null>;
    body: RefObject<HTMLElement | null>;
    root?: RefObject<HTMLElement | null>;
    fallback?: RefObject<HTMLElement | null>;
  },
): void {
  const lastFocus = useRef<Opener | null>(null);
  const opener = useRef<Opener | null>(null);
  const shown = useRef<string | null>(null);
  /** The shown subpage's `backTo`, kept as it closes. */
  const backTo = useRef<readonly string[] | null>(null);
  const { title, body, root, fallback } = refs;

  /*
   * The control in the body that was last focused or pressed, kept past its
   * unmounting: the opener of the next subpage. A press counts as well as
   * focus, since Safari, VoiceOver included, does not focus a button that
   * is clicked or tapped. Seen in the capture phase, before the click's
   * own handler opens the subpage.
   */
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const remember = (target: EventTarget | null) => {
      if (target instanceof HTMLElement && target !== el && el.contains(target)) lastFocus.current = openerOf(el, target);
    };
    const onFocusIn = (e: FocusEvent) => remember(e.target);
    const onClick = (e: MouseEvent) => remember(e.target instanceof Element ? e.target.closest("button, a[href]") : null);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("click", onClick, true);
    };
  }, [body]);

  const key = subpage ? subpageKey(subpage) : null;
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = key;
    if (was === key) return;
    // A control pressed on an earlier page never opens the next subpage.
    const pressed = lastFocus.current;
    lastFocus.current = null;
    /*
     * The opener follows every entry and exit, wherever focus is: only the
     * move itself waits on focus being here. Skipped along with the move,
     * a subpage opened and closed from outside the panel left the opener
     * of an earlier one behind, and a later Back went to that stale row.
     */
    /*
     * The first page and its subpages share one scrolling body, which kept
     * its offset: a stat block opened from far down the monster list showed
     * its last lines, and Back left the list where the subpage had been
     * scrolled, with the row that took focus out of sight. So a subpage
     * opens at its top, and Back puts the first page where it was when the
     * row was pressed, when that row is there again.
     */
    const scroller = body.current;
    const closing = backTo.current;
    let target: HTMLElement | null;
    let back: HTMLElement | null = null;
    if (key !== null) {
      if (was === null) opener.current = pressed;
      if (scroller) scroller.scrollTop = 0;
      // Brought into view below, as Back's row is.
      if (was !== null) back = firstMarked(scroller, closing);
      target = back ?? title.current;
    } else {
      const found = findOpener(scroller, opener.current);
      if (found && scroller && opener.current) scroller.scrollTop = opener.current.top;
      back = found ?? firstMarked(scroller, closing);
      // A header drawn only for a subpage is gone with it, and its title with it.
      target = back ?? (title.current?.isConnected ? title.current : null) ?? fallback?.current ?? null;
      opener.current = null;
    }
    const area = root?.current ?? body.current?.parentElement ?? null;
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (!lost && !(area?.contains(active) ?? false)) return;
    /*
     * A tab chosen by click or arrow key changes the page too, to a panel
     * that may show a subpage. The tab pattern keeps focus on the tab, and
     * moved to the subpage's title, the next arrow left the tab list and
     * moved the selected token. The side panel's More menu is part of the
     * tabs: a panel picked there keeps focus for More (pages/SideTabs.tsx).
     * The split's bar (pages/SplitBar.tsx) names the bottom panel as a tab
     * names the top one, and its own menu carries `data-tabs-menu`.
     */
    if (active instanceof Element && active.closest('[role="tablist"], [data-tabs-menu], [data-pane-bar]')) return;
    target?.focus({ preventScroll: true });
    /*
     * The row Back found can lie outside the view the offset put back: a
     * journal page another device added above it moved it down, or it was
     * focused from the keyboard without scrolling there. So it is brought
     * just into view. Not with lib/reveal.ts, which reads the offset chain:
     * the body need not be its rows' offset parent.
     */
    if (!back || !scroller) return;
    const row = back.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (row.top < view.top || row.bottom > view.bottom) back.scrollIntoView({ block: "nearest" });
  }, [key, title, body, root, fallback]);

  // After the move above, which reads the closing subpage's list before this keeps the new one's.
  const named = subpage?.backTo ?? null;
  useLayoutEffect(() => {
    backTo.current = named;
  }, [named]);
}

/**
 * Where a panel was scrolled when it last showed: its scroller's offsets,
 * whether it sat at its end, the page it showed then, and what it was
 * about (panelSubject). The page is a subpage's key (subpageKey), else the
 * view its first page names (usePanelView), else null.
 */
export type PanelScroll = { top: number; left: number; end: boolean; page: string | null; subject: string | null };

/**
 * Each panel's last scroll, by panel id, for this Room page: a panel that
 * shows again, by any path, opens where it was left, in either pane of the
 * side panel or a phone's sheet, all but one that opens at its end
 * (PanelDef.opensAtEnd). Numbers and keys only, never an element, so a
 * panel that left holds none of its DOM here.
 */
export const panelScrollSlot = scopeSlot(() => new Map<string, PanelScroll>());

/** The view each panel's first page shows, by panel id, for this Room page (usePanelView). */
const panelViewSlot = scopeSlot(() => new Map<string, string>());

/**
 * Names the view a panel's first page shows, for a first page with views
 * of its own, such as Sound's Now playing and Library
 * (docs/design/design-v1-sound-layout.md 4.1). The scroll keeper counts it
 * as the page, as it counts a subpage, so an offset kept on one view is
 * never put back on the other, and a remount, as in a turn across 900 px,
 * puts each view back where it was. It names no header: the panel still
 * shows its first page. A view's name holds no line break, so it never
 * reads as a subpage's key.
 *
 * The keeper restores only as the panel shown changes, so a panel that
 * switches views itself puts its scroller at the new view's top.
 */
export function usePanelView(view: string): void {
  const id = usePanelHere();
  const views = useScopedIfAny(panelViewSlot);
  // Before the sheet's or pane's own layout effect, a parent's, so the keeper's first try on a remount already reads the view.
  useLayoutEffect(() => {
    if (id === null || views === null) return;
    views.set(id, view);
    return () => {
      if (views.get(id) === view) views.delete(id);
    };
  }, [id, views, view]);
}

/**
 * What a panel is about, where that comes from outside it: the selected
 * token for a panel whose registry entry says `subject: "selection"` (the
 * Token panel, and Dice, whose options are the selected token's), else null. A panel that shows again about another subject
 * opens at its top, since its old place belonged to something else.
 */
export function panelSubject(id: string, selectedTokenId: string | null): string | null {
  return panelById(id)?.subject === "selection" ? selectedTokenId : null;
}

/** Whether a panel opens at its end each time it shows (PanelDef.opensAtEnd). */
function opensAtEnd(id: string): boolean {
  return panelById(id)?.opensAtEnd === true;
}

/** Under this many px from the foot, a scroller sits at its end. */
const END_SLOP = 2;

/** How long a panel that shows again keeps waiting for its content to hold its old offset, such as the monster list arriving after the panel draws. */
export const RESTORE_WAIT_MS = 1000;

/**
 * A scroller's place now, on `page`, about `subject`. At its end only once
 * scrolled: a panel that fits its scroller, or one scrolled back to its
 * top, opens at its top again even if it has grown since.
 */
export function scrollOf(el: { scrollTop: number; scrollLeft: number; scrollHeight: number; clientHeight: number }, page: string | null, subject: string | null = null): PanelScroll {
  const end = el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight <= END_SLOP;
  return { top: el.scrollTop, left: el.scrollLeft, end, page, subject };
}

/**
 * One try at putting a panel back where it was (`saved`), given the page
 * and subject it shows now and its scroller's size:
 *
 * - "done" with nothing to put back: nothing remembered, or a place about
 *   another subject (the Token panel left on another token), so the panel
 *   keeps its own first scroll, its top, or Chat's newest line.
 * - "wait" while a remembered subpage has yet to publish its header.
 * - "set" an offset, and `held` once the content is tall enough to hold
 *   it. Until then the caller tries again as content arrives. At its end,
 *   it is the new end, so whatever arrived meanwhile (a line in Chat) shows.
 */
export type RestoreStep = { kind: "done" } | { kind: "wait" } | { kind: "set"; top: number; left: number; held: boolean };

export function restoreStep(saved: PanelScroll | undefined, now: { page: string | null; subject?: string | null; scrollHeight: number; clientHeight: number }): RestoreStep {
  if (!saved || saved.subject !== (now.subject ?? null)) return { kind: "done" };
  if (saved.page !== now.page) return { kind: "wait" };
  const room = Math.max(0, now.scrollHeight - now.clientHeight);
  if (saved.end) return { kind: "set", top: room, left: saved.left, held: true };
  return { kind: "set", top: saved.top, left: saved.left, held: room >= saved.top - 1 };
}

/** What the keeper reads and sets of a panel's scroller, an element. No client rects means it has no box yet, as in a dialog not yet open or a hidden pane. */
export type ScrollBox = { scrollTop: number; scrollLeft: number; readonly scrollHeight: number; readonly clientHeight: number; getClientRects(): { readonly length: number } };

/**
 * The rule of usePanelScroll, apart from React and the DOM so a test can
 * run it through any order of events. A panel that shows again starts a
 * restore, which stays pending until its content holds the offset, the
 * viewer takes the scroller, or RESTORE_WAIT_MS passes after the scroller
 * is first drawn. While it is pending no scroll is recorded, so a scroll
 * the restore caused, clamped by content not there yet, never replaces
 * the place it is putting back. With no map (`kept` null, outside any
 * Room) it keeps and puts back nothing.
 */
export class PanelScrollKeeper {
  private shown: string | null = null;
  private pending: { id: string; since: number | null } | null = null;
  private readonly kept: Map<string, PanelScroll> | null;
  private readonly box: () => ScrollBox | null;
  private readonly now: () => number;

  constructor(kept: Map<string, PanelScroll> | null, box: () => ScrollBox | null, now: () => number) {
    this.kept = kept;
    this.box = box;
    this.now = now;
  }

  /** Whether a restore is still pending. */
  get waiting(): boolean {
    return this.pending !== null;
  }

  /** The panel the body shows now. Another one than before starts a restore. */
  show(id: string | null): void {
    if (this.shown === id) return;
    this.shown = id;
    this.pending = id === null || this.kept === null ? null : { id, since: null };
  }

  /**
   * One try, on the page and about the subject the panel shows now.
   * Whether to try again on the next frame: only while pending with the
   * scroller drawn. A scroller not drawn yet keeps the restore pending for
   * the commit that draws it, with no frames meanwhile, so a hidden pane
   * runs no loop. So does a place from the page before a reload
   * (lib/place.ts) until the room is there (`here`): the panel has nothing
   * to hold the offset before, and the wait would run out on a slow line.
   */
  attempt(page: string | null, subject: string | null = null, here = true): boolean {
    const ask = this.pending;
    const el = this.box();
    if (!ask || !el || !this.kept || el.getClientRects().length === 0) return false;
    if (!here && this.kept.has(ask.id)) return false;
    const now = this.now();
    ask.since ??= now;
    if (now - ask.since >= RESTORE_WAIT_MS) {
      this.pending = null;
      return false;
    }
    const place = opensAtEnd(ask.id) ? { top: 0, left: 0, end: true, page, subject } : this.kept.get(ask.id);
    const step = restoreStep(place, { page, subject, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
    if (step.kind === "wait") return true;
    if (step.kind === "set") {
      if (el.scrollTop !== step.top) el.scrollTop = step.top;
      if (el.scrollLeft !== step.left) el.scrollLeft = step.left;
      if (!step.held) return true;
    }
    this.pending = null;
    return false;
  }

  /** The scroller scrolled: kept as the panel's place, unless a restore is pending. */
  scrolled(page: string | null, subject: string | null = null): void {
    const el = this.box();
    if (this.shown === null || this.pending !== null || !el || !this.kept) return;
    this.kept.set(this.shown, scrollOf(el, page, subject));
  }

  /**
   * After each commit: a panel now about another subject than its kept
   * place, shown again so or changed in place (Token on another token),
   * keeps its place now about that subject. So it comes back about the one
   * it was left on, and never about one it showed earlier.
   */
  note(page: string | null, subject: string | null): void {
    if (this.shown === null || this.pending !== null || !this.kept) return;
    const saved = this.kept.get(this.shown);
    if (saved === undefined || saved.subject !== subject) this.scrolled(page, subject);
  }

  /** The viewer wheeled, touched, pressed or typed in the scroller: a pending restore stops there, so content that fills in late never pulls them back. */
  takeOver(): void {
    this.pending = null;
  }
}

/**
 * Keeps a panel's scroll as it leaves and puts it back as it shows again
 * (panelScrollSlot, PanelScrollKeeper), for whatever scrolls a panel: a
 * side panel's pane or a phone's sheet. Call it after useSubpageFocus on
 * the same body, since that hook sets the offset as a subpage comes and
 * goes, and this one has the last word.
 *
 * A panel shows again when the panel in the body changes. The first try
 * is in a layout effect, before paint, so nothing jumps, and after
 * whatever opens the scroller, since a body with no box takes no offset.
 * Content may come later than the first frame: a remembered subpage
 * publishes its header a commit later, and the monster list or a page's
 * pictures fill in after the panel draws. So a pending restore tries again
 * on each commit and each frame until it ends, which takes at most
 * RESTORE_WAIT_MS.
 */
export function usePanelScroll(id: string | null, subpage: PanelHeader | null, body: RefObject<HTMLElement | null>, subject: string | null = null): void {
  // A sheet outside any Room, as on the dev kit page, renders without keeping scroll.
  const kept = useScopedIfAny(panelScrollSlot);
  const views = useScopedIfAny(panelViewSlot);
  const here = useRoomHereIfAny();
  const now = useRef({ id, subpage: subpage ? subpageKey(subpage) : null, subject, here });
  now.current = { id, subpage: subpage ? subpageKey(subpage) : null, subject, here };
  // Read at each use, not at this render: a panel that switches views draws again alone, without the sheet or pane around it.
  const pageNow = () => now.current.subpage ?? (now.current.id === null ? null : (views?.get(now.current.id) ?? null));
  const [keeper] = useState(() => new PanelScrollKeeper(kept, () => body.current, () => performance.now()));
  const framing = useRef(false);
  const tryRestore = useRef(() => {});
  tryRestore.current = () => {
    if (!keeper.attempt(pageNow(), now.current.subject, now.current.here) || framing.current) return;
    framing.current = true;
    const frame = () => {
      if (keeper.attempt(pageNow(), now.current.subject, now.current.here)) requestAnimationFrame(frame);
      else framing.current = false;
    };
    requestAnimationFrame(frame);
  };
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const record = () => keeper.scrolled(pageNow(), now.current.subject);
    const takeOver = () => keeper.takeOver();
    el.addEventListener("scroll", record, { passive: true });
    for (const type of VIEWER_INPUT) el.addEventListener(type, takeOver, { passive: true });
    el.addEventListener(TAKE_OVER, takeOver);
    return () => {
      el.removeEventListener("scroll", record);
      for (const type of VIEWER_INPUT) el.removeEventListener(type, takeOver);
      el.removeEventListener(TAKE_OVER, takeOver);
    };
  }, [body, keeper]);
  useLayoutEffect(() => {
    keeper.show(id);
    tryRestore.current();
    keeper.note(pageNow(), subject);
  });
}

/** What the viewer does to take a scroller over. */
const VIEWER_INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** The event takeOverPanelScroll sends up to the scroller that holds it. */
const TAKE_OVER = "rvtt-panel-take-over";

/**
 * Counts as the viewer taking a panel's scroller over, from inside the
 * panel: a group a request scrolled to the top of the body
 * (docs/design/design-v1-panel-groups.md 4.3), so a remembered offset that
 * is still being put back never pulls it away. An event that bubbles to
 * the scroller, since the panel's code cannot reach the keeper, which
 * belongs to the sheet or the pane around it.
 */
export function takeOverPanelScroll(el: Element): void {
  el.dispatchEvent(new Event(TAKE_OVER, { bubbles: true }));
}
