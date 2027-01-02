import { useEffect, useRef } from "react";
import type { LogEntry } from "#shared/model.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useIsDisplay, useRoomActions, useRoomStore, useRoomUi } from "../../state/view.ts";
import { useStartGroupSave } from "../dice/groupSave/start.ts";
import { usePreview } from "../dm/previewContext.ts";
import { playTrapSound } from "../encounter/alerts.ts";
import { stopNoteSlot } from "../movement/store.ts";
import { lastMoveSlot } from "../tokens/undoMove.ts";
import { dmAlerts, fallAlerts, fallsAfter, linesAfter, newestId, newestMade, playerAlerts, shownAlert, trapMoveWatch, type MoveAnswers, type TrapAlert } from "./alerts.ts";
import { labelsOf } from "../../state/labels.ts";
import { GROUP_SAVE_HELD } from "./rules.ts";
import { trapStart } from "./TrapSaveStart.tsx";

const NO_LINES: readonly LogEntry[] = [];

/**
 * What a trap going off tells this device (docs/design/design-v1-traps.md 4.3).
 * The DM gets a toast and the trap's sound for each new line in the DM's
 * trap log, with Save and damage while its springing waits with a save,
 * damage or conditions, and the Passive Perception hint with Mark found. A
 * player gets one, with its sound, for each players' line that names a
 * creature they play. Sound plays only where this device has it on, and
 * never in a preview, since the DM's own page under it plays it too.
 * A DM's toast for a trap on another scene offers Show, which goes there
 * and toasts again with the creatures' names and the button, since only
 * then does the DM hold the trap, its creatures and its card.
 * A DM also gets one for each new fall card (docs/design/design-v1-floors.md
 * phase 4, 4.4), with Show where its floor is not the one shown.
 * And once the server's answer to a player's move shows a trap stopped it
 * or told its players, the token bar's Undo move and the stopped walk's
 * Teleport here go, since the server would refuse them now.
 *
 * Lines already there when the room opens are history, never toasts. A
 * table display shows the log and toasts nothing.
 */
export function useTrapAlerts(): void {
  const store = useRoomStore();
  const ui = useRoomUi();
  const actions = useRoomActions();
  const scope = useRoomScope();
  const display = useIsDisplay();
  const preview = usePreview() !== null;
  // In a ref, so a scene switch, which makes a new start, never resubscribes and forgets the moves being watched.
  const starter = useStartGroupSave();
  const start = useRef(starter);
  start.current = starter;
  useEffect(() => {
    // Save and damage from the toast: the springing as the room holds it at the tap, which another DM device may have settled.
    const saveAction = (a: TrapAlert) => {
      const trap = a.trapId ? store.getState().view?.traps[a.trapId] : undefined;
      const rig = trap?.rig;
      // The hint never marks anything found by itself: the DM does, from its toast.
      if (a.notice) return trap && !trap.found ? { label: "Mark found", of: trap.id, run: () => void actions.dispatch({ t: "trap.update", trapId: trap.id, patch: { found: true } }) } : undefined;
      if (!trap || !rig || !rig.due?.some((d) => d.id === a.due) || (!rig.save && !rig.damage && !rig.conditions)) return undefined;
      return {
        label: rig.save || rig.damage ? "Save and damage" : "Apply",
        of: `${trap.id} ${a.due}`,
        run: () => {
          const now = store.getState().view?.traps[trap.id];
          const due = now?.rig?.due?.find((d) => d.id === a.due);
          if (!now || !due) ui.notify("It was settled meanwhile.", "info");
          else if (!start.current(trapStart(now, due))) ui.notify(GROUP_SAVE_HELD, "info");
        },
      };
    };
    if (display) return;
    // The line a Show is taking the DM to, toasted again once the view holds its scene.
    let showing: { sceneId: string; line: string } | null = null;
    let viewed: string | null = null;
    const shown = (to: { sceneId: string; line: string }) => {
      const now = store.getState();
      const line = (now.confirmed ?? now.view)?.trapLog?.find((e) => e.id === to.line);
      const a = line && now.view ? shownAlert(line, now.view, now.sceneId, labelsOf(now)) : null;
      if (a) ui.notify(a.text, "info", undefined, saveAction(a), true);
    };
    const show = (to: { sceneId: string; line: string }) => ({
      label: "Show",
      run: () => {
        if (store.getState().sceneId === to.sceneId) return shown(to);
        showing = to;
        // For the DM alone: the players may not know the trap, or that anything stepped on it.
        actions.switchScene(to.sceneId);
      },
    });
    let seenLog: string | null = null;
    let seenSeen: string | null = null;
    let seenMade = -1;
    let moves: ((now: MoveAnswers) => void) | null = null;
    const update = () => {
      const now = store.getState();
      const view = now.view;
      const you = now.you;
      if (!view || !you) return;
      if (now.sceneId !== viewed) {
        viewed = now.sceneId;
        // Another scene coming in first means the DM went elsewhere, so the Show is dropped.
        if (showing && showing.sceneId === viewed) shown(showing);
        showing = null;
      }
      // The lines the server holds, never a prediction: the DM's own walk replays its trap step here, and its line may come back under another id.
      const held = now.confirmed ?? view;
      const trapLog = held.trapLog ?? NO_LINES;
      const trapSeen = held.trapSeen ?? NO_LINES;
      if (!moves) {
        seenLog = newestId(trapLog);
        seenSeen = newestId(trapSeen);
        seenMade = newestMade(held.falls);
        moves = trapMoveWatch(now, scope.get(lastMoveSlot), scope.get(stopNoteSlot));
        return;
      }
      const freshLog = linesAfter(trapLog, seenLog);
      const freshSeen = linesAfter(trapSeen, seenSeen);
      if (freshLog.length > 0) seenLog = newestId(trapLog);
      if (freshSeen.length > 0) seenSeen = newestId(trapSeen);
      const alerts = you.role === "dm" ? dmAlerts(freshLog, view, now.sceneId, labelsOf(now)) : playerAlerts(freshSeen, view, { memberId: you.memberId, role: you.role }, labelsOf(now));
      for (const a of alerts) {
        const action = you.role !== "dm" ? undefined : a.show ? show(a.show) : saveAction(a);
        // Each is a line of the trap log, the DM's or the players', which the Log shows too.
        ui.notify(a.text, "info", undefined, action, true);
        if (a.sound && !preview) playTrapSound(a.sound);
      }
      if (you.role === "dm") {
        // A card an undo brought back keeps its old `made`, so only a fall since the last toast is new.
        const fell = fallsAfter(held.falls, seenMade);
        seenMade = Math.max(seenMade, newestMade(held.falls));
        for (const a of fallAlerts(fell, view, now.sceneId, labelsOf(now))) {
          const to = a.show;
          ui.notify(a.text, "info", undefined, to ? { label: "Show", run: () => actions.switchScene(to.sceneId, to.tokenIds) } : undefined);
        }
      }
      if (you.role === "player") moves(now);
    };
    update();
    return store.subscribe(update);
  }, [store, ui, actions, scope, display, preview]);
}

/**
 * The alerts as one of the board's controllers (features/layers.ts
 * CONTROLLERS): mounted once outside both drawing trees, so a springing
 * toasts and sounds once whichever view shows (docs/design/design-v1-isometric-view.md 5.1).
 */
export function TrapAlerts(): null {
  useTrapAlerts();
  return null;
}
