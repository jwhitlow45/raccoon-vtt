import "../../components/testing/register.ts";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, member, room, scene, token } from "#shared/testutil.ts";
import { floorViewOf } from "../../state/floorView.ts";
import { RoomScope, RoomScopeProvider } from "../../state/scope.ts";
import { RoomProvider } from "../../state/view.ts";

/*
 * A table for the tests of the controls that put a character in the party
 * (docs/design/design-v1-prepared-party.md 3): Tower with an unreached Attic,
 * the players starting on its Ground floor, Thorn whom no player plays and
 * Ana's Bree, and the drawing of a component in that room on a device.
 */

export type On = { sceneId?: string | null; you?: { memberId: string; role: "dm" | "player" }; scope?: RoomScope; dispatch?(op: ClientOp): number | null };

/** Tower's Ground floor and Attic, and Camp of one floor. Nobody stands anywhere yet. */
export function tower(over: (s: RoomState) => void = () => {}): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm"), ana: { ...member("ana"), name: "Ana" } },
    scenes: {
      g: scene("g", { name: "Tower", fogEnabled: true, vision: { on: true, light: "dark" }, floor: { of: "g", level: 0, name: "Ground floor" } }),
      a: scene("a", { name: "Tower", fogEnabled: true, vision: { on: true, light: "dark" }, floor: { of: "g", level: 1, name: "Attic", height: 10 } }),
      camp: scene("camp", { name: "Camp", fogEnabled: true, vision: { on: true, light: "dark" } }),
    },
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [] }), bree: character("bree", { name: "Bree", ownerIds: ["ana"] }) },
  });
  state.meta = { ...state.meta, playerSceneId: "g" };
  state.openFloors = { g: { sceneId: "g", rev: 0 } };
  over(state);
  return state;
}

/** A token of a character, Thorn's unless `who` says another's. */
export function stands(id: string, sceneId: string, over: Partial<Token> = {}, who = "thorn"): Token {
  return token(id, { sceneId, kind: "pc", name: "Thorn", actor: { ref: who }, ...over });
}

function inRoom(view: RoomState, on: On, child: ReactElement): ReactElement {
  const sceneId = on.sceneId === undefined ? "g" : on.sceneId;
  const store = createStore(() => ({
    view,
    floorView: floorViewOf(view as never, sceneId),
    sceneId,
    you: on.you ?? { memberId: "dm1", role: "dm" },
    roomId: "r1",
    connection: "open",
    pending: [],
    online: [],
    local: { selectedIds: [], multi: false, tool: "select" },
  }));
  let n = 0;
  return createElement(RoomScopeProvider, {
    scope: on.scope ?? new RoomScope(),
    children: createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: on.dispatch ?? (() => 1), newId: () => `new${n++}` } as never,
      ui: { notify: () => {}, setTool: () => {}, select: () => {} } as never,
      assets: { url: () => "" } as never,
      children: child,
    }),
  });
}

/** The component's markup in the room, on a DM's device showing `on.sceneId`. */
export function markup(view: RoomState, on: On, child: ReactElement): string {
  return renderToStaticMarkup(inRoom(view, on, child));
}

export type Drawn = { type: unknown; props: Record<string, unknown> };

/**
 * Every element `run` returns, and those of the components in it that
 * `inside` names, so a test can press one by its props as a tap would. The
 * components run inside one render, so their hooks work.
 */
export function elements(view: RoomState, on: On, run: () => ReactNode, inside: readonly string[] = []): Drawn[] {
  const out: Drawn[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    const el = node as (Drawn & { $$typeof?: unknown }) | null;
    if (el === null || typeof el !== "object" || el.$$typeof === undefined) return;
    out.push({ type: el.type, props: el.props });
    if (typeof el.type === "function" && inside.includes(el.type.name)) walk((el.type as (props: unknown) => unknown)(el.props));
    // An ActionRow is handed its buttons by what each one does.
    for (const held of ["children", "main", "leave", "act"]) walk(el.props[held]);
  };
  function Probe() {
    walk(run());
    return null;
  }
  renderToStaticMarkup(inRoom(view, on, createElement(Probe)));
  return out;
}

/** The words of a control's description, from the elements its aria-describedby names, as a screen reader reads them. */
export function described(html: string, control: RegExp): string {
  const tag = control.exec(html)?.[0] ?? "";
  const ids = /aria-describedby="([^"]*)"/.exec(tag)?.[1]?.split(" ") ?? [];
  return ids.map((id) => textAt(html, id)).join(" ");
}

/** The text of the element with this id, its own tags gone. */
function textAt(html: string, id: string): string {
  const from = html.lastIndexOf("<", html.indexOf(`id="${id}"`));
  const tag = /^<(\w+)/.exec(html.slice(from))![1]!;
  let depth = 0;
  for (const m of html.slice(from).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, "g"))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return words(html.slice(from, from + m.index));
  }
  throw new Error(`no end of ${id}`);
}

/** Markup as its words alone. */
export function words(html: string): string {
  return html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
}
