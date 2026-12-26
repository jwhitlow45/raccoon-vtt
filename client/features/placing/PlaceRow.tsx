import { useId, useRef } from "react";
import { useStore } from "zustand";
import { useScoped } from "../../state/scope.ts";
import type { Slot, StripLine } from "../measure/controls.tsx";
import { OptAct } from "../measure/optionKinds.tsx";
import { placementSlot } from "../tokens/placement.ts";

/**
 * The parts the options row of every placing tool shares, Add token's
 * (tokens/placeTool.tsx) and the Pin tool's (pins/PinTool.tsx): its line,
 * and the button that places without a tap on the map, which is the way
 * for a screen reader on a phone.
 */

/** Whether the placement marker shows now. */
export function useMarkerShown(): boolean {
  return useStore(useScoped(placementSlot).store, (s) => s.marker !== null);
}

/** The line while the marker shows, or `tap`, the tool's own line for a tap on the map. What the placement opens stands under either (StripLine `under`). */
export function placeLine(marked: boolean, what: string, tap: StripLine): StripLine {
  return marked ? { ...tap, content: `Arrow keys move the marker. Enter places ${what} there.`, worded: true } : tap;
}

/**
 * `warns` is what the placement opens to players, the button's description,
 * so it is read before the press. `hidden` is whether the row says that
 * what waits is placed hidden. The button takes it as the press begins, as
 * a tap on the map does, since another DM may put the character in the
 * party while the finger rests.
 */
export function placeHere(priority: number, warns: string | null = null, hidden = false): Slot {
  return { id: "here", priority, control: <PlaceHereButton warns={warns} hidden={hidden} /> };
}

function PlaceHereButton(props: { warns: string | null; hidden: boolean }) {
  const slot = useScoped(placementSlot);
  const saidHidden = useRef(false);
  const marked = useMarkerShown();
  const warnsId = useId();
  return (
    <>
      <OptAct
        lineIcon="focus"
        ends
        aria-describedby={props.warns === null ? undefined : warnsId}
        onPress={() => void (saidHidden.current = props.hidden)}
        onClick={() => {
          slot.host?.commit(saidHidden.current);
          saidHidden.current = false;
        }}
      >
        {marked ? "Place at the marker" : "Place in the middle"}
      </OptAct>
      {props.warns === null ? null : (
        <span id={warnsId} hidden>
          {props.warns}
        </span>
      )}
    </>
  );
}
