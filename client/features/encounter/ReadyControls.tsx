import { useState } from "react";
import type { Effect } from "#shared/model.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { aboutOf, Act, ActionRow, Line, Main, Remove, Together, TurnOn, TypeAlone } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { LeaveStep, useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { useSend, useSendAll } from "./hooks.ts";
import { fireOps, MAX_TRIGGER, readyOp, readyStops, type ReactionTarget } from "./ready.ts";

/**
 * A row's Ready action (features section 10), for the DM and the creature's
 * owner: ready one with its trigger, then spend the Reaction when the
 * trigger happens, or let it go. A player's ops on the row wait for the
 * server (design 7.4), so the buttons spin until it answers.
 *
 * Players see only that a creature no player owns readied, not its trigger
 * (a design decision), so on such a creature the DM may show it to them.
 */
export function ReadyControls(props: { name: string; answer: ReactionTarget; target: ActorTarget; readied: Effect | undefined; dm: boolean; playerOwned: boolean }) {
  const { answer, target, readied } = props;
  const actions = useRoomActions();
  const ready = useSend();
  const fire = useSendAll();
  const drop = useSend();
  const [trigger, setTrigger] = useState("");
  // A trigger typed and not yet readied keeps the sheet from a swipe's close (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks.
  // One readied from another device takes the field off the screen, and its text then holds nothing.
  const leaving = useLeaveAsk({ unsaved: !readied && trigger.trim() !== "", about: aboutOf(trigger), leave: () => setTrigger(""), of: `the Ready trigger for ${props.name}`, stops: readyStops(target, answer) });

  if (readied) {
    return (
      <Together>
        <Help style={{ overflowWrap: "anywhere" }}>
          Holding a Ready action{readied.label ? `: ${readied.label}` : ""}. It ends when its next turn starts.
        </Help>
        {props.dm && !props.playerOwned && readied.label ? (
          <TurnOn
            help="Otherwise they see only that it readied"
            on={readied.triggerShown === true}
            onChange={(triggerShown) => actions.dispatch({ t: "actor.effect.update", target, effectId: readied.id, patch: { triggerShown } })}
          >
            Show the trigger to players
          </TurnOn>
        ) : null}
        <ActionRow
          leave={
            // The way out here, and still a Remove, which asks again: a player cannot undo it, and the marker is gone for good.
            <Remove quiet about={aboutOf(target, readied.id)} busy={drop.waiting} busyWords="Dropping it" onRemove={() => drop.send({ t: "actor.effect.remove", target, effectId: readied.id })}>
              Drop it
            </Remove>
          }
          main={
            <Main busy={fire.waiting} busyWords="Marking its Reaction used" onClick={() => fire.send(fireOps({ target, effectId: readied.id, answer }))}>
              It fired: Reaction used
            </Main>
          }
        />
      </Together>
    );
  }

  const submit = () => {
    ready.send(readyOp({ target, answer, trigger, id: actions.newId() }));
    setTrigger("");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Line>
        <span style={{ flex: "1 1 120px", minWidth: 0 }}>
          <TypeAlone
            aria-label="Trigger for the Ready action"
            value={trigger}
            maxLength={MAX_TRIGGER}
            placeholder="If the door opens"
            enterKeyHint="done"
            onChange={(e) => setTrigger(e.target.value)}
          />
        </span>
        <Act submit busy={ready.waiting} busyWords="Readying it">
          Ready
        </Act>
      </Line>
      {leaving.asking ? (
        <div style={{ paddingTop: theme.space(2) }}>
          <LeaveStep leave={leaving} />
        </div>
      ) : null}
    </form>
  );
}
