import { Suspense } from "react";
import { EndsWith } from "../components/kinds/index.ts";
import { LoadBoundary, LoadFailureNotice, type FallbackProps } from "../components/LoadBoundary.tsx";
import { Loading } from "../components/Loading.tsx";
import { PanelGuideLink } from "../features/guide/GuideLink.tsx";
import { PanelHeaderHost, PanelHere, panelById, type PanelClose, type PanelHeader } from "../features/panels.ts";
import { rememberReopen, type Reopen } from "../lib/reopen.ts";
import { panelDraftsSlot } from "../lib/drafts.ts";
import { DraftScope } from "../lib/sheetSwipe.ts";
import { useRoomReload } from "../state/roomReload.ts";
import { useScoped } from "../state/scope.ts";
import { useRoomHereIfAny, useRoomView } from "../state/view.ts";

/**
 * The body of one panel from the registry in client/features/panels.ts.
 * Each panel's code loads the first time it opens (design section 14.1).
 * A load that fails, offline or after a redeploy, shows a notice in the
 * panel and leaves the rest of the room running.
 *
 * `onHeader` hears the subpage the panel names (usePanelHeader), such as
 * Members inside Menu, so the sheet or side panel around it can title its
 * header with it and put "Back to Menu" there.
 *
 * What its forms hold is kept by panel (lib/drafts.ts PanelDrafts), so
 * whatever closes it or puts another in its place hears of it.
 *
 * A panel the DM guide covers ends, for the DM, in a link to its section,
 * over the panel's Foot where it has one.
 *
 * Until the room is there the panel says that it loads, with its code on
 * the way behind it. A page that reloaded has the panel it had open from
 * its first frame, and over a slow line the Journal would say that it has
 * no pages.
 */
export function PanelBody(props: { id: string; shown: boolean; selectedTokenId: string | null; close: PanelClose; onHeader?(header: PanelHeader | null): void }) {
  const dm = useRoomView((s) => s.you?.role === "dm");
  const drafts = useScoped(panelDraftsSlot).of(props.id);
  const def = panelById(props.id);
  const here = useRoomHereIfAny();
  if (!def) return null;
  const Component = def.Component;
  const panel = (
    // Keyed by panel, so a panel that failed does not keep its notice when another one opens.
    <LoadBoundary key={props.id} fallback={(f) => <RoomLoadNotice {...f} subject="This panel" reopen={{ panel: props.id }} />}>
      <Suspense fallback={<Loading text="Loading…" />}>
        <PanelHere id={props.id} shown={props.shown}>
          <EndsWith end={dm && def.guide ? <PanelGuideLink section={def.guide} panel={def.title} /> : null}>
            <Component selectedTokenId={props.selectedTokenId} close={props.close} shown={props.shown} />
          </EndsWith>
        </PanelHere>
      </Suspense>
    </LoadBoundary>
  );
  const body = here ? (
    panel
  ) : (
    <>
      <Loading text="Loading…" />
      <div hidden>{panel}</div>
    </>
  );
  return <DraftScope value={drafts}>{props.onHeader ? <PanelHeaderHost onHeader={props.onHeader}>{body}</PanelHeaderHost> : body}</DraftScope>;
}

/**
 * A load failure inside the room, where a reload must first wait for the
 * queued edits, and then opens the same panel or tool again.
 */
export function RoomLoadNotice(props: FallbackProps & { subject: string; verb?: "open" | "load"; compact?: boolean; line?: boolean; reopen: Reopen }) {
  const { reopen, ...rest } = props;
  const roomId = useRoomView((s) => s.roomId);
  const room = useRoomReload();
  return <LoadFailureNotice {...rest} {...room} beforeReload={() => rememberReopen(roomId, reopen)} />;
}
