import { ownEntry } from "#shared/records.ts";
import type { RoomState } from "#shared/model.ts";
import type { PanelScroll } from "../features/panels.ts";
import { DEFAULT_TOOL, INITIAL_LOCAL, type LocalUi } from "../state/panels.ts";
import type { You } from "../state/types.ts";
import { MAX_SCALE, MIN_SCALE, type Rect } from "./camera.ts";

/*
 * Where a person was in a room, kept for the tab's next page
 * (docs/design/design-v1-reload-keeps.md): the scene, the floor, the map's
 * place, the open panel, the selection and the tool in hand. Every update of
 * the server reloads the open pages, and a phone drops a page it needs the
 * memory of, so without it each of them cost the person their place.
 *
 * One record for a tab and a room, in sessionStorage. It holds ids and
 * numbers, never a name or anything typed. Whatever cannot be read counts as
 * nothing, each part by itself, and the room's first snapshot decides what
 * of the rest still stands (`standing`).
 */

/** The ground in the middle of the map's canvas, and the zoom, so it fits another window or a turned phone. */
export type Spot = { x: number; y: number; zoom: number };

/** The tool in hand. Only features/toolKeeps.ts reads `choices`. */
export type KeptTool = { id: string; choices: unknown };

/** A row's turn of a fight, which tells a turn that began while no page was there. */
export type RanTurn = { row: string; round: number };

/** A player's pick of a floor (features/floors/follow.ts FloorPick), with the turn that ran as the page went. */
export type KeptPick = { sceneId: string; followed: string | null; turn: RanTurn | null };

/**
 * The fit a map stands on, a scene's first view or Fit the map, for the next
 * page to work out again as it was: whether it keeps clear of a token's
 * `window` and of an open `sheet`, which are measured anew. `rect` is what
 * it frames where it was fitted on another floor of the scene (`floor` for
 * all of that floor), and `lent` where the map has moved off it to show the
 * token beside its window.
 */
export type KeptFit = { window: boolean; sheet: boolean; rect: (Rect & { floor?: true }) | null; lent: Spot | null };

/**
 * A map as its canvas has it. `own` is where a hand put it, "fit" for Fit
 * the map, and null for one nobody has moved. `screen` is where the app has
 * moved this screen alone since, and `alone` says that the app took the DM
 * to this floor for something the other screens are not told of.
 */
export type CanvasPlace = { floor: string; alone: boolean; own: Spot | "fit" | null; screen: Spot | null; fit?: KeptFit };

/** What belongs to the map, which comes back with its floor or not at all. */
export type KeptMap = CanvasPlace & { selected: string[]; bar: boolean; multi: boolean; tool: KeptTool | null };

/** `character` is left out while the viewer never picked a page of Characters, which is not the list (features/tokens/characterPage.ts). */
export type KeptPages = { journal: string | null; character?: string | null };

export type KeptScroll = { panel: string; at: PanelScroll };

export type Place = {
  v: 1;
  /** When the page was last there, by the device's clock. */
  at: number;
  /** How many pages in a row have read it, none of which wrote it in order. */
  reads: number;
  member: string;
  role: "dm" | "player";
  panels: { tab: string; panel: string | null; sheetHidden: boolean } | null;
  pages: KeptPages | null;
  /** Of the panels on screen, at most two. */
  scroll: KeptScroll[];
  /** The scene a DM's page showed, by its main floor. */
  scene: string | null;
  pick: KeptPick | null;
  map: KeptMap | null;
};

/** What a page opens with. `reads` goes back into what it writes until it has written in order. */
export type Opening = { place: Place | null; reads: number };

/** Past this a person has gone on to something else, and a DM's tab would open on a scene of the afternoon in front of the evening's players. */
export const KEPT_FOR_MS = 60 * 60_000;
/** A record this many pages in a row have read and then died on may be what they died of. */
export const MAX_READS = 2;
/** Panels on screen at once. */
const MAX_SCROLLS = 2;

const placeKey = (roomId: string) => `rvtt.place.${roomId}`;

// ---------------------------------------------------------------- reading what is stored

type Fields = Record<string, unknown>;
const fieldsOf = (x: unknown): Fields | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Fields) : null);
/** No id or page key of the app is near this long. */
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
const isIdOrNull = (x: unknown): x is string | null => x === null || isId(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;
const isLength = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
/** Far past any scene, whose bounds the canvas holds it to. */
const isCell = (x: unknown): x is number => typeof x === "number" && Math.abs(x) <= 10_000;

function spotOf(raw: unknown): Spot | null {
  const p = fieldsOf(raw);
  if (!p || !isCell(p.x) || !isCell(p.y) || typeof p.zoom !== "number" || !(p.zoom >= MIN_SCALE && p.zoom <= MAX_SCALE)) return null;
  return { x: p.x, y: p.y, zoom: p.zoom };
}

function panelsOf(raw: unknown): Place["panels"] {
  const p = fieldsOf(raw);
  if (!p || !isId(p.tab) || !isIdOrNull(p.panel) || typeof p.sheetHidden !== "boolean") return null;
  return { tab: p.tab, panel: p.panel, sheetHidden: p.sheetHidden };
}

function pagesOf(raw: unknown): KeptPages | null {
  const p = fieldsOf(raw);
  if (!p) return null;
  return { journal: isId(p.journal) ? p.journal : null, ...(isIdOrNull(p.character) ? { character: p.character } : {}) };
}

function scrollsOf(raw: unknown): KeptScroll[] {
  if (!Array.isArray(raw)) return [];
  const read = raw.flatMap((one: unknown): KeptScroll[] => {
    const s = fieldsOf(one);
    const at = fieldsOf(s?.at);
    if (!s || !at || !isId(s.panel) || !isLength(at.top) || !isLength(at.left) || typeof at.end !== "boolean" || !isIdOrNull(at.page) || !isIdOrNull(at.subject)) return [];
    return [{ panel: s.panel, at: { top: at.top, left: at.left, end: at.end, page: at.page, subject: at.subject } }];
  });
  return read.slice(0, MAX_SCROLLS);
}

function pickOf(raw: unknown): KeptPick | null {
  const p = fieldsOf(raw);
  if (!p || !isId(p.sceneId) || !isIdOrNull(p.followed)) return null;
  const t = fieldsOf(p.turn);
  // A turn that cannot be read counts as none, so one of their own that runs now counts as begun, and the page follows their creature.
  return { sceneId: p.sceneId, followed: p.followed, turn: t && isId(t.row) && isCount(t.round) ? { row: t.row, round: t.round } : null };
}

function fitOf(raw: unknown): KeptFit | null {
  const f = fieldsOf(raw);
  if (!f) return null;
  const r = fieldsOf(f.rect);
  const rect = r && isCell(r.x) && isCell(r.y) && isCell(r.width) && isCell(r.height) && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height, ...(r.floor === true ? { floor: true as const } : {}) } : null;
  return { window: f.window === true, sheet: f.sheet === true, rect, lent: spotOf(f.lent) };
}

function mapOf(raw: unknown): KeptMap | null {
  const m = fieldsOf(raw);
  if (!m || !isId(m.floor)) return null;
  const tool = fieldsOf(m.tool);
  const fit = fitOf(m.fit);
  return {
    floor: m.floor,
    // Where it cannot be read, nothing is told to the other screens.
    alone: m.alone !== false,
    own: m.own === "fit" ? "fit" : spotOf(m.own),
    screen: spotOf(m.screen),
    ...(fit ? { fit } : {}),
    selected: Array.isArray(m.selected) ? [...new Set(m.selected.filter(isId))] : [],
    bar: m.bar === true,
    multi: m.multi === true,
    tool: tool && isId(tool.id) ? { id: tool.id, choices: tool.choices } : null,
  };
}

/** The record in what the tab has stored, or null for one that does not count: of another member or role, of more than an hour ago, or read too often. */
export function parsePlace(raw: string | null, you: You, now: number): Place | null {
  let p: Fields | null;
  try {
    p = raw === null ? null : fieldsOf(JSON.parse(raw));
  } catch {
    return null;
  }
  if (!p || p.v !== 1 || p.member !== you.memberId || p.role !== you.role) return null;
  if (typeof p.at !== "number" || !(p.at <= now && now - p.at <= KEPT_FOR_MS) || !isCount(p.reads) || p.reads >= MAX_READS) return null;
  const dm = you.role === "dm";
  return {
    v: 1,
    at: p.at,
    reads: p.reads,
    member: you.memberId,
    role: you.role,
    panels: panelsOf(p.panels),
    pages: pagesOf(p.pages),
    scroll: scrollsOf(p.scroll),
    scene: dm && isId(p.scene) ? p.scene : null,
    pick: dm ? null : pickOf(p.pick),
    map: mapOf(p.map),
  };
}

// ---------------------------------------------------------------- the tab's storage

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Reads the record as a page opens, and counts the reading. It stays there, so two reloads in a row come back to one place. */
export function readPlace(roomId: string, you: You, now: number = Date.now(), storage?: Store): Opening {
  try {
    const from = storage ?? sessionStorage;
    const place = parsePlace(from.getItem(placeKey(roomId)), you, now);
    if (!place) {
      from.removeItem(placeKey(roomId));
      return { place: null, reads: 0 };
    }
    const reads = place.reads + 1;
    from.setItem(placeKey(roomId), JSON.stringify({ ...place, reads }));
    return { place, reads };
  } catch {
    // Storage is blocked: the page opens as one that kept nothing.
    return { place: null, reads: 0 };
  }
}

export function writePlace(roomId: string, place: Place, storage?: Store): void {
  try {
    (storage ?? sessionStorage).setItem(placeKey(roomId), JSON.stringify(place));
  } catch {
    // Storage is blocked or full: the next page opens as one that kept nothing.
  }
}

export function dropPlace(roomId: string, storage?: Store): void {
  try {
    (storage ?? sessionStorage).removeItem(placeKey(roomId));
  } catch {
    // Storage is blocked, so nothing was kept.
  }
}

// ---------------------------------------------------------------- what of it a page opens with

/** The panels, the selection and the tool from the first frame on, before the room is there. `offered` gives a panel's id as this build and role have it, or null. */
export function openingLocal(place: Place, offered: (panel: string) => string | null): LocalUi {
  const { panels, map } = place;
  const panel = panels?.panel ? offered(panels.panel) : null;
  const selectedIds = map?.selected ?? [];
  return {
    ...INITIAL_LOCAL,
    tab: (panels && offered(panels.tab)) ?? INITIAL_LOCAL.tab,
    panel,
    sheetHidden: panel !== null && panels?.sheetHidden === true,
    selectedIds,
    selectedId: selectedIds.at(-1) ?? null,
    multi: map?.multi === true,
    // With no `opening`, so the bar moves no map as it comes back.
    actionBar: map?.bar === true && selectedIds.length > 0,
    tool: map?.tool?.id ?? DEFAULT_TOOL,
  };
}

/** The same once the room is there: the map's part as `map` has it, or gone. A tool opened meanwhile stays, as one whose code had failed to load (lib/reopen.ts). */
export function standingLocal(local: LocalUi, was: KeptMap | null, map: KeptMap | null): LocalUi {
  if (!was) return local;
  const selectedIds = map?.selected ?? [];
  const tool = map === null && was.tool !== null && local.tool === was.tool.id ? DEFAULT_TOOL : local.tool;
  return { ...local, selectedIds, selectedId: selectedIds.at(-1) ?? null, multi: map?.multi === true, actionBar: map?.bar === true, tool };
}

/** The room as its first snapshot has it: `sceneId` is the floor shown, and `projectedSceneId` the scene. */
export type RoomNow = { you: You | null; view: Pick<RoomState, "scenes" | "tokens" | "journal" | "characters"> | null; sceneId: string | null; projectedSceneId: string | null };

/** What of a record stands in the room. */
export type Standing = { pages: KeptPages; scroll: KeptScroll[]; scene: string | null; map: KeptMap | null };

const NOTHING: Standing = Object.freeze({ pages: Object.freeze({ journal: null }), scroll: [], scene: null, map: null });

/**
 * What of the record the room still holds. A player's copy of the room holds
 * only what they may see, so nothing hidden from them since comes back. The
 * rest is dropped for good: a page that waited for a creature would select
 * it in the middle of something else.
 */
export function standing(place: Place, now: RoomNow): Standing {
  const { you, view, sceneId } = now;
  if (!you || !view || you.memberId !== place.member || you.role !== place.role) return NOTHING;
  const { journal = null, character } = place.pages ?? {};
  const pages: KeptPages = {
    journal: journal !== null && ownEntry(view.journal, journal) ? journal : null,
    ...(character === undefined ? {} : { character: character !== null && ownEntry(view.characters, character) ? character : null }),
  };
  const map = place.map !== null && place.map.floor === sceneId && ownEntry(view.scenes, sceneId) ? mapOnFloor(place.map, view.tokens) : null;
  return {
    pages,
    scroll: place.scroll.filter(({ at }) => pageKept(at.page, pages) && (at.subject === null || at.subject === map?.selected.at(-1))),
    scene: place.role === "dm" && place.scene !== null && place.scene === now.projectedSceneId ? place.scene : null,
    map,
  };
}

/** The map's part with those of its creatures that stand on its floor. */
export function mapOnFloor(map: KeptMap, tokens: RoomState["tokens"]): KeptMap {
  const selected = map.selected.filter((id) => ownEntry(tokens, id)?.sceneId === map.floor);
  return { ...map, selected, bar: map.bar && selected.length > 0 };
}

/**
 * Whether a panel's scroll is kept on this page of it (features/panels.ts
 * subpageKey): on a first page, on a view of one, and on the open pages of
 * the Journal and Characters. The other pages do not come back, and some
 * have a name in their key.
 */
export function pageKept(page: string | null, pages: KeptPages): boolean {
  if (page === null || !page.includes("\n")) return true;
  return (pages.journal !== null && page === `Journal\npage:${pages.journal}`) || (!!pages.character && page === `Characters\ncharacter:${pages.character}`);
}
