import { ReloadButton } from "../../components/LoadBoundary.tsx";
import { LoadFailed } from "../../components/LoadFailed.tsx";
import { Notice } from "../../components/Notice.tsx";
import { rememberReopen, type Reopen } from "../../lib/reopen.ts";
import { useRoomView } from "../../state/view.ts";

/**
 * What a part says when the SRD's monsters did not load (shared/srd/monsters.ts):
 * "The monster list did not load. Reload to try again." and the reload,
 * which waits for the queued edits and the connection first
 * (components/LoadBoundary.tsx ReloadButton), and opens `reopen` again on
 * the other side. Never a Retry: the list is a module, and Chrome keeps a
 * module that failed to load for the life of the page and never fetches it
 * again. `inline` is the one line of a load that failed beside what still
 * works (components/LoadFailed.tsx), in the token bar or a section.
 * Without it the failure stands in the place of a whole list, such as the
 * SRD monster list, as a danger notice.
 */
export function SrdLoadFailed(props: { what: string; reopen?: Reopen; inline?: boolean }) {
  const roomId = useRoomView((s) => s.roomId);
  const pending = useRoomView((s) => s.pending.length);
  const connection = useRoomView((s) => s.connection);
  const viewingAs = useRoomView((s) => s.viewingAs === true);
  const text = `${props.what} did not load. Reload to try again.`;
  const reload = <ReloadButton pending={pending} connection={connection} viewingAs={viewingAs} beforeReload={props.reopen ? () => rememberReopen(roomId, props.reopen!) : undefined} />;
  if (props.inline) return <LoadFailed reload={reload}>{text}</LoadFailed>;
  return (
    <Notice tone="danger" role="alert" action={reload}>
      {text}
    </Notice>
  );
}
