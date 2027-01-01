import { useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { panelDraftsSlot } from "../../lib/drafts.ts";
import {
  DM_PANEL_SECTIONS,
  dmPanelFoldsSlot,
  FEATURES_SECTIONS,
  featuresFoldsSlot,
  MEMBERS_SECTIONS,
  membersFoldsSlot,
  ROOM_SETTINGS_SECTIONS,
  roomSettingsFoldsSlot,
  SCENES_SECTIONS,
  scenesFoldsSlot,
  SOUND_SECTIONS,
  soundFoldsSlot,
  THIS_DEVICE_SECTIONS,
  thisDeviceFoldsSlot,
  type DmPanelSection,
  type FeaturesSection,
  type MembersSection,
  type RoomSettingsSection,
  type ScenesSection,
  type SoundSection,
  type ThisDeviceSection,
} from "../../lib/folds.ts";
import { coveredTop, nearInScrollBox, scrollBox, startInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { scopeSlot, useScoped, type RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { PanelHow } from "../../state/types.ts";
import { DICE_ROUTE_SECTIONS, diceFoldsSlot, diceRouteKeys, type DiceRouteSection } from "../dice/diceFolds.ts";
import { INITIATIVE_SECTIONS, initiativeFoldsSlot, type InitiativeSection } from "../encounter/folds.ts";
import { journalSlot } from "../journal/store.ts";
import { canonicalPanelId, SOUND_PANEL, takeOverPanelScroll } from "../panels.ts";
import { openSoundNow, soundViewSlot, type SoundView } from "../sound/music/open.ts";
import { characterPageSlot, openCharacterPage } from "../tokens/characterPage.ts";
import { FOLD_KEYS, PAGE_FOLD_KEYS, panelFoldsSlot, type FoldKey } from "../tokens/panelFolds.ts";
import { SEARCH_OFF_ATTR, searchSelector, type SearchRoute } from "./entry.ts";

/*
 * The route (docs/design/design-v1-qol.md 5, The route, D-261106-150): the one way to open
 * a panel at a page, a section and a control, for the search and for any
 * QOL action that opens a panel at a section. Modeled on the Ambiance
 * panel's request, which the sound layout removed: blur a field typed in
 * the panel, open the folds on the way for now, turn the page, publish a
 * request that the panels with pages read, then open the panel. Room lands
 * focus on the control once the panel draws it (pages/Room.tsx focusNext's
 * kind `anchor`), after the panel's own focus placement, with no waits.
 */

/** A route as published, `seq` telling one request from the next, so the same route asked twice acts twice. */
export type RouteRequest = SearchRoute & { readonly seq: number };

/**
 * What Room lends the route while it is mounted, as it lends
 * panelFocusSlot's focus (pages/mapFocus.ts): which panels the viewer may
 * open now, and the ask for focus on the route's landing.
 */
export type RouteRoom = {
  /** The panels Room offers this viewer now (features/panels.ts panelsFor), so a player's route never opens a DM's panel. */
  offers(panelId: string): boolean;
  /** Blurs a field typed in that panel, which a change of page could unmount unsaved, and asks for focus on the landing. */
  ask(request: RouteRequest): void;
};

export type RouteSlot = {
  readonly store: StoreApi<{ readonly request: RouteRequest | null }>;
  /** The last request each panel took, so a panel that mounts after a request takes it once, and a remount never again. */
  readonly taken: Map<string, number>;
  seq: number;
  room: RouteRoom | null;
};

/** Per Room page (state/scope.ts), so a route in "view as a player" never reaches the DM's own panels. */
export const routeSlot = scopeSlot<RouteSlot>(() => ({ store: createStore(() => ({ request: null })), taken: new Map(), seq: 0, room: null }));

/**
 * Opens `route.panel` at its page, its section and its control. True when
 * it did. A panel the viewer may not open, or a Room not mounted, does
 * nothing at all: no fold opens and no page turns.
 *
 * Only the newest request counts: a second one before the first has landed
 * takes its place. `how` places the panel, as `ui.openPanel` takes it, for
 * a press inside another panel.
 */
export function openAt(scope: RoomScope, ui: Pick<RoomUi, "openPanel">, route: SearchRoute, how?: PanelHow): boolean {
  const slot = scope.get(routeSlot);
  const panel = canonicalPanelId(route.panel);
  const room = slot.room;
  if (!room?.offers(panel)) return false;
  const to = { ...route, panel };
  // A form half filled in asks first, where the route takes its panel or its page away.
  scope.get(panelDraftsSlot).openFirst(panel, how, (shown) => turnsPage(to, shown), () => openNow(scope, ui, slot, room, to, how));
  return true;
}

function openNow(scope: RoomScope, ui: Pick<RoomUi, "openPanel">, slot: RouteSlot, room: RouteRoom, route: SearchRoute, how: PanelHow | undefined): void {
  const { panel } = route;
  slot.seq += 1;
  const request: RouteRequest = { ...route, seq: slot.seq };
  room.ask(request);
  if (request.section !== undefined) revealOnRoute(scope, request.panel, request.page, request.section);
  turnPage(scope, request);
  slot.store.setState({ request });
  const view = panel === SOUND_PANEL ? soundView(request.page) : null;
  if (view) {
    // Open Sound's own way in (music/open.ts), which leaves a Sound subpage through its Back and shows the view's top.
    openSoundNow(scope, ui);
    if (view === "library") scope.get(soundViewSlot).setState({ view });
    if (how) ui.openPanel(panel, how);
  } else ui.openPanel(panel, how);
}

/** The route to Sound's Now playing at its top, as the Now playing chip's Open Sound opens it. */
export const NOW_PLAYING: SearchRoute = Object.freeze({ panel: SOUND_PANEL, page: "now" });

/* Pages. */

/** A record's page, "<kind>:<id>", as the search's index writes it (index.ts recordPage). */
export function recordPage(kind: string, id: string): string {
  return `${kind}:${id}`;
}

/** The id in a record's page of this kind, or null for any other page or none. */
export function recordId(kind: string, page: string | undefined): string | null {
  const head = `${kind}:`;
  return page !== undefined && page.startsWith(head) && page.length > head.length ? page.slice(head.length) : null;
}

/** Menu's subpages (panels/MenuPanel.tsx), each its own subpage's header id. Room settings is a DM's alone. Features is This device's own subpage (docs/design/design-v1-features.md 5). */
export const MENU_PAGES = ["members", "settings", "about", "device", "features"] as const;
export type MenuPage = (typeof MENU_PAGES)[number];

/**
 * A paged panel's page after a request (panels/MenuPanel.tsx): the page it
 * names, if the panel has it for this viewer, or the panel's first page
 * for a control there, else the page it shows.
 */
export function pageAfter<P extends string>(request: Pick<SearchRoute, "page" | "anchor">, pages: readonly P[], current: P | null): P | null {
  if (request.page !== undefined) return pages.find((p) => p === request.page) ?? current;
  return request.anchor !== undefined ? null : current;
}

/** The record's page a route turns its panel to, by id: null for the panel's list, and undefined where the route leaves the page as it is. */
function pageOf(route: Pick<SearchRoute, "page" | "anchor">, kind: string): string | null | undefined {
  const id = recordId(kind, route.page);
  return id !== null || (route.page === undefined && route.anchor !== undefined) ? id : undefined;
}

/**
 * The pages the route turns from outside, through the slots the panels
 * already read (characterPage.ts, journal/store.ts): a character's page or
 * a journal page by id, or the list for a control on it. Opening a
 * character's page from outside makes a form in the panel leave, asking
 * first when it holds typed changes.
 */
function turnPage(scope: RoomScope, request: RouteRequest): void {
  if (request.panel === "characters") {
    const store = scope.get(characterPageSlot);
    const id = pageOf(request, "character");
    if (id) openCharacterPage(store, id);
    else if (id === null) store.setState((s) => ({ characterId: null, opened: s.opened + 1 }));
  } else if (request.panel === "journal") {
    const id = pageOf(request, "page");
    if (id !== undefined) scope.get(journalSlot).setState({ pageId: id });
  }
}

/** Sound's view a route names (docs/design/design-v1-sound-layout.md 4.1): Now playing, or Library, where a playlist and a track live. */
function soundView(page: string | undefined): SoundView | null {
  if (page === "now") return "now";
  if (page === "library" || recordId("playlist", page) !== null || recordId("track", page) !== null) return "library";
  return null;
}

/* Folds. */

/** The folds kept twice, by whose creature it is or by what it is (panelFolds.ts relationKey and blockKey): a route names the first and opens both. */
const TWINS: Partial<Record<FoldKey, FoldKey>> = { statBlock: "monster.statBlock", notes: "other.notes" };

/** The token panel's own folds, by the names a route gives them. */
const TOKEN_FOLDS: readonly FoldKey[] = FOLD_KEYS.filter((k) => !Object.values(TWINS).includes(k) && !(PAGE_FOLD_KEYS as readonly string[]).includes(k));

/** A character's page's folds: its own, and the stat block's, which it shares with the token panel. */
const PAGE_FOLDS: readonly FoldKey[] = [...PAGE_FOLD_KEYS, "statBlock"];

const NO_FOLDS: readonly string[] = [];

/** The folds of Menu's subpages. */
const MENU_FOLDS: Partial<Record<MenuPage, readonly string[]>> = { device: THIS_DEVICE_SECTIONS, features: FEATURES_SECTIONS, settings: ROOM_SETTINGS_SECTIONS, members: MEMBERS_SECTIONS };

/**
 * The folds a route may open on its way to a panel's page: lib/folds.ts's
 * surfaces (the DM panel, Scenes, Sound, and Menu's subpages), the
 * token panel's and a character's page's (panelFolds.ts), and the Dice
 * panel's (diceFolds.ts DICE_ROUTE_SECTIONS). A route's
 * `section` names one of these, which the search's catalog test holds it
 * to (design-v1-qol.md 5, What keeps it current).
 */
export function routeFolds(panel: string, page?: string): readonly string[] {
  switch (panel) {
    case "dm":
      return DM_PANEL_SECTIONS;
    case "scenes":
      return SCENES_SECTIONS;
    case SOUND_PANEL:
      return SOUND_SECTIONS;
    case "menu":
      return MENU_FOLDS[page as MenuPage] ?? NO_FOLDS;
    case "token":
      return TOKEN_FOLDS;
    case "characters":
      return recordId("character", page) !== null ? PAGE_FOLDS : NO_FOLDS;
    case "dice":
      return DICE_ROUTE_SECTIONS;
    case "tracker":
      return INITIATIVE_SECTIONS;
    default:
      return NO_FOLDS;
  }
}

/**
 * Opens a section on the way, for now and never written (lib/folds.ts
 * reveal): a DM who folded it on purpose finds it folded again once its
 * panel closes. A section the panel does not fold is left alone.
 */
function revealOnRoute(scope: RoomScope, panel: string, page: string | undefined, section: string): void {
  if (!routeFolds(panel, page).includes(section)) return;
  switch (panel) {
    case "dm":
      scope.get(dmPanelFoldsSlot).reveal(section as DmPanelSection);
      return;
    case "scenes":
      scope.get(scenesFoldsSlot).reveal(section as ScenesSection);
      return;
    case SOUND_PANEL:
      scope.get(soundFoldsSlot).reveal(section as SoundSection);
      return;
    case "tracker":
      scope.get(initiativeFoldsSlot).reveal(section as InitiativeSection);
      return;
    case "menu":
      if (page === "features") scope.get(featuresFoldsSlot).reveal(section as FeaturesSection);
      else if (page === "members") scope.get(membersFoldsSlot).reveal(section as MembersSection);
      else if (page === "settings") scope.get(roomSettingsFoldsSlot).reveal(section as RoomSettingsSection);
      else scope.get(thisDeviceFoldsSlot).reveal(section as ThisDeviceSection);
      return;
    case "dice": {
      const folds = scope.get(diceFoldsSlot);
      for (const key of diceRouteKeys(section as DiceRouteSection)) folds.reveal(key);
      return;
    }
    default: {
      const folds = scope.get(panelFoldsSlot);
      folds.reveal(section as FoldKey);
      const twin = panel === "token" ? TWINS[section as FoldKey] : undefined;
      if (twin) folds.reveal(twin);
      // The part of a character with no companions folds on its own, and either may be the one drawn.
      if (section === "page.companions") folds.reveal("page.companionsNone");
    }
  }
}

/* The panels' side. */

/** The newest request for `panel` that it has not taken yet, marked taken. Null when there is none. */
export function takeRequest(slot: RouteSlot, panel: string): RouteRequest | null {
  const request = slot.store.getState().request;
  if (!request || request.panel !== panel || slot.taken.get(panel) === request.seq) return null;
  slot.taken.set(panel, request.seq);
  return request;
}

/**
 * A paged panel's read of the route (design-v1-qol.md 5, The route): `take` hears each new
 * request for `panel` once, as the panel draws, a request made before it
 * mounted included, so a panel that loads its code on the route's open
 * still turns to the page.
 */
export function useRouteRequest(panel: string, take: (request: RouteRequest) => void): void {
  const slot = useScoped(routeSlot);
  const request = useStore(slot.store, (s) => (s.request?.panel === panel ? s.request : null));
  const latest = useRef(take);
  latest.current = take;
  useLayoutEffect(() => {
    if (!request) return;
    const taken = takeRequest(slot, panel);
    if (taken) latest.current(taken);
  }, [slot, panel, request]);
}

/** The attribute that marks a record's place in a panel with no page for it, its value that page: a scene's row in Scenes, and a showing handout's Hide in the DM panel. */
export const SEARCH_PAGE_ATTR = "data-search-page";

/* Room's side: where focus lands. */

/** What Room reads of a panel as it lands a route: the pane or sheet the panel draws in while on screen, and the id of the subpage it shows. */
export type RouteView = {
  container: Pick<ParentNode, "querySelector"> | null;
  /** The panel's subpage header id (features/panels.ts PanelHeader), null on its first page. */
  subpage: string | null;
};

export type Landing = { t: "wait" } | { t: "panel" } | { t: "land"; el: HTMLElement };

const WAIT: Landing = { t: "wait" };
const PANEL: Landing = { t: "panel" };

/** New scene's page in the Scenes panel, as a route names it and as its header's id. */
export const NEW_SCENE_PAGE = "new";

/** Panels whose subpages the route turns, each subpage's header id the page as the route names it. */
const SUBPAGED = new Set(["menu", "characters", "journal"]);

/**
 * A monster's card's subpage id for a route's page (tokens/MonstersPanel.tsx
 * MonsterDetail, its list's keys): an SRD monster's "srd:<id>" is its own,
 * and the room's "monster:<id>" is "room:<id>" there. Null for any other page.
 */
export function monsterPageKey(page: string | undefined): string | null {
  const srd = recordId("srd", page);
  if (srd !== null) return `srd:${srd}`;
  const own = recordId("monster", page);
  return own !== null ? `room:${own}` : null;
}

/** How Room tells that the panel shows the route's page: a subpage's header id, the panel's own turned by the panel (a monster's card), or a mark on the panel's first page. */
type PageShown = { t: "subpage"; id: string } | { t: "mark"; selector: string; row: boolean };

function pageShown(panel: string, page: string): PageShown | null {
  if (panel === "monsters") {
    const key = monsterPageKey(page);
    return key === null ? null : { t: "subpage", id: key };
  }
  if (SUBPAGED.has(panel) || (panel === "scenes" && page === NEW_SCENE_PAGE)) return { t: "subpage", id: page };
  if ((panel === "scenes" && recordId("scene", page) !== null) || (panel === "dm" && recordId("hide", page) !== null)) return { t: "mark", selector: `[${SEARCH_PAGE_ATTR}="${page}"]`, row: true };
  const view = panel === SOUND_PANEL ? soundView(page) : null;
  // Sound's first page marks the view it shows (SoundPanel.tsx DmSoundFirstPage).
  if (view) return { t: "mark", selector: `[data-sound-view="${view}"]`, row: false };
  return null;
}

/**
 * Whether a route takes away the page its panel shows, `subpage` by its
 * header's id, as `landing` tells the two apart. Scenes never does: its list,
 * with a folder's new name in it, stays under New scene's page.
 */
function turnsPage(route: Pick<SearchRoute, "panel" | "page" | "anchor">, subpage: string | null): boolean {
  if (route.panel === "scenes") return false;
  if (route.page === undefined) return route.anchor !== undefined && SUBPAGED.has(route.panel) && subpage !== null;
  const shown = pageShown(route.panel, route.page);
  return shown !== null && subpage !== (shown.t === "subpage" ? shown.id : null);
}

/**
 * Where a route lands now, or "wait" for a later commit. The page comes
 * first: a subpage's header must name it, since the sheet or pane moves
 * focus to a new subpage's title as it publishes (useSubpageFocus), which
 * would take focus back from a control focused before. Then the anchor
 * by its `data-search` id, or a record's row, or the panel itself. A
 * page the route does not turn (a DM's handout, whose viewer the panel
 * opens) is the panel's to show, and the landing does not wait for it.
 */
export function landing(request: Pick<SearchRoute, "panel" | "page" | "anchor">, view: RouteView): Landing {
  const { container } = view;
  if (!container) return WAIT;
  const shown = request.page === undefined ? null : pageShown(request.panel, request.page);
  let row: HTMLElement | null = null;
  if (shown?.t === "subpage") {
    if (view.subpage !== shown.id) return WAIT;
  } else if (shown) {
    if (view.subpage !== null) return WAIT;
    const mark = container.querySelector<HTMLElement>(shown.selector);
    if (!mark) return WAIT;
    if (shown.row) row = mark;
  } else if (request.page === undefined && request.anchor !== undefined && (SUBPAGED.has(request.panel) || request.panel === "scenes") && view.subpage !== null) return WAIT;
  if (request.anchor !== undefined) {
    const el = container.querySelector<HTMLElement>(searchSelector(request.anchor));
    return el ? { t: "land", el } : WAIT;
  }
  return row ? { t: "land", el: row } : PANEL;
}

/** How long a landed control wears its ring (design-v1-qol.md 5, Acting), so a tap that draws no focus ring still shows where it went. */
export const RING_MS = 1_500;

/** Room above a landed control, so its label or its section's header shows over it. */
const LAND_MARGIN = theme.space(3);

/** What takes focus by itself: a control, or a heading that takes it from script. */
const OWN_FOCUS = "button, a[href], input, select, textarea, [tabindex]";

/** What inside a group takes its focus: the first control, never a heading kept out of the tab order. */
const INNER_FOCUS = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** An HP entry's field (features/tokens/HpSection.tsx), where the digits typed after a landing belong. The frame of the ways stands before it with one of them chosen. */
const HP_FIELD = "input[data-rest-field]";

/** The element an anchor's focus goes to: the anchor itself, an HP entry's field, a group's chosen option, or its first control. */
export function focusTarget(el: HTMLElement): HTMLElement {
  if (el.matches(OWN_FOCUS)) return el;
  return el.querySelector<HTMLElement>(HP_FIELD) ?? el.querySelector<HTMLElement>("input:checked") ?? el.querySelector<HTMLElement>(INNER_FOCUS) ?? el;
}

/** Whether a press would act: an action whose control is off is focused, not pressed, and its own help says why (design-v1-qol.md 5, Acting). */
export function pressable(el: HTMLElement): boolean {
  return !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true";
}

/**
 * The landing (design-v1-qol.md 5, The route): the control comes near the top of its
 * panel, counting as the viewer taking the scroller so a remembered offset
 * still being put back never pulls it away, takes focus, wears the ring,
 * and is pressed when the route asks and it is on. Its own confirm, busy
 * state and Undo are then the control's.
 *
 * A disabled control refuses focus (se-10), so focus goes to the field it
 * names as why it is off, which comes near the top in its place, and the
 * control still wears the ring. Returns what took focus, or null where
 * nothing could, and Room then focuses the panel, as for a route with no
 * control (D-261106-311).
 */
export function landOn(el: HTMLElement, press: boolean, container?: RouteView["container"]): HTMLElement | null {
  const control = focusTarget(el);
  const off = control.matches(":disabled");
  const reason = off ? offReason(control, container ?? null) : null;
  takeOverPanelScroll(el);
  bringNearTop(reason?.anchor ?? el);
  const target = off ? (reason?.target ?? null) : control;
  target?.focus({ preventScroll: true });
  ring(el);
  if (press && pressable(control)) control.click();
  return target;
}

/**
 * Brings what a route landed on near the top of its panel, clear of the
 * roll header and a quick band stuck above it (reveal.ts coveredTop). In
 * the stuck band itself it stands at the top already, wherever the panel
 * is scrolled, so the panel moves only as far as shows it whole.
 */
function bringNearTop(el: HTMLElement): void {
  if (el.closest('[data-quick-band="sticks"]')) return nearInScrollBox(el);
  const scroller = scrollBox(el);
  startInScrollBox(el, LAND_MARGIN + (scroller ? coveredTop(el, scroller) : 0));
}

/** The field a disabled control names (SEARCH_OFF_ATTR), drawn and on, and what in it takes focus. */
function offReason(control: HTMLElement, container: RouteView["container"]): { anchor: HTMLElement; target: HTMLElement } | null {
  const id = control.getAttribute(SEARCH_OFF_ATTR);
  const anchor = id ? container?.querySelector<HTMLElement>(searchSelector(id)) : null;
  if (!anchor) return null;
  const target = focusTarget(anchor);
  return target.matches(":disabled") ? null : { anchor, target };
}

/**
 * The ring, as an animation that ends by itself, so nothing restores a
 * style React may have changed meanwhile. The color is the focus ring's,
 * read now: a keyframe's own var() is not read alike in every browser.
 */
function ring(el: HTMLElement): void {
  if (typeof el.animate !== "function" || typeof getComputedStyle !== "function") return;
  const style = getComputedStyle(el);
  const color = ["--rvtt-focus", "--rvtt-accent", "--rvtt-base-accent"].map((name) => style.getPropertyValue(name).trim()).find((v) => v !== "") ?? theme.color.crest;
  const frame = { outline: `2px solid ${color}`, outlineOffset: "2px" };
  el.animate([frame, frame], { duration: RING_MS });
}
