import { useCallback } from "react";
import type { RoomState, Scene, Token } from "#shared/model.ts";
import { unhiddenPartyMember } from "#shared/rules/floors.ts";
import { handFocusOn } from "../../lib/handFocus.ts";
import { displayName, footprint } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { useRoomActions, useRoomStore, useRoomUi } from "../../state/view.ts";
import { duplicateToken, type Point } from "./factory.ts";
import { noRoomFor, spotsRound } from "./spots.ts";

/** Where focus goes once the copy took the pressed button away: the first of `to` inside the closest `scope` to the button, as Revive's hand-off reads it. */
export type DuplicateFocus = { scope: string; to: readonly string[] };

/** Where a token's copy goes, or undefined where nothing on its side of the walls holds one: a character or companion copied past a wall would show its players the ground there. */
export function duplicateSpot(view: RoomState, scene: Scene, token: Token): Point | undefined {
  const fp = footprint(token);
  return spotsRound(view, scene, { center: { x: token.x + fp.w / 2, y: token.y + fp.h / 2 }, footprint: fp, spill: !unhiddenPartyMember(view, { ...token, visibility: "all" }) })[0];
}

/**
 * Duplicate, the token bar's and the DM's Token settings' (docs/design/design-v1-token-sections.md
 * 3.4): a copy of the token on the nearest free spot beside it, selected
 * for this viewer with `opens`, so an upright phone's strip clears it once
 * (docs/design/design-v1-bar-compact.md 3.6). The selection replaces the bar's
 * frame with the copy's, and remounts the Token panel for it, so the
 * button pressed leaves the page either way. Focus then moves on to
 * `focus` (D-261024-42), the one rule for both.
 */
export function useDuplicate(token: Token, focus: DuplicateFocus): () => void {
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  return useCallback(() => {
    const view = store.getState().view;
    const scene = view?.scenes[token.sceneId];
    if (!view || !scene) return;
    const at = duplicateSpot(view, scene, token);
    if (!at) {
      ui.notify(noRoomFor(displayName(token, labelsOf(store.getState()))));
      return;
    }
    const id = actions.newId();
    const copy = duplicateToken(token, { id, at, room: view, chunks: view.buildChunks ?? {}, blocks: view.companionBlocks ?? {} });
    // The scope is read while the pressed button still stands in it.
    const pressed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scope = pressed?.closest<HTMLElement>(focus.scope) ?? null;
    if (actions.dispatch({ t: "token.create", token: copy }) === null) return;
    ui.select(id, { opens: true });
    handFocusOn(scope, focus.to);
  }, [store, actions, ui, token, focus]);
}
