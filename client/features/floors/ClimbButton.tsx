import { useMemo } from "react";
import { useStore } from "zustand";
import type { Token, Viewer } from "#shared/model.ts";
import { Act } from "../../components/kinds/index.ts";
import { useDelayed } from "../../components/Loading.tsx";
import { Help } from "../../components/Panel.tsx";
import { handFocusWhenFound } from "../../lib/handFocus.ts";
import { useScoped } from "../../state/scope.ts";
import { useKeyHint } from "../../state/shortcuts.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { climbOffer, climbWaiting, climbWaitSlot, sendClimb, type ClimbOffer } from "./climb.ts";
import { CLIMB_ATTR } from "./ids.ts";
import { climbName, climbOffReason, climbTip, climbWords } from "./linkWords.ts";

/**
 * The offer of Go up or Go down for a creature's bar (docs/design/design-v1-floors.md
 * phase 2, 6.1), read on the board's copy of the floor shown, which holds
 * the creature, the ends on its floor and the ground under them.
 */
export function useClimbOffer(token: Token): ClimbOffer | null {
  const role = useRoomView((s) => s.you?.role ?? "player");
  const memberId = useRoomView((s) => s.you?.memberId ?? "");
  const links = useRoomView((s) => s.floorView?.floorLinks);
  const scenes = useRoomView((s) => s.floorView?.scenes);
  const tokens = useRoomView((s) => s.floorView?.tokens);
  const characters = useRoomView((s) => s.floorView?.characters);
  const meta = useRoomView((s) => s.floorView?.meta);
  const encounter = useRoomView((s) => s.floorView?.encounter ?? null);
  const chunks = useRoomView((s) => s.floorView?.buildChunks);
  return useMemo(() => {
    if (!links || !scenes || !tokens || !characters || !meta || !chunks) return null;
    const viewer: Viewer = { role, memberId };
    return climbOffer({ floorLinks: links, scenes, tokens, characters, meta, encounter, buildChunks: chunks }, viewer, token);
  }, [role, memberId, links, scenes, tokens, characters, meta, encounter, chunks, token]);
}

/**
 * Go up or Go down (6.2, 6.4), and Fly up or Fly down through an opening
 * (phase 4, 5) with an arrow for its icon in place of the stairwell: in
 * the bar's passing row with its words, or in the strip as its icon alone:
 * "boxed" in its quick row, "bare" in its header. A press sends the climb
 * through the Room's one wait (climb.ts), shows busy at once and the
 * spinner after the room's usual 200 ms, and takes no second press until
 * the server answers. The device then follows the creature by phase 1's
 * rules, and focus goes to the other way's button where the press left
 * it on this one. Off, it keeps its place dim, with its reason as its
 * description, and says it on a press too, for the strip, which has no
 * room for the note (ClimbNote).
 */
export function ClimbButton(props: { token: Token; offer: ClimbOffer; icon?: "boxed" | "bare" }) {
  const { token, offer } = props;
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const wait = useScoped(climbWaitSlot);
  const waitState = useStore(wait);
  const waiting = useRoomView((s) => climbWaiting(waitState, s.pending));
  const late = useDelayed(waiting);
  // Each way's own row of state/shortcuts.ts CLIMB_SHORTCUTS, named whole so the shortcut table's test finds both.
  const keys = { up: useKeyHint("goUp"), down: useKeyHint("goDown") };
  const key = keys[offer.dir];
  const off = offer.off !== null;
  const other = offer.dir === "up" ? "down" : "up";
  const press = () => {
    if (offer.off !== null) {
      ui.notify(climbOffReason(offer.off, offer.kind));
      return;
    }
    if (!sendClimb({ wait, pending: store.getState().pending, dispatch: actions.dispatch }, token.id, offer.link.id)) return;
    // This button goes once the creature stands on the far end, and the other way's takes its place (13). The strip keeps the form it does not draw mounted and hidden.
    handFocusWhenFound(() => [...document.querySelectorAll<HTMLElement>(`[${CLIMB_ATTR}="${other}"]`)].find((el) => el.checkVisibility({ visibilityProperty: true })) ?? null);
  };
  return (
    // Off, the button itself is deaf, and a press on it still says why.
    <span style={{ display: "flex", minWidth: 0 }} onClick={off ? press : undefined}>
      <Act
        // A new element for each way, so the hand-off finds the other way's button rather than this one renamed.
        key={offer.dir}
        icon={offer.kind !== "opening" ? "stairwell" : offer.dir === "up" ? "arrowUp" : "arrowDown"}
        alone={props.icon}
        busy={late}
        busyWords={offer.dir === "up" ? "Going up" : "Going down"}
        aria-busy={waiting ? true : undefined}
        aria-label={climbName(offer.dir, offer.kind, offer.floor)}
        aria-keyshortcuts={key?.aria}
        why={offer.off !== null ? climbOffReason(offer.off, offer.kind) : undefined}
        title={climbTip(offer.dir, offer.kind, key?.text ?? null, offer.floor)}
        {...{ [CLIMB_ATTR]: offer.dir }}
        onClick={press}
      >
        {climbWords(offer.dir, offer.kind)}
      </Act>
    </span>
  );
}

/** Why Go up or Go down is off, on a dim line under the card's passing row (6.1). The button says the same to a screen reader. */
export function ClimbNote(props: { offer: ClimbOffer | null }) {
  const off = props.offer?.off;
  if (off === undefined || off === null) return null;
  return <Help>{climbOffReason(off, props.offer!.kind)}</Help>;
}
