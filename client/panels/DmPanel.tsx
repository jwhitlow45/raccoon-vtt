import { useRef } from "react";
import { Empty } from "../components/Empty.tsx";
import { Parts } from "../components/kinds/index.ts";
import { usePressGuard } from "../components/rowsInPlace.ts";
import { PlayerLinkSection } from "../features/dm/Access.tsx";
import { JoinRequestsSection, useAnsweredRequests, useJoinRequestsShown } from "../features/dm/JoinRequests.tsx";
import { TableDisplaySection } from "../features/dm/TableDisplay.tsx";
import { PreviewSection, TableNow } from "../features/dm/ViewControls.tsx";
import { HandoutsSection } from "../features/handouts/HandoutsSection.tsx";
import { HiddenHere, Module } from "../features/modules/Gate.tsx";
import type { PanelProps } from "../features/panels.ts";
import { dmPanelFoldsSlot, useFolds } from "../lib/folds.ts";
import { useRoomView } from "../state/view.ts";

/**
 * The DM's table tools, used during play, most used first
 * (docs/design/design-v1-layout-hierarchy.md M4): join requests while any
 * waits (design-v1-join-requests.md 2.3), what the DM does to the players'
 * screens, and the handouts. Then what is set up once or looked at once in a
 * while, each part folded behind its header: the checks on what players see,
 * the player link for a latecomer and the table display. Every action here
 * opens something or acts on the side, so none is a Main.
 *
 * Table display hidden on this device takes its part, and the panel's foot
 * holds its way back (docs/design/design-v1-features.md 6, the dmPanel
 * home).
 */
export default function DmPanel(_props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const fold = useFolds(dmPanelFoldsSlot);
  const answered = useAnsweredRequests();
  const requests = useJoinRequestsShown(answered);
  const showButton = useRef<HTMLButtonElement>(null);
  // Someone asking to join comes in over all of it, at any moment.
  const guard = usePressGuard([requests ? "requests" : "none"]);
  if (role !== "dm") return <Empty>Only the DM has these tools.</Empty>;
  return (
    <Parts>
      {/* First while a request waits, since it is the one thing here a person is waiting on. */}
      <JoinRequestsSection answered={answered} />
      <div {...guard}>
        <Parts>
          <TableNow showButton={showButton} />
          <HandoutsSection showButton={showButton} />
          <div>
            <PreviewSection fold={fold("check")} />
            <PlayerLinkSection fold={fold("link")} search={{ line: "dm.link", show: "dm.link.show" }} />
            <Module id="tableDisplay">
              <TableDisplaySection fold={fold("display")} />
            </Module>
          </div>
          <HiddenHere home="dmPanel" />
        </Parts>
      </div>
    </Parts>
  );
}
