import { createStore, type StoreApi } from "zustand/vanilla";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState, SceneId } from "#shared/model.ts";
import { perPlayerScene } from "#shared/project.ts";
import { PREVIEW_IDS } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { realClock, type Clock } from "../../state/timing.ts";
import { drawnToasts, heldToasts, rewordedToasts, type RoomStore, type RoomUi } from "../../state/store.ts";
import { addToSelection, bringToken, doneSelecting, keepSelected, selectToken, setMultiSelect, showActions, tapToken } from "../../state/selection.ts";
import { crossWide, INITIAL_LOCAL, measureSplit, panelChanges, withoutBelow, withoutPanel, withoutSheets, withPanel, withPanelList, withSheetExpanded, withSheetHidden, withSide, withSidePanelHidden, withSplit, withSwap, type LocalUi, type RoomActions, type RoomView } from "../../state/types.ts";
import { canonicalPanelId, panelById } from "../panels.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { PreviewOf } from "./previewContext.ts";
import type { ViewAsTarget } from "./viewAs.tsx";

/**
 * "View as a player" (features section 13): the DM sees what one player
 * can see, with fog, and nothing that player may not see.
 *
 * The server projects it (docs/design/design-v1-per-player-vision.md 7.4): a
 * preview socket asks for the room as that player (state/socket.ts
 * previewOf), on whichever scene the DM is looking at, and the room store
 * behind it holds that player's own projection, their own sight and map
 * on a per-player scene included, which the DM's view cannot make, and no
 * whisper between players. This file turns that store into a read-only
 * room for the Room page: every action is refused on the device, and the
 * socket sends nothing but its hello.
 *
 * View as the party and View as the TV
 * (docs/design/design-v1-audience-previews.md) are the same preview of a
 * viewer on no roster, on the players' scene.
 */

/** Who a target's preview is of, `liveName` a player's name as the room has it now. */
export function previewOfTarget(target: ViewAsTarget, liveName?: string): PreviewOf {
  if (target.kind === "member") return { kind: "member", memberId: target.memberId, name: liveName ?? target.name };
  return { kind: target.kind, memberId: PREVIEW_IDS[target.kind], name: target.kind === "party" ? "the party" : "the TV" };
}

/** The scene players are on, by its own name and no floor's, since the party's preview and the TV's may stand on different floors of it. Null while players have none. */
export function playersSceneName(view: Pick<RoomState, "meta" | "scenes"> | null): string | null {
  const id = view?.meta.playerSceneId;
  return id ? (ownEntry(view.scenes, id)?.name ?? null) : null;
}

/**
 * What the party or the TV is sent of the players' scene, by the preview's
 * own copy of the room: nothing yet, a blackout, no scene, or its name.
 * `apart` is whether each player also sees through their own creatures on a
 * floor of it (Sight, Per player), which this view, being no player's,
 * leaves out.
 */
export type AudienceScene = { at: "wait" | "black" | "none" } | { at: "scene"; name: string; apart: boolean };

export function audienceScene(view: Pick<RoomState, "meta" | "scenes"> | null): AudienceScene {
  if (!view) return { at: "wait" };
  if (view.meta.view.blackout) return { at: "black" };
  // The copy holds the players' scene alone, by the floors they have reached, which need not include its first one.
  const floors = Object.values(view.scenes);
  const shown = (view.meta.playerSceneId && ownEntry(view.scenes, view.meta.playerSceneId)) || floors[0];
  return shown ? { at: "scene", name: shown.name, apart: floors.some((floor) => visionOn(floor) && perPlayerScene(floor)) } : { at: "none" };
}

/** What a preview says of itself: its dialog's name, its banner around `PREVIEW_SAVED`, its wait and its failure. */
export type PreviewWords = {
  dialog: string;
  /** The banner's first words, in bold. */
  title: string;
  /** Between the title and the line about saving, or null. */
  about: string | null;
  /** After that line, or null. */
  after: string | null;
  loading: string;
  failed: string;
};

/** The banner's line about saving, and what a refused tap puts in its place for a moment. */
export const PREVIEW_SAVED = "Nothing here is saved.";
export const PREVIEW_REFUSED = "Read-only: nothing you do here is saved.";

/**
 * A preview's words. The party's and the TV's show the players' scene
 * whatever the DM looks at, so their banner names it
 * (docs/design/design-v1-audience-previews.md 4), but only as far as that
 * audience is sent it: the DM may share the screen, and during a blackout
 * the scene may be the next one. A player's preview shows that scene too, in
 * the words it had before these.
 */
export function previewWords(of: Pick<PreviewOf, "kind" | "name">, scene: AudienceScene = { at: "wait" }): PreviewWords {
  const dialog = `Viewing as ${of.name}`;
  const waits = of.kind === "tv" ? "what the TV shows" : `what ${of.name} sees`;
  const wait = { loading: `Loading ${waits}…`, failed: `Could not load ${waits}.` };
  if (of.kind === "member") return { dialog, title: `${dialog}.`, about: null, after: "Whispers between players are not shown.", ...wait };
  if (scene.at !== "scene") return { dialog, title: `${dialog}.`, about: scene.at === "black" ? "The players' screens are black." : scene.at === "none" ? "No scene is shown to players yet." : null, after: null, ...wait };
  const party = scene.apart ? "What every player sees. Here each also sees through their own creatures." : "What every player sees without a character of their own.";
  const about = of.kind === "party" ? party : "Framed for this screen, not the TV's.";
  return { dialog, title: `${dialog} on ${scene.name}.`, about, after: null, ...wait };
}

/** The notice of a refused action, where no banner says it (PlayerPreview's does). */
export function previewNotice(name: string | undefined): string {
  return `You are viewing as ${name ?? "a player"}. Nothing you do here is saved. Whispers between players are not shown.`;
}

/** The parts of a store the preview reads. The live store and the fixture's both fit. */
export type PreviewSource = Pick<StoreApi<RoomView>, "getState" | "subscribe">;

/** How long the preview waits for the player's snapshot before it says it could not load (docs/design/design-v1-per-player-vision.md 7.4). */
export const PREVIEW_LOAD_MS = 10_000;

export type PreviewLoad = "loading" | "loaded" | "failed";

/** A preview's wait (watchPreviewLoad), and the word that the server named a wait for its snapshot. */
export type PreviewLoadWatch = {
  readonly load: PreviewLoad;
  /**
   * The server named a wait for the snapshot (`wait`, design 10.4, as
   * past the snapshot budget). PREVIEW_LOAD_MS no longer applies: the
   * socket's own deadline, that wait and its grace, renewed by each `wait`
   * the server repeats, ends the socket if nothing comes, and that end
   * fails the preview (D-261029-150).
   */
  serverWaits(): void;
  dispose(): void;
};

/**
 * Where a preview's wait stands (7.4): loading until the player's
 * snapshot lands in its store, then loaded, and failed once its socket
 * ended (refused, closed before it loaded, or turned away later) or
 * PREVIEW_LOAD_MS passed with no snapshot and no wait named by the
 * server. While the server counts down a wait it named, the preview keeps
 * loading: failing at 10 s offered Try again, each a new delayed request,
 * and the server's abuse rule then closed every socket of the DM's
 * session, the DM's own room included (LP25-B-VIEWAS-2). Failed is final:
 * it stops the socket (`stop`), so a snapshot that comes late draws
 * nothing. Each change is told to `onChange`, the first one at once when
 * the store already says it.
 */
export function watchPreviewLoad(source: PreviewSource, options: { stop(): void; onChange(load: PreviewLoad): void; clock?: Clock }): PreviewLoadWatch {
  const clock = options.clock ?? realClock;
  let load: PreviewLoad = "loading";
  const set = (next: PreviewLoad) => {
    if (load === next || load === "failed") return;
    load = next;
    if (next === "failed") options.stop();
    options.onChange(next);
  };
  const read = () => {
    const s = source.getState();
    if (s.ended !== null) set("failed");
    else if (s.view !== null) set("loaded");
  };
  const unsubscribe = source.subscribe(read);
  const timer = clock.setTimeout(() => {
    if (load === "loading") set("failed");
  }, PREVIEW_LOAD_MS);
  read();
  return {
    get load() {
      return load;
    },
    serverWaits() {
      clock.clearTimeout(timer);
    },
    dispose() {
      unsubscribe();
      clock.clearTimeout(timer);
    },
  };
}

/**
 * The room a preview's socket reports to: the preview's own store, which
 * also tells its wait when the server names a wait for the snapshot. The
 * socket reports that as a slow load (state/socket.ts `wait`). Every slow
 * load a preview's socket reports is such a wait: the socket's only other
 * one, a refused scene request's retry, needs a scene request in flight,
 * and a preview's socket never sends one (socket.ts `sendRaw`, review
 * FU36-OPUS-5). A preview that could switch scenes would need that retry
 * told apart here, or it would wait past its 10 s cap with no named wait.
 */
export function previewRoom(room: RoomStore, wait: Pick<PreviewLoadWatch, "serverWaits">): RoomStore {
  return {
    ...room,
    trackScene(e) {
      if (e.t === "slow") wait.serverWaits();
      room.trackScene(e);
    },
  };
}

export type Preview = {
  store: StoreApi<RoomView>;
  ui: RoomUi;
  actions: RoomActions;
  dispose(): void;
};

/** How long a refused drag shows where it was dropped before it snaps back, as a server refusal would. */
const SNAP_BACK_MS = 250;

/**
 * A read-only room for the Room page to draw a player's view from. It
 * follows the preview socket's store (`source`), the player's own
 * projection as the server sent it, and every action is refused locally,
 * so a tap in the preview can never change the room or reach the server.
 * `onRefuse` lets the preview's own banner say so. Without it, a toast
 * does.
 */
export function createPreview(source: PreviewSource, memberId: string, options: { name?: string; onRefuse?: () => void; showFloor?(sceneId: SceneId | null): void } = {}): Preview {
  const notice = previewNotice(options.name);
  let toastSeq = 0;
  let snapTimer: ReturnType<typeof setTimeout> | null = null;

  // What the player's own room shows, as their socket holds it. The view keeps its identity until the server changes it.
  const derive = (src: RoomView): Pick<RoomView, "view" | "floorView" | "sceneId" | "projectedSceneId" | "floorFollow" | "floorShift" | "connection" | "serverVersion" | "online" | "roomId" | "ephemeral"> => ({
    roomId: src.roomId,
    view: src.view,
    floorView: src.floorView,
    sceneId: src.sceneId,
    projectedSceneId: src.projectedSceneId,
    // The floor the player's device follows, so Floors marks the player's own floor here as there (docs/design/design-v1-floors.md 7.3). The Viewing notice stays off in a preview, whose banner holds that place.
    floorFollow: src.floorFollow,
    floorShift: src.floorShift,
    connection: src.connection,
    serverVersion: src.serverVersion,
    online: src.online,
    ephemeral: src.ephemeral,
  });

  const store = createStore<RoomView>()(() => ({
    ...derive(source.getState()),
    you: { memberId, role: "player" },
    // A player never gets the signal.
    accessVersion: 0,
    joinRequestsVersion: 0,
    busy: {},
    toasts: [],
    ended: null,
    local: INITIAL_LOCAL,
    // The preview never sends anything.
    pending: [],
  }));

  const refresh = () => store.setState(derive(source.getState()));

  const unsubscribe = source.subscribe((s, prev) => {
    if (s.view !== prev.view || s.floorView !== prev.floorView || s.sceneId !== prev.sceneId || s.floorFollow !== prev.floorFollow || s.floorShift !== prev.floorShift || s.connection !== prev.connection || s.serverVersion !== prev.serverVersion || s.online !== prev.online || s.ephemeral !== prev.ephemeral) refresh();
  });

  const refuse = () => {
    if (options.onRefuse) return options.onRefuse();
    const toasts = store.getState().toasts;
    if (toasts.some((t) => t.text === notice)) return;
    store.setState({ toasts: [...toasts, { id: ++toastSeq, text: notice, tone: "info" as const }].slice(-3) });
  };

  const setLocal = (patch: Partial<RoomView["local"]>) => {
    const local = store.getState().local;
    store.setState({ local: { ...local, ...patch } });
  };

  const panels = panelChanges(
    () => store.getState().local,
    (local: LocalUi) => store.setState({ local }),
  );

  const ui: RoomUi = {
    setTool: (id) => setLocal({ tool: id }),
    select: (tokenId, opts) => store.setState({ local: selectToken(store.getState().local, tokenId, opts?.opens === true) }),
    tap: (tokenId, add) => store.setState({ local: tapToken(store.getState().local, tokenId, add) }),
    selectMany: (tokenIds) => store.setState({ local: addToSelection(store.getState().local, tokenIds) }),
    bring: (tokenId) => store.setState({ local: bringToken(store.getState().local, tokenId) }),
    keepSelected: (present) => store.setState({ local: keepSelected(store.getState().local, present) }),
    setMultiSelect: (on) => store.setState({ local: setMultiSelect(store.getState().local, on) }),
    doneSelecting: () => store.setState({ local: doneSelecting(store.getState().local) }),
    showActions: (open) => store.setState({ local: showActions(store.getState().local, open) }),
    // As the room's store does: a stale caller's old id opens the panel that took its place.
    openPanel: (asked, how) => {
      const id = canonicalPanelId(asked);
      panels.change((local) => withPanel(local, id, how, panelById(id)?.narrowOnly === true));
    },
    // The preview is a player's room, so its split starts on a player's panels and never meets the DM's (docs/design/design-v1-split-panel.md 8).
    splitPanels: (on, pair) => panels.change((local) => (on ? withSplit(local, "player", pair) : withoutBelow(local))),
    swapPanels: () => store.setState({ local: withSwap(store.getState().local) }),
    fitSplit: (fits) => measureSplit(panels.change, store.getState().local, fits),
    closePanel: () => panels.change(withoutPanel),
    showPanelList: (open) => panels.change((local) => withPanelList(local, open)),
    closeSheets: () => panels.change(withoutSheets),
    hideSheet: (hidden) => store.setState({ local: withSheetHidden(store.getState().local, hidden) }),
    expandSheet: (on) => store.setState({ local: withSheetExpanded(store.getState().local, on) }),
    hideSidePanel: (hidden) => store.setState({ local: withSidePanelHidden(store.getState().local, hidden) }),
    placeSide: (stand) => panels.change((local) => withSide(local, stand)),
    crossWide: (wide) => store.setState({ local: crossWide(store.getState().local, wide) }),
    holdPanels: panels.hold,
    // A preview opens no preview of its own.
    setViewingAs: () => undefined,
    // Nothing in a preview is sent, and the open view holds the reload itself.
    holdReload: () => undefined,
    reloadHolds: () => [],
    notify: (text, tone = "info", _die, _action, logged) => {
      const toasts = store.getState().toasts;
      if (!toasts.some((t) => t.text === text)) store.setState({ toasts: [...toasts, { id: ++toastSeq, text, tone, ...(typeof logged === "string" ? { line: logged } : {}) }].slice(-3) });
    },
    rewordToast: (line, text) => {
      const toasts = rewordedToasts(store.getState().toasts, line, text);
      if (toasts !== store.getState().toasts) store.setState({ toasts });
    },
    dismissToast: (id) => store.setState({ toasts: store.getState().toasts.filter((t) => t.id !== id) }),
    // The preview's toasts keep the room's times (store.ts toastsLeft).
    toastsDrawn: (ids) => {
      const toasts = drawnToasts(store.getState().toasts, ids, Date.now());
      if (toasts !== store.getState().toasts) store.setState({ toasts: [...toasts] });
    },
    holdToast: (id, held) => {
      const toasts = heldToasts(store.getState().toasts, id, held, Date.now());
      if (toasts !== store.getState().toasts) store.setState({ toasts: [...toasts] });
    },
    // The preview's socket is read only, so its X-card is the DM's own room's to answer.
    dismissXcard: () => {},
    // The preview's own map, so its mark is its own.
    followFocus: (id) => store.setState({ followedFocus: Math.max(store.getState().followedFocus ?? 0, id) }),
    // A preview sends nothing, so the server never asks it about forgetting.
    answerForget: () => {},
  };

  /**
   * The canvas leaves dropped tokens where the finger let go until the view
   * moves them. Show the drop for a moment, then the unchanged view, so the
   * tokens snap back the way a refused move does.
   */
  const showRefusedMoves = (moves: readonly { tokenId: string; x: number; y: number }[]) => {
    const view = store.getState().view;
    refuse();
    if (!view) return;
    const tokens = { ...view.tokens };
    for (const m of moves) {
      const token = tokens[m.tokenId];
      if (token) tokens[m.tokenId] = { ...token, x: m.x, y: m.y };
    }
    store.setState({ view: { ...view, tokens } });
    if (snapTimer) clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapTimer = null;
      refresh();
    }, SNAP_BACK_MS);
  };

  const actions: RoomActions = {
    dispatch() {
      refuse();
      return null;
    },
    sendEph() {},
    // A preview moves nothing, so it never drags.
    startDrag: () => ({ move() {}, drop() {}, end() {}, cancel() {} }),
    switchScene() {},
    // A floor pick is the preview socket's store's own, as on the player's device: it sends nothing, and that store holds only the floors the player holds.
    showFloor(sceneId) {
      options.showFloor?.(sceneId);
    },
    undo: refuse,
    redo: refuse,
    newId: () => uuidv7(),
    moveToken(tokenId, x, y) {
      showRefusedMoves([{ tokenId, x, y }]);
    },
    moveTokens(moves) {
      showRefusedMoves(moves);
    },
  };

  return {
    store,
    ui,
    actions,
    dispose() {
      unsubscribe();
      if (snapTimer) clearTimeout(snapTimer);
    },
  };
}
