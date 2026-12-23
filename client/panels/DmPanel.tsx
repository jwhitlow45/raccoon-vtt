import { Empty } from "../components/Empty.tsx";
import { PlayerLinkSection } from "../features/dm/Access.tsx";
import { JoinRequestsSection, useAnsweredRequests, useJoinRequestsShown } from "../features/dm/JoinRequests.tsx";
import { TableDisplaySection } from "../features/dm/TableDisplay.tsx";
import { ViewControls } from "../features/dm/ViewControls.tsx";
import { HandoutsSection } from "../features/handouts/HandoutsSection.tsx";
import { HiddenHere, Module } from "../features/modules/Gate.tsx";
import type { PanelProps } from "../features/panels.ts";
import { dmPanelFoldsSlot, useFolds } from "../lib/folds.ts";
import { useRoomView } from "../state/view.ts";

/**
 * The DM's table tools, used during play, most used first
 * (docs/design/design-v1-layout-hierarchy.md M4): join requests while any
 * waits (design-v1-join-requests.md 2.3), handouts, the players' screens,
 * the checks on what players see, then the player link for a latecomer and
 * the table display, set up once. Every action here opens something or
 * acts on the side, so none is a primary button.
 *
 * Each section after Join requests is a group that folds
 * (docs/design/design-v1-panel-groups.md 6.2): Handouts and Players' screens
 * are used in play and start open, the other three are setup and start
 * folded on a phone. Join requests never folds, since someone is waiting.
 *
 * Table display hidden on this device takes its section, and the panel's
 * foot holds its way back (docs/design/design-v1-features.md 6, the dmPanel
 * home).
 */
export default function DmPanel(_props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const fold = useFolds(dmPanelFoldsSlot);
  // The panel's first group draws no line under its header: Join requests while it shows, else Handouts.
  const answered = useAnsweredRequests();
  const requests = useJoinRequestsShown(answered);
  if (role !== "dm") return <Empty>Only the DM has these tools.</Empty>;
  return (
    <div style={{ display: "grid" }}>
      {/* First while a request waits, since it is the one thing here a person is waiting on. */}
      <JoinRequestsSection answered={answered} />
      <HandoutsSection fold={fold("handouts")} divider={requests} />
      <ViewControls screens={fold("screens")} check={fold("check")} />
      <PlayerLinkSection fold={fold("link")} />
      <Module id="tableDisplay">
        <TableDisplaySection fold={fold("display")} />
      </Module>
      <HiddenHere home="dmPanel" />
    </div>
  );
}
