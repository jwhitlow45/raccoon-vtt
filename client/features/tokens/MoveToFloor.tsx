import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Token } from "#shared/model.ts";
import { GoRow } from "../../components/kinds/index.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { FLOOR_ROOT_ATTR, FLOOR_ROOTS } from "../floors/ids.ts";
import { floorChoices, sendMoveToFloor } from "./moveToFloor.ts";
import { useLabels } from "../../state/labels.ts";

/** The words of the card's button and the More sheet's section. */
export const MOVE_TO_FLOOR = "Move to floor…";
export const MOVING_TO_FLOOR = "Moving…";

/** Whether the creatures stand on a scene with more than one floor, which is when Move to floor is offered. */
export function useOffersMoveToFloor(tokens: readonly Pick<Token, "sceneId">[]): boolean {
  return useRoomView((s) => {
    const first = tokens[0];
    const scene = first ? s.view?.scenes[first.sceneId] : undefined;
    return scene?.floor !== undefined && tokens.every((t) => s.view?.scenes[t.sceneId]?.floor?.of === scene.floor?.of);
  });
}

/**
 * The floors the DM can move the creatures to, one row each, top first
 * (docs/design/design-v1-floors.md 7.4). A row is a 44 px button named for the floor. Its second line
 * says why it is off ("Outside Attic"), or warns that the move opens a floor
 * to players. A move is one undo step and shows the floor it went to. While
 * it waits for the server its row is busy and every row refuses a tap, and
 * the others say why once the wait shows.
 */
export function MoveToFloorList(props: { tokens: readonly Token[]; onMoved?(): void; /** The action bar opens this list at its foot, past a phone's fold, so it scrolls itself into view. A sheet that holds it always does not. */ reveal?: boolean }) {
  const labels = useLabels();
  const actions = useRoomActions();
  const root = useRef<HTMLDivElement>(null);
  const { reveal } = props;
  useLayoutEffect(() => {
    if (reveal) root.current?.scrollIntoView({ block: "nearest" });
  }, [reveal]);
  const view = useRoomView((s) => s.view);
  const [moving, setMoving] = useState<string | null>(null);
  const waits = useDelayed(moving !== null);
  const choices = useMemo(() => (view ? floorChoices(view, props.tokens, labels) : []), [view, props.tokens]);
  if (!view) return null;

  const go = (floorId: string) => {
    const choice = choices.find((c) => c.floor.id === floorId);
    if (!choice || choice.off !== null || moving !== null) return;
    setMoving(floorId);
    const refusal = sendMoveToFloor(actions, view, props.tokens, choice, () => {
      setMoving(null);
      props.onMoved?.();
    });
    if (refusal !== null) setMoving(null);
  };

  return (
    <div ref={root} {...{ [FLOOR_ROOT_ATTR]: FLOOR_ROOTS.moveList }} role="group" aria-label={MOVE_TO_FLOOR.replace("…", "")} style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      {choices.length === 0 ? <p style={{ margin: 0, fontSize: theme.font.small, color: theme.color.textMuted }}>No other floor to move to.</p> : null}
      {choices.map((c) => (
        // The row that waits says so itself.
        <GoRow key={c.floor.id} detail={c.off === null && c.warning ? <span style={{ color: theme.color.warning }}>{c.warning}</span> : undefined} why={c.off ?? (waits && moving !== c.floor.id ? `${MOVING_TO_FLOOR.replace("…", "")} to ${choices.find((to) => to.floor.id === moving)?.name ?? "another floor"}…` : undefined)} busy={moving === c.floor.id} busyWords={MOVING_TO_FLOOR} onClick={() => go(c.floor.id)}>
          {c.name}
        </GoRow>
      ))}
    </div>
  );
}
