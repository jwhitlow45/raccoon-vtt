import { useEffect, useRef, useState } from "react";
import type { LogEntry } from "#shared/model.ts";
import { usePanelHere, type PanelProps } from "../panels.ts";
import { useLogNames } from "../log/names.ts";
import { scrollBox, startInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { panelIsOpen } from "../../lib/folds.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { effectiveZoom, layoutWidth } from "../device/layout.ts";
import { diceFoldsSlot, useDiceFolds } from "./diceFolds.ts";
import { RecentRolls } from "./RecentRolls.tsx";
import { RollOptions, useOptionsEndOnGroup } from "./RollOptions.tsx";
import { linePinned } from "./chipsRoom.ts";
import { ROLL_ROOM, useEmptyLine } from "./resultSpace.ts";
import { LAST_LINE_PX, LastResult, Roller } from "./Roller.tsx";
import { useDicePanel } from "./useDicePanel.ts";
import { GroupSave, OpenGroupSave } from "./groupSave/GroupSave.tsx";
import { groupSavePanel, useRestoreGroupSave } from "./groupSave/start.ts";
import { useAreaCatch } from "../areas/caught.ts";
import { useFeaturesHere } from "../modules/Gate.tsx";
import { useGroupSave, useGroupSaveStore } from "./groupSave/store.ts";
import { recentRolls } from "./logic.ts";
import { kindsIn } from "./throw/layout.ts";
import { ThrowHostContext, useThrowSurface } from "./throw/useThrows.ts";

/** The dice of the newest rolls in Recent rolls, whose kinds the warm-up draws first. */
function recentKinds(log: readonly LogEntry[]) {
  return kindsIn(recentRolls(log).slice(0, 8).flatMap((row) => (row.kind === "dice" ? row.rolls : row.kind === "answer" && row.line.dice ? [row.line.dice] : [])));
}

/**
 * The panel's part in a throw (docs/design/design-v1-roll-animation.md 3.5):
 * it is a rolling surface's host, the one a Dice panel origin with no host
 * names, and its trays draw only its own throws. Its pane's size keeps a
 * baseline as a stat block's panel's does
 * (docs/design/design-v1-token-roll-header.md 4.3), which here changes
 * nothing, since the panel never resizes its own pane. Its rolls are never
 * held: its tray attaches in the sticky line's layout effect, and that
 * decides a first roll that waited for it.
 */
function useThrowPanel() {
  const log = useRoomView((s) => s.view?.log);
  const logRef = useRef(log);
  logRef.current = log;
  return useThrowSurface("dice", () => recentKinds(logRef.current ?? []));
}

/**
 * Brings a Recent rolls row into view as scrollIntoView's "nearest" would,
 * moving only the panel's own scroller, with the row's head clear of the
 * sticky line: a row above the view, or taller than the room under the
 * line, starts right under it, and one below shows its foot. The line's
 * height is measured, since at 130% it is a fraction of a pixel more than
 * any fixed margin (docs/design/design-v1-dice.md 8.3, LP7-DICE-5).
 */
function revealUnderLine(row: HTMLElement, line: HTMLElement | null): void {
  const node = row as unknown as Parameters<typeof scrollBox>[0];
  const box = scrollBox(node);
  if (!box) return;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const r = row.getBoundingClientRect();
  // Once stuck, the line covers this much of the scroller's head: it takes back the pane's top padding.
  const covered = line && linePinned(line) ? line.getBoundingClientRect().height / zoom : 0;
  const top = (r.top - b.top) / zoom;
  const bottom = (r.bottom - b.top) / zoom;
  if (top < covered || bottom - top > box.clientHeight - covered) startInScrollBox(node, covered);
  else if (bottom > box.clientHeight) box.scrollTop += bottom - box.clientHeight;
}

/**
 * An area's group save shown in Dice, as it is while Areas hides on this
 * device (docs/design/design-v1-features.md 4 and 8, D-261127-305): its
 * rows still follow the area's caught creatures until the roll, as in the
 * Areas panel. Apart from the panel, so only a page that needs the live
 * tokens draws again as they move.
 */
function AreaGroupSave(props: { onBack(): void }) {
  const caught = useAreaCatch();
  return <GroupSave parent="Dice" onBack={props.onBack} {...(caught ? { areaIds: caught.caught } : {})} />;
}

/**
 * The Dice panel (docs/design/design-v1-dice.md 8), for everyone: the newest
 * panel roll stuck at the top, or the line it will stand in, the formula field with its quick dice and
 * one-roll choices, a creature's roll options, then Recent rolls. Every
 * roll happens on the server, so the panel only sends and shows.
 */
export default function DicePanel(props: PanelProps) {
  const me = useRoomView((s) => s.you?.memberId ?? "");
  const names = useLogNames();
  const scenes = useRoomView((s) => s.view?.scenes);
  const viewing = useRoomView((s) => s.sceneId);
  const panel = useDicePanel();
  const ui = useRoomUi();
  const here = usePanelHere();
  const role = useRoomView((s) => s.you?.role ?? null);
  const groupStore = useGroupSaveStore();
  const group = useGroupSave((s) => s.page);
  const groupShown = useGroupSave((s) => s.shownIn === "dice");
  const features = useFeaturesHere();
  const { host, props: throwPanel } = useThrowPanel();
  useRestoreGroupSave();
  // The line a tap on the sticky result opened, unfolded in Recent rolls and scrolled into view.
  const [open, setOpen] = useState<string | null>(null);
  const folds = useDiceFolds();
  /*
   * A tap on the sticky line opens a folded Recent rolls for the page,
   * writing nothing (docs/design/design-v1-dice-pass.md 6.4), and its row comes
   * into view once it has rendered. The opening reaches the folds a render
   * later, so the scroll waits for the commit that has Recent rolls open.
   * Each tap counts anew, so a second tap after the viewer folds the list
   * again opens it and scrolls once more.
   */
  const reveal = useRef<string | null>(null);
  const [asked, setAsked] = useState(0);
  const show = (lineId: string) => {
    setOpen(lineId);
    folds.store.open("recent");
    reveal.current = lineId;
    setAsked((n) => n + 1);
  };
  const recentOpen = folds.folds.recent;
  useEndRevealsOnClose();
  const root = throwPanel.ref;
  const emptyLine = useEmptyLine(root, LAST_LINE_PX);
  useEffect(() => {
    const lineId = reveal.current;
    if (lineId === null || !recentOpen) return;
    reveal.current = null;
    const row = root.current?.querySelector<HTMLElement>(`[data-roll-row~="${CSS.escape(lineId)}"]`);
    if (row) revealUnderLine(row, root.current?.querySelector<HTMLElement>("[data-dice-last]") ?? null);
  }, [asked, recentOpen, root]);
  // Recent rolls follows the options' last group with no gap, as the groups follow each other (6.1).
  const joined = useOptionsEndOnGroup();
  if (groupShown && group) {
    return (
      // The page shows its own results, and its rolls never become the panel's last roll, so the sticky line would only take room.
      // A plain box: the sheet or the tab around it already names the panel "Dice", and a second region of that name is heard twice.
      // As tall as its pane, so the save's own foot reaches the pane's.
      <div {...throwPanel} style={{ display: "flex", flexDirection: "column", minHeight: "100%", gap: theme.space(2) }}>
        {group.source.kind === "area" ? <AreaGroupSave onBack={() => groupStore.setState({ shownIn: null })} /> : <GroupSave parent="Dice" onBack={() => groupStore.setState({ shownIn: null })} />}
      </div>
    );
  }
  return (
    // One column no wider than the pane: an auto column grows to its widest row's content, so one long roll would widen the whole panel past the screen.
    // A plain box, as above: the sheet or the tab names the panel.
    // The first row is the newest roll's room, which its box shares with the rolls before it (resultSpace.ts).
    <div {...throwPanel} data-dice-panel="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: `var(${ROLL_ROOM}, auto)`, gap: theme.space(2) }}>
      <ThrowHostContext.Provider value={host}>
        <LastResult onOpen={show} empty={emptyLine} />
      </ThrowHostContext.Provider>
      <Roller />
      {/* The roller and what it rolls for part by the panel's section line, 16 px each side, the grid's gap and this margin making the 16 above (docs/design/design-v1-dice-pass.md 7.1). */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), marginTop: theme.space(2), paddingTop: theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
        {group && role === "dm" ? (
          <OpenGroupSave
            page={group}
            tokens={names.tokens}
            scenes={scenes}
            viewing={viewing}
            onOpen={() => {
              // An area's page reads its creatures from the area, which the Areas panel holds. With two panels it opens beside this one (docs/design/design-v1-split-panel.md 5.1). While Areas hides here it opens in place.
              const panel = groupSavePanel(group.source, features.role, features.choices);
              groupStore.setState({ shownIn: panel, asking: null });
              if (panel === "areas") ui.openPanel("areas", here ? { from: here } : undefined);
            }}
          />
        ) : null}
        <RollOptions {...props} />
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", marginTop: joined ? -theme.space(2) : 0 }}>
          <RecentRolls names={names} me={me} open={open} again={panel.again} />
        </div>
      </div>
    </div>
  );
}

/**
 * The panel going from open to closed folds again what a route revealed
 * on its way (diceFolds.ts reveal), as Room does for the panels whose folds
 * live in lib/folds.ts. The panel draws exactly while it is open, so this
 * runs as it leaves, unless it is still open, as when a turn across 900 px
 * remounts it in the other tree.
 */
function useEndRevealsOnClose(): void {
  const scope = useRoomScope();
  const store = useRoomStore();
  useEffect(
    () => () => {
      if (!panelIsOpen(store.getState().local, "dice", layoutWidth() >= theme.layout.wideMinWidth)) scope.get(diceFoldsSlot).endReveals();
    },
    [scope, store],
  );
}
