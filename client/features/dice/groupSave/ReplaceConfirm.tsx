import { useEffect, useRef } from "react";
import { Leave, RemoveStep } from "../../../components/kinds/index.ts";
import { nearInScrollBox } from "../../../lib/reveal.ts";
import { theme } from "../../../lib/theme.ts";
import { APPLYING } from "./chain.ts";
import { discardAbout, discardQuestion } from "./GroupSave.tsx";
import { useRoomView } from "../../../state/view.ts";
import { useGroupSave } from "./store.ts";

/**
 * What a start says when a group save is already open (5.1), the same for
 * every start: "Discard the Dexterity save for 6?" with Discard, which
 * closes its requests (start.ts), and Keep it. While the open one is
 * applying it cannot go, so only Keep it is offered.
 *
 * It opens where the start was pressed, which can be at the panel's foot,
 * so it scrolls itself into view and takes focus. Otherwise the press
 * seemed to do nothing (LP27-A-GS-1). Focus goes to the question, and to
 * neither answer, so a second Enter never discards.
 */
export function ReplaceConfirm(props: { onDiscard(): void; onKeep(): void }) {
  const open = useGroupSave((s) => s.page);
  const tokens = useRoomView((s) => s.view?.tokens);
  const applying = open?.phase === "applying";
  const box = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (box.current) nearInScrollBox(box.current);
    ok.current?.focus({ preventScroll: true });
  }, []);
  if (applying) {
    return (
      <div ref={box} role="alert" style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap", alignItems: "center" }}>
        <span>{APPLYING}</span>
        <Leave ref={ok} onClick={props.onKeep}>
          OK
        </Leave>
      </div>
    );
  }
  return (
    <div ref={box}>
      <RemoveStep about={open ? discardAbout(open) : ""} lost={open ? discardQuestion(open, tokens) : "Discard the group save?"} leave="Keep it" onLeave={props.onKeep} onRemove={props.onDiscard}>
        Discard
      </RemoveStep>
    </div>
  );
}
