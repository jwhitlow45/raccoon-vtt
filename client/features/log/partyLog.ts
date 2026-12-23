import { usePreview } from "../dm/previewContext.ts";

/**
 * What View as the party says in the place of a list the log feeds, or null
 * on every other page. That view is no member's, so the server sends it no
 * line (docs/design/design-v1-audience-previews.md 3), while the players
 * themselves do read `what` there. The list's own words for having nothing
 * would tell the DM that they don't.
 */
export function usePartyLog(what: string): string | null {
  return usePreview()?.kind === "party" ? `Players read ${what} here. The party's view has no log, so view as a player to see them.` : null;
}
