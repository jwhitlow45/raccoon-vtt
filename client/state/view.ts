import { createContext, createElement, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { assetUrl, type AssetVariant } from "../lib/api.ts";
import { renamed } from "./ids.ts";
import type { RoomUi } from "./store.ts";
import type { RoomActions, RoomView } from "./types.ts";

export type { AoePreview, DragPreview, Ended, Ephemeral, FocusRequest, LaserTrail, Ping, RoomActions, RoomView, RulerPreview, Toast, You } from "./types.ts";
export type { LocalUi } from "./panels.ts";
export type { RoomUi } from "./store.ts";

/**
 * How React reads a room. Components never see where the data comes from:
 * the live store (store.ts, fed by socket.ts) in a real room, and the same
 * store fed by a local stand-in for the server on the dev fixture page.
 */
export type RoomViewStore = Pick<StoreApi<RoomView>, "getState" | "getInitialState" | "subscribe">;

/** Where image bytes come from. The fixture swaps in local placeholder images. */
export type AssetSource = { url(assetId: string, variant: AssetVariant): string };

const defaultAssets: AssetSource = { url: assetUrl };

type RoomContextValue = { store: RoomViewStore; actions: RoomActions; ui: RoomUi; assets: AssetSource; display: boolean };

const RoomContext = createContext<RoomContextValue | null>(null);

export function RoomProvider(props: {
  store: RoomViewStore;
  actions: RoomActions;
  ui: RoomUi;
  assets?: AssetSource;
  /**
   * A table display's room (features/display/DisplayRoom.tsx). Its store
   * reads as a player who owns nothing, so the few places a display differs
   * from a player, such as a tap on a pin, ask this instead.
   */
  display?: boolean;
  children: ReactNode;
}) {
  const value: RoomContextValue = { store: props.store, actions: props.actions, ui: props.ui, assets: props.assets ?? defaultAssets, display: props.display === true };
  return createElement(RoomContext.Provider, { value }, props.children);
}

function useRoomContext(): RoomContextValue {
  const ctx = useContext(RoomContext);
  if (!ctx) throw new Error("Room components must render inside RoomProvider");
  return ctx;
}

/**
 * Reads the room with a selector. Return values already in the state, such
 * as `s => s.view?.tokens[id]`, so the component re-renders only when that
 * slice changes. A selector must not build a new object or array on every
 * call: derive those with useMemo from stable slices instead.
 */
export function useRoomView<T>(selector: (s: RoomView) => T): T {
  return useStore(useRoomContext().store, selector);
}

/** `value`, which something open here has held for a while, with the ids its new things have by now (RoomView `renamedIds`). */
export function useIdsNow<T>(value: T): T {
  const ids = useRoomView((s) => s.renamedIds);
  return useMemo(() => (ids ? renamed(value, ids) : value), [value, ids]);
}

/**
 * The viewer's role, and whether the room is a table display's, for a
 * control that also draws outside a room, as a unit test renders it: null
 * there, where useRoomView would throw.
 */
export function useRoomRoleIfAny(): { role: "dm" | "player"; display: boolean } | null {
  const ctx = useContext(RoomContext);
  const store = ctx?.store ?? null;
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => {}), [store]);
  const read = () => (store ? (store.getState().you?.role ?? "player") : null);
  const role = useSyncExternalStore(subscribe, read, read);
  return ctx && role ? { role, display: ctx.display } : null;
}

/** Whether the room itself is there yet, and true outside a room, for a shared component that also draws without one. */
export function useRoomHereIfAny(): boolean {
  const store = useContext(RoomContext)?.store ?? null;
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => {}), [store]);
  const read = () => store === null || store.getState().view !== null;
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The room's id and the viewer's role, null until the room says who you
 * are, and whether the room is a table display's, or null outside a room,
 * for the parts gate (features/modules/Gate.tsx), whose components also
 * draw outside one.
 */
export function useRoomYouIfAny(): { roomId: string; role: "dm" | "player" | null; display: boolean } | null {
  const ctx = useContext(RoomContext);
  const store = ctx?.store ?? null;
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => {}), [store]);
  const readRole = () => (store ? (store.getState().you?.role ?? null) : null);
  const readRoom = () => (store ? store.getState().roomId : null);
  const role = useSyncExternalStore(subscribe, readRole, readRole);
  const roomId = useSyncExternalStore(subscribe, readRoom, readRoom);
  return ctx && roomId !== null ? { roomId, role, display: ctx.display } : null;
}

/**
 * The room's connection state, or null outside a room, for a control that
 * also draws on Home (lib/shareOrigin.ts), where useRoomView would throw.
 */
export function useRoomConnection(): RoomView["connection"] | null {
  const ctx = useContext(RoomContext);
  const store = ctx?.store ?? null;
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => {}), [store]);
  const read = () => (store ? store.getState().connection : null);
  return useSyncExternalStore(subscribe, read, read);
}

/** The store itself, for code outside render that reads the latest state, such as a tool's pointer handler. */
export function useRoomStore(): RoomViewStore {
  return useRoomContext().store;
}

export function useRoomActions(): RoomActions {
  return useRoomContext().actions;
}

/** The active tool, the selection and the open panel. */
export function useRoomUi(): RoomUi {
  return useRoomContext().ui;
}

/** The store itself, or null outside a room, for a form that also draws outside one (components/heldForms.ts). */
export function useRoomStoreIfAny(): RoomViewStore | null {
  return useContext(RoomContext)?.store ?? null;
}

/** The room's local controls, or null outside a room, for a form that also draws outside one (state/reloadHold.ts). */
export function useRoomUiIfAny(): RoomUi | null {
  return useContext(RoomContext)?.ui ?? null;
}

export function useAssets(): AssetSource {
  return useRoomContext().assets;
}

/** Whether this room is a table display's, which shows the table and takes no input on the map. */
export function useIsDisplay(): boolean {
  return useRoomContext().display;
}
