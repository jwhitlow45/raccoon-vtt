import { Suspense, type ReactNode } from "react";
import { LoadBoundary } from "../../components/LoadBoundary.tsx";
import { Loading } from "../../components/Loading.tsx";
import { theme } from "../../lib/theme.ts";
import { useFrameLane } from "../../pages/fold.ts";
import { RoomLoadNotice } from "../../panels/Panels.tsx";
import type { PanePlacement } from "./labelEdit.ts";
import { labelPaneFrame, PANE_HEIGHT_UNMEASURED } from "./labelPaneFrame.ts";

/**
 * A map pane as its host draws it (a label's, stairs', wing's, pin's, light's
 * or trap's). While the pane's code downloads, and if it fails to, the shared
 * notices take the box the pane will appear in (`place`), and `what` names
 * the pane in them, such as "light editor".
 *
 * As a card a notice keeps out of the fight's alerts as the pane does,
 * publishing its place (pages/fold.ts useFrameLane). Otherwise, where the
 * lane leaves no room beside it, the column's full cards would cover the
 * notice and its retry. `close` is the host's own close, which the column's
 * summary row runs, as it runs the pane's. `tool` is the one to take up again
 * after the page's own reload for a failed download.
 */
export function MapPaneHost(props: { what: string; place: PanePlacement; tool: string; close(): void; children: ReactNode }) {
  const { what, place, close } = props;
  return (
    <LoadBoundary
      fallback={(f) => (
        <FailedFrame place={place} close={close}>
          <RoomLoadNotice {...f} subject={`The ${what}`} verb="load" compact reopen={{ tool: props.tool }} />
        </FailedFrame>
      )}
    >
      <Suspense fallback={<LoadingFrame text={`Loading the ${what}…`} place={place} close={close} />}>{props.children}</Suspense>
    </LoadBoundary>
  );
}

function LoadingFrame(props: { text: string; place: PanePlacement; close(): void }) {
  useFrameLane(props.place, PANE_HEIGHT_UNMEASURED, props.close);
  // Even padding: the pane's slight top padding is for its header, which a loading notice does not have.
  return <Loading text={props.text} style={{ ...labelPaneFrame(props.place), padding: theme.space(3) }} />;
}

function FailedFrame(props: { place: PanePlacement; close(): void; children: ReactNode }) {
  useFrameLane(props.place, PANE_HEIGHT_UNMEASURED, props.close);
  return <div style={{ ...labelPaneFrame(props.place), padding: theme.space(3), color: theme.color.text }}>{props.children}</div>;
}
