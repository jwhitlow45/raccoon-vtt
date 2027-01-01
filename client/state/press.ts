import { useCallback } from "react";
import { pressValue, type PressRoom, type PressTarget } from "#shared/presses.ts";
import { useRoomView } from "./view.ts";

/** What a press was pressed on, to go in its op as it is. Empty where there is nothing of the kind. */
export type Pressed = { readonly expect?: string };

const pressed = (value: string | null): Pressed => (value === null ? {} : { expect: value });

/**
 * What a press was pressed on (docs/design/design-v1-one-roll-once.md 2): the
 * value its button or question was last drawn with, and never the room as the
 * press arrives, which may be one its DM has not seen. It is of this page's
 * own view, whose unanswered ops the room takes in the same order.
 */
export function usePressExpect(press: PressTarget): Pressed {
  // Hashed in the selector, so a change of anything else draws nothing again.
  return pressed(useRoomView((s) => (s.view ? pressValue(s.view, press) : null)));
}

/** A move reads no more of the room than where the players are and the scenes. */
const NO_MORE = { encounter: null, clock: null, fogDrafts: {} } as const satisfies Omit<PressRoom, "meta" | "scenes">;

/** The same for a move of the players where the press itself says to which scene, as in a list of them. */
export function useMoveExpect(): (sceneId: string) => Pressed {
  const meta = useRoomView((s) => s.view?.meta);
  const scenes = useRoomView((s) => s.view?.scenes);
  return useCallback((sceneId) => pressed(meta && scenes ? pressValue({ ...NO_MORE, meta, scenes }, { t: "room.setPlayerScene", sceneId }) : null), [meta, scenes]);
}
