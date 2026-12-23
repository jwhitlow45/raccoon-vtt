import { useMemo } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Member, RoomState, Token } from "#shared/model.ts";
import { Act } from "../../components/kinds/index.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { tokenOwnerIds } from "../tokens/access.ts";

/*
 * View as a player from wherever the DM stands (D-261027-09): the DM
 * panel's picker, the dots of a token's card, and the person beside each
 * player in its panel's Owners group. The DM panel and the DM's menu open the
 * party's view and the TV's here too. Every entry opens the one preview this
 * Room holds (PlayerPreview.tsx ViewAsHost), so two entries can never stack two previews, and
 * each names the control focus returns to when the preview ends.
 */

/** The control that opened a preview, which takes focus back on Exit: a list's own button, not the list item, which has gone by then. */
type Opener = { returnFocus: HTMLElement | null };

/** Whose view the preview shows: one player's, what every player sees, or what a table display shows (docs/design/design-v1-audience-previews.md 2). */
export type ViewAsTarget =
  | ({
      kind: "member";
      memberId: string;
      /** The name to show until the room's copy of the member is read, and after the member left. */
      name: string;
    } & Opener)
  | ({ kind: "party" } & Opener)
  | ({ kind: "tv" } & Opener);

export type ViewAs = {
  readonly store: StoreApi<{ target: ViewAsTarget | null }>;
  /** Opens the preview, unless one is open: the first stays, with the control it returns focus to. */
  open(target: ViewAsTarget): void;
  exit(): void;
};

export function createViewAs(): ViewAs {
  const store = createStore<{ target: ViewAsTarget | null }>(() => ({ target: null }));
  return {
    store,
    open(target) {
      if (store.getState().target === null) store.setState({ target });
    },
    exit() {
      store.setState({ target: null });
    },
  };
}

export const viewAsSlot = scopeSlot(createViewAs);

/**
 * The players the DM may view a token as: its owners, directly or through
 * its character, as the Owners group counts them, and for a companion
 * whoever plays its character. The server keeps a companion's owners in
 * step with its character's, and reading the character too covers a copy
 * caught between the two. The DM is never one, so a monster or NPC only the
 * DM controls gets none.
 */
export function viewAsPlayers(view: Pick<RoomState, "characters" | "members"> | null | undefined, token: Pick<Token, "ownerIds" | "actor" | "companion">): Member[] {
  if (!view) return [];
  const ids = new Set(tokenOwnerIds(view, token));
  const keeper = token.companion ? view.characters[token.companion.of] : undefined;
  for (const id of keeper?.ownerIds ?? []) ids.add(id);
  return [...ids]
    .map((id) => view.members[id])
    .filter((m): m is Member => m !== undefined && m.kind === "player")
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The players a token's View as offers this viewer: none for a player, or in a preview, which reads as a player. */
export function useTokenPlayers(token: Pick<Token, "ownerIds" | "actor" | "companion">): Member[] {
  const dm = useRoomView((s) => s.you?.role === "dm");
  const members = useRoomView((s) => s.view?.members);
  const characters = useRoomView((s) => s.view?.characters);
  return useMemo(() => (dm && members && characters ? viewAsPlayers({ members, characters }, token) : []), [dm, members, characters, token]);
}

/** The person beside a player in a token's Owners group: one tap to that player's view. */
export function ViewAsEye(props: { player: Pick<Member, "id" | "name"> }) {
  const viewAs = useScoped(viewAsSlot);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const { player } = props;
  if (!dm) return null;
  return (
    <Act alone="bare" icon="person" data-rvtt-action={`view-as:${player.id}`} onClick={(e) => viewAs.open({ kind: "member", memberId: player.id, name: player.name, returnFocus: e.currentTarget })}>
      {`View as ${player.name}`}
    </Act>
  );
}
