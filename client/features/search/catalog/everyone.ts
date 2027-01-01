import { itemsOf, youMenuSections, type ChipItem } from "../../../pages/chipMenus.ts";
import { CHIP_WORDS } from "../../../pages/chipWords.ts";
import { DEVICE_ENTRIES } from "../../device/search.ts";
import { DICE_ENTRIES } from "../../dice/search.ts";
import { STARTS } from "../../guide/docs.ts";
import { docRow } from "../../guide/search.ts";
import { LOG_ENTRIES } from "../../log/search.ts";
import { findable } from "../../find/findToken.ts";
import { FEATURES_ENTRIES, showEntries } from "../../modules/search.ts";
import { CREATURE_FIELDS } from "../../tokens/search.ts";
import { SUGGEST } from "../index.ts";
import type { SearchRoute } from "../entry.ts";
import type { Catalog, CatalogEntry, SearchContext } from "./types.ts";
import { action, page, type Place } from "./write.ts";

/**
 * What both roles' searches find beyond the panels, keys and the room's own
 * things (docs/design/design-v1-qol.md 5, What keeps it current): Menu's
 * pages, This device and its Features, your own color in Members, the Dice panel, the Log's
 * Chat, the fields and groups of a creature's panel and page, and a player's
 * You menu items and guide. Initiative's rows are a DM's: a player's Initiative holds
 * their own creatures to add and This device's Turn sound, found in This
 * device. It ships in the room's chunk, so it holds nothing only a DM may
 * know: the DM's entries live in catalog/dm.ts.
 */

const MENU = (pageId: string, icon: Place["icon"]): Place => ({ panel: "menu", page: pageId, where: "Menu", icon });
const MEMBERS: Place = { panel: "menu", page: "members", where: "Menu · Members", icon: "group" };

/**
 * What an item of the You menu is found by, and the panel control that does
 * the same: no panel finds a token. Null for one the search leaves out.
 */
function youRow(kind: ChipItem["kind"]): (Pick<CatalogEntry, "names" | "icon" | "suggest"> & { twin: SearchRoute | null }) | null {
  if (kind === "findMine") return { names: ["my token", "where am i"], icon: "findMine", twin: null };
  if (kind === "xcard") return { names: ["safety tool"], icon: "about", suggest: SUGGEST.xCard, twin: { panel: "menu", anchor: "menu.xcard" } };
  return null;
}

/**
 * A player's You menu as rows (design-v1-qol.md 4, C7 and 6): Find my token
 * while there is one to find, and the X-card. Their characters' sheets are the
 * index's character rows already, one row each. Never a DM's: a DM has no You
 * menu, and the DM menu's items come from the DM's catalog alone (QD-OPUS-18).
 */
function youItems(ctx: SearchContext): CatalogEntry[] {
  const view = ctx.state.view;
  if (ctx.role !== "player" || !view || ctx.memberId === null) return [];
  const sections = youMenuSections({ memberId: ctx.memberId, member: view.members[ctx.memberId], characters: view.characters, findable: findable(ctx.state), preview: false });
  return itemsOf(sections).flatMap((item): CatalogEntry[] => {
    const row = youRow(item.kind);
    if (!row) return [];
    const { twin, ...found } = row;
    return [{ id: `item:${item.id}`, kind: "action", title: item.title, where: `${CHIP_WORDS.youMenuName} menu`, ...found, act: { t: "item", itemId: item.id, twin } }];
  });
}

export const EVERYONE: Catalog = {
  entries: [
    page(MENU("device", "device"), "menu.this-device", "This device", { names: ["device settings", "preferences"] }),
    ...FEATURES_ENTRIES,
    ...DEVICE_ENTRIES,
    page(MENU("members", "group"), "menu.members", "Members", { names: ["who is here"] }),
    action(MEMBERS, "menu.members.color", "Change your color", { names: ["your color"] }),
    ...DICE_ENTRIES,
    ...LOG_ENTRIES,
    { ...docRow(STARTS.player, { names: ["how to play", "my turn", "take my turn"], bets: ["guide", "help"] }), when: (ctx) => ctx.role === "player" },
  ],
  fields: CREATURE_FIELDS,
  panels: {
    menu: { names: ["settings", "options"] },
    tracker: { names: ["turn order"], bets: ["init", "initiative"] },
    log: { names: ["log"] },
    characters: { names: ["character sheets"] },
  },
  // A player's You menu, and the "Show" results of the parts both roles have that this device hides (modules/search.ts).
  items: (ctx) => [...youItems(ctx), ...showEntries(ctx, "everyone")],
};
