import { useLayoutEffect } from "react";
import type { Opening } from "../lib/place.ts";
import { useRoomScope } from "../state/scope.ts";
import { useRoomStore, useRoomUi } from "../state/view.ts";
import { browserPage, keepPlace } from "./placeKeeper.ts";

/** Keeps where the person is for this tab's next page (placeKeeper.ts). Beside the page, so a blackout and a change of scene leave it be. */
export function KeepPlace({ opening }: { opening: Opening }) {
  const store = useRoomStore();
  const scope = useRoomScope();
  const ui = useRoomUi();
  // Before the first paint, so a room that was there already shows nothing it no longer holds.
  useLayoutEffect(() => keepPlace({ store, scope, ui, opening, page: browserPage() }), [store, scope, ui, opening]);
  return null;
}
