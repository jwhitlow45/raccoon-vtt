import { useMemo } from "react";
import type { LogNames } from "#shared/logText.ts";
import { useLabels } from "../../state/labels.ts";
import { useRoomView } from "../../state/view.ts";

/**
 * The names log text reads on this device: the view's records and the
 * viewer's label map, so a line names a creature as the board and the
 * tracker do, a DM's bracketed preview included (the Names contract). Every
 * screen that writes log text builds its names here, so none can leave the
 * map out.
 */
export function useLogNames(): LogNames {
  const members = useRoomView((s) => s.view?.members);
  const tokens = useRoomView((s) => s.view?.tokens);
  const characters = useRoomView((s) => s.view?.characters);
  const handouts = useRoomView((s) => s.view?.handouts);
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const tokenLabels = useLabels();
  return useMemo<LogNames>(
    () => ({ members: members ?? {}, tokens: tokens ?? {}, characters: characters ?? {}, handouts: handouts ?? {}, encounter, tokenLabels }),
    [members, tokens, characters, handouts, encounter, tokenLabels],
  );
}
