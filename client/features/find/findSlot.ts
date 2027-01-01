import { scopeSlot } from "../../state/scope.ts";

/**
 * The token Find my token found last, one for the Room: the top bar's
 * button, the name menu's item and the search's row go through one cycle of
 * the player's tokens. Held by each, a menu that closes with its pick would
 * find the first token every time.
 */
export const findSlot = scopeSlot(() => ({ lastId: null as string | null }));
