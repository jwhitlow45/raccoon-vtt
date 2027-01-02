import type { RoomState } from "#shared/model.ts";
import { fitSlot } from "../canvas/fitSlot.ts";
import { journalSlot } from "../features/journal/store.ts";
import { panelScrollSlot } from "../features/panels.ts";
import { aloneLine } from "../features/scenes/arrival.ts";
import { keepTool, putToolBack, settleTool } from "../features/toolKeeps.ts";
import { characterPageSlot } from "../features/tokens/characterPage.ts";
import { dropPlace, pageKept, standing, writePlace, type CanvasPlace, type KeptPick, type KeptScroll, type Opening, type Place } from "../lib/place.ts";
import { renamed } from "../state/ids.ts";
import { twoShow } from "../state/panels.ts";
import type { RoomScope } from "../state/scope.ts";
import type { RoomUi } from "../state/store.ts";
import type { RoomView } from "../state/types.ts";
import type { RoomViewStore } from "../state/view.ts";

/*
 * Writes where the person is in the room for the tab's next page
 * (lib/place.ts), and puts what a reload brought back into a page's scope.
 * The store starts on the rest by itself (state/store.ts `place`).
 */

/** How often a page that shows writes its place, for one whose process dies and tells it nothing. */
export const WRITE_EVERY_MS = 5_000;

/** The page as the keeper hears it. */
export type PageEnv = {
  now(): number;
  visible(): boolean;
  /** Each returns what stops it. */
  onGoing(run: () => void): () => void;
  onVisibility(run: () => void): () => void;
  every(ms: number, run: () => void): () => void;
  /** Runs once the change under way is over. */
  soon(run: () => void): void;
};

export function browserPage(): PageEnv {
  return {
    now: () => Date.now(),
    visible: () => document.visibilityState === "visible",
    onGoing(run) {
      window.addEventListener("pagehide", run);
      return () => window.removeEventListener("pagehide", run);
    },
    onVisibility(run) {
      document.addEventListener("visibilitychange", run);
      return () => document.removeEventListener("visibilitychange", run);
    },
    every(ms, run) {
      const timer = setInterval(run, ms);
      return () => clearInterval(timer);
    },
    soon: (run) => queueMicrotask(run),
  };
}

/** What the page's own scope holds of the place, put there as the scope is made, before anything reads it. */
export function putPlaceBack(scope: RoomScope, place: Place): void {
  for (const { panel, at } of place.scroll) scope.get(panelScrollSlot).set(panel, at);
  if (place.pages) {
    scope.get(journalSlot).setState({ pageId: place.pages.journal });
    if (place.pages.character !== undefined) scope.get(characterPageSlot).setState({ characterId: place.pages.character });
  }
  if (place.map) {
    const { floor, alone, own, screen, fit, tool } = place.map;
    scope.get(fitSlot).placeOnOpen = { floor, alone, own, screen, ...(fit ? { fit } : {}) };
    if (tool) putToolBack(scope, tool);
  }
}

/** Takes out of the scope what the room no longer holds, once it is there. */
function settleScope(scope: RoomScope, place: Place, room: RoomView & { view: RoomState }): void {
  const stands = standing(place, room);
  const scrolls = scope.get(panelScrollSlot);
  for (const { panel } of place.scroll) if (!stands.scroll.some((s) => s.panel === panel)) scrolls.delete(panel);
  if (place.pages?.journal && stands.pages.journal === null) scope.get(journalSlot).setState({ pageId: null });
  if (place.pages?.character && !stands.pages.character) scope.get(characterPageSlot).setState({ characterId: null });
  if (stands.map === null) scope.get(fitSlot).placeOnOpen = null;
  if (place.map?.tool) settleTool(scope, place.map.tool, stands.map !== null, room.view);
}

/** The floor a player has picked, while it is not the one they follow. */
function pickNow(s: RoomView): KeptPick | null {
  const follow = s.you?.role === "player" ? s.floorFollow : null;
  if (!follow || s.sceneId === null || s.sceneId === follow.sceneId) return null;
  const fight = s.view?.encounter;
  return { sceneId: s.sceneId, followed: follow.sceneId, turn: fight?.activeEntryId ? { row: fight.activeEntryId, round: fight.round } : null };
}

/** Where the map is: as its canvas says, or while that has no camera yet, as after a second reload in a row, where it was to open. */
function canvasNow(s: RoomView, scope: RoomScope, floor: string): CanvasPlace {
  const slot = scope.get(fitSlot);
  for (const place of [slot.place?.() ?? null, slot.placeOnOpen]) if (place?.floor === floor) return place;
  return { floor, alone: !!s.opened && s.opened.to !== "floor", own: null, screen: null };
}

/** Where the person is now, as the record has it. */
export function placeNow(s: RoomView & { you: NonNullable<RoomView["you"]> }, scope: RoomScope, at: number, reads: number): Place {
  const { local, you, sceneId } = s;
  const { characterId } = scope.get(characterPageSlot).getState();
  const pages = renamed({ journal: scope.get(journalSlot).getState().pageId, ...(characterId === undefined ? {} : { character: characterId }) }, s.renamedIds ?? new Map());
  const scrolls = scope.get(panelScrollSlot);
  const scroll = [...new Set([local.tab, twoShow(local) ? local.below : null, local.panel])].flatMap((panel): KeptScroll[] => {
    const scrolled = panel === null ? undefined : scrolls.get(panel);
    return panel !== null && scrolled && pageKept(scrolled.page, pages) ? [{ panel, at: scrolled }] : [];
  });
  return {
    v: 1,
    at,
    reads,
    member: you.memberId,
    role: you.role,
    panels: { tab: local.tab, panel: local.panel, sheetHidden: local.sheetHidden },
    pages,
    scroll: scroll.slice(0, 2),
    scene: you.role === "dm" ? s.projectedSceneId : null,
    pick: pickNow(s),
    map:
      sceneId === null
        ? null
        : {
            ...canvasNow(s, scope, sceneId),
            selected: [...local.selectedIds],
            bar: local.actionBar,
            multi: local.multi,
            tool: keepTool(scope, local),
          },
  };
}

/**
 * Keeps the record in step with the page until what it returns is called,
 * which ends the record: React takes the room down as the person leaves it,
 * and never for a reload.
 *
 * Nothing is written before the room is there, after it has ended for this
 * page, or while View as a player, as the party or as the TV is open: the
 * screen may be shared then, and a reload has to end on the players' scene.
 */
export function keepPlace(a: { store: RoomViewStore; scope: RoomScope; ui: Pick<RoomUi, "notify">; opening: Opening; page: PageEnv }): () => void {
  const { store, scope, ui, page } = a;
  const { place } = a.opening;
  let { reads } = a.opening;
  const ends: (() => void)[] = [];

  const write = (inOrder: boolean) => {
    const s = store.getState();
    const { view, you } = s;
    // Reloaded again before its room came, a page that goes in order leaves what it was to open on, and counts as no death.
    if (!view && place && inOrder && !s.ended) writePlace(s.roomId, { ...place, reads: 0 });
    if (!view || !you || s.viewingAs || s.ended) return;
    if (inOrder) reads = 0;
    writePlace(s.roomId, placeNow({ ...s, you }, scope, page.now(), reads));
  };
  ends.push(page.onGoing(() => write(true)));
  ends.push(page.onVisibility(() => !page.visible() && write(true)));
  ends.push(page.every(WRITE_EVERY_MS, () => page.visible() && write(false)));

  /** Tells a DM whose page came back on a scene of their own that the players are elsewhere, once they look: an update reloads tabs in the background too. */
  const sayAlone = (scene: string) => {
    let said = false;
    const say = () => {
      if (said || !page.visible()) return;
      said = true;
      const s = store.getState();
      const line = s.view && s.projectedSceneId === scene ? aloneLine(s.view, s.confirmed ?? null, s.sceneId) : null;
      if (line !== null) ui.notify(line);
    };
    ends.push(page.onVisibility(say), () => void (said = true));
    page.soon(say);
  };

  let settled = place === null;
  const settle = (s: RoomView) => {
    if (settled || !s.view || !place) return;
    settled = true;
    settleScope(scope, place, { ...s, view: s.view });
    const { scene } = standing(place, s);
    if (scene !== null) sayAlone(scene);
  };
  settle(store.getState());
  ends.push(
    store.subscribe((s, was) => {
      settle(s);
      if ((s.viewingAs && !was.viewingAs) || (s.ended && !was.ended)) dropPlace(s.roomId);
    }),
  );

  return () => {
    for (const end of ends) end();
    dropPlace(store.getState().roomId);
  };
}
