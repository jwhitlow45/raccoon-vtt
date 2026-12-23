import { useStore } from "zustand";
import { useScoped } from "../../state/scope.ts";
import { OptButton, type Slot, type StripLine } from "../measure/controls.tsx";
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

/** The line while the marker shows, or `tap`, the tool's own line for a tap on the map. */
export function placeLine(marked: boolean, what: string, tap: StripLine): StripLine {
  return marked ? { tone: tap.tone, content: `Arrow keys move the marker. Enter places ${what} there.`, worded: true } : tap;
}

export function placeHere(priority: number): Slot {
  return { id: "here", priority, control: <PlaceHereButton /> };
}

function PlaceHereButton() {
  const slot = useScoped(placementSlot);
  const marked = useMarkerShown();
  return (
    <OptButton ends onClick={() => slot.host?.commit()}>
      {marked ? "Place at the marker" : "Place in the middle"}
    </OptButton>
  );
}
