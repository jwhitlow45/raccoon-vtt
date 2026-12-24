import { useMemo, useState } from "react";
import { handoutPages } from "#shared/handouts.ts";
import type { Handout } from "#shared/model.ts";
import { GoRow, Part } from "../components/kinds/index.ts";
import { closedSlot, openHandout } from "../features/handouts/closed.ts";
import { pageCountText } from "../features/handouts/handouts.ts";
import { LibraryGrid } from "../features/images/LibraryGrid.tsx";
import type { PanelProps } from "../features/panels.ts";
import { recordId, useRouteRequest } from "../features/search/route.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { useAssets, useRoomView } from "../state/view.ts";

/**
 * The room's image library: the image picker's Library grid, to look at
 * only, so each role sees what the picker offers it (design 11.2): a
 * player their own uploads and the token images in their view, the DM
 * every one. Images are added and used from the picker, which the empty
 * library says. Starter picks fold apart after the room's own images
 * (docs/design/design-v1-starter-art.md 5). For a player the panel also lists the handouts the DM is
 * showing them, so one closed by mistake can be opened again (features
 * section 16).
 */
export default function LibraryPanel(_props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const roomId = useRoomView((s) => s.roomId);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(6) }}>
      {role === "player" ? <ShowingHandouts /> : null}
      <LibraryGrid
        roomId={roomId}
        empty="No images yet. Add one with the image picker of a token or a character."
        hint="Images are added with the image picker of a token or a character."
      />
    </div>
  );
}

function ShowingHandouts() {
  const handouts = useRoomView((s) => s.view?.handouts);
  const assets = useAssets();
  const closedStore = useScoped(closedSlot);
  const showing = useMemo(
    () => Object.values(handouts ?? {}).filter((h): h is Handout => h !== undefined).sort((a, b) => (a.shownAt < b.shownAt ? 1 : -1)),
    [handouts],
  );
  /*
   * The row opens the handout's own popup, with its
   * Download, at the page it was left on (the project owner, 2026-10-16).
   * The popup opens over the Library, which stays open under it, so closing
   * the popup comes back to the Library with focus on what opened it. It
   * closed the panel before, and a phone lost the Library at every look.
   */
  const reopen = (h: Handout) => openHandout(closedStore, h);
  // The room search's route to a handout (features/search/route.ts) lands on its row, which it presses: until the next route, that row holds the anchor.
  const [routed, setRouted] = useState<string | null>(null);
  useRouteRequest("library", (request) => setRouted(recordId("handout", request.page)));
  if (showing.length === 0) return null;
  return (
    <Part title="Handouts from the DM">
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(1) }}>
        {showing.map((h) => (
          <li key={h.id}>
            <GoRow
              index
              detail={pagesDetail(h)}
              leading={<img src={assets.url(h.assetId, "thumb")} alt="" width={48} height={48} style={{ display: "block", objectFit: "cover", borderRadius: theme.radius.sm, background: theme.color.bg }} />}
              search={routed === h.id ? "library.handout.open" : undefined}
              onClick={() => reopen(h)}
            >
              {h.title}
            </GoRow>
          </li>
        ))}
      </ul>
    </Part>
  );
}

/** "12 pages" under a handout of two or more pages (docs/design/design-v1-pdf-handouts.md 5.9). One image says nothing more, as before. */
function pagesDetail(h: Handout): string | undefined {
  const count = handoutPages(h).length;
  return count > 1 ? pageCountText(count) : undefined;
}
