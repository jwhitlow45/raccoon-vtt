import { sightOf } from "#shared/keys.ts";
import { onPlayersScene, openFloor } from "#shared/rules/floors.ts";
import type { IconName } from "../../../components/Icon.tsx";
import { dmMenuSections, playerSceneOf, type ChipItem, type DmMenuView } from "../../../pages/chipMenus.ts";
import { audienceDetail, CHIP_WORDS, type DmItemKind } from "../../../pages/chipWords.ts";
import type { RoomView } from "../../../state/types.ts";
import { TIME_ENTRIES } from "../../clock/search.ts";
import { DM_MEMBERS_ENTRIES, DM_PANEL_ENTRIES } from "../../dm/search.ts";
import { TRACKER_ENTRIES } from "../../encounter/search.ts";
import { DM_GUIDE, STARTS } from "../../guide/docs.ts";
import { docRow } from "../../guide/search.ts";
import { entryKey } from "../../handouts/recentList.ts";
import { moveQuestion } from "../../scenes/movePlayers.ts";
import { SCENES_ENTRIES } from "../../scenes/search.ts";
import { ROOM_SETTINGS_ENTRIES } from "../../settings/search.ts";
import { SOUND_ENTRIES } from "../../sound/search.ts";
import { DM_CHARACTERS_ENTRIES, DM_TOKEN_FIELDS } from "../../tokens/dmSearch.ts";
import { showEntries } from "../../modules/search.ts";
import type { SearchRoute } from "../entry.ts";
import { recordPage, SUGGEST } from "../index.ts";
import type { Catalog, CatalogEntry } from "./types.ts";
import { onOff } from "./write.ts";

/**
 * The DM's part of the search (docs/design/design-v1-qol.md 5, Loading and Players): the DM
 * panel, Room settings, the DM's part of Members, Scenes, Time, Sound,
 * Initiative, Characters' party rest, the token panel's DM fields, the DM's
 * panels' words, the docs a DM reads, the adapter from the DM menu's items
 * with their twins, and the "Show" results of the DM's own parts hidden on
 * this device.
 * Only dmCatalog.ts loads it, by a dynamic import behind a strict role
 * check, so it is a chunk of its own that a player's device never asks
 * for. A static import anywhere else would fold it into the room's chunk,
 * and dmCatalog.test.ts's source scan fails on one, as on any other import
 * of the feature files whose DM entries this gathers.
 */

/**
 * The DM menu's kinds the search finds. The rest stand in for the bar's
 * parts that gave way, and the search reaches those elsewhere: Time and Now
 * playing as panels (design-v1-qol.md 5, What it finds), Volume as This
 * device's own rows (docs/design/design-v1-volume.md 3), and Redo, View and
 * Floor by what each does.
 */
export type SearchedItemKind = Exclude<DmItemKind, "time" | "nowPlaying" | "volume" | "view" | "floor" | "redo">;

const UNSEARCHED: ReadonlySet<ChipItem["kind"]> = new Set(["time", "nowPlaying", "volume", "view", "floor", "redo", "cancel", "sheet", "xcard", "show"]);

export function searchedKind(kind: ChipItem["kind"]): kind is SearchedItemKind {
  return !UNSEARCHED.has(kind);
}

const dm = (anchor: string): SearchRoute => ({ panel: "dm", anchor });
/** The scene the DM looks at, by its row in Scenes: one row per scene, filed under its main floor. */
const sceneRow = (view: DmMenuView): SearchRoute => (view.viewing ? { panel: "scenes", page: recordPage("scene", view.viewing.floor?.of ?? view.viewing.id) } : { panel: "scenes" });

/**
 * Each kind of item's twin (design-v1-qol.md 5, Acting): the panel control that does the
 * same, which Shift+Enter goes to without pressing it. An item and its twin
 * are one row: the twin has no entry of its own (dm/search.ts). A kind
 * added to the menu without a twin here fails to typecheck, and
 * catalog.test.ts fails on a kind the menu draws with no row.
 */
export const TWINS: Readonly<Record<SearchedItemKind, (view: DmMenuView, itemId: string) => SearchRoute>> = {
  blackout: () => dm("dm.screens.blackout"),
  endBlackout: () => dm("dm.screens.blackout"),
  follow: () => dm("dm.screens.follow"),
  bringEveryone: () => dm("dm.screens.bring"),
  movePlayers: sceneRow,
  showPlayers: sceneRow,
  // The scene in view's own Show a phase, in its Map image (phases/PhasesSection.tsx).
  phase: () => ({ panel: "scenes", section: "map", anchor: "scenes.map.phases" }),
  // The Hide of that very handout, in whichever of the two lists its row stands (handouts/HandoutLists.tsx). The item's own id, "hide:<id>", names it, since the page "handout:<id>" opens the viewer.
  hideHandout: (_, itemId) => ({ panel: "dm", page: itemId }),
  showRecent: () => dm("dm.handouts.recent"),
  showHandout: () => dm("dm.handouts.show"),
  viewAsParty: () => ({ panel: "dm", section: "check", anchor: "dm.preview.party" }),
  viewAsTv: () => ({ panel: "dm", section: "check", anchor: "dm.preview.tv" }),
  viewAs: () => ({ panel: "dm", section: "check", anchor: "dm.preview.view-as" }),
};

/** What the search adds to an item's own words, by its kind: its icon, other names, best bets and place on Suggested. */
const ITEM_WORDS: Readonly<Record<SearchedItemKind, { icon: IconName; names?: readonly string[]; bets?: readonly string[]; suggest?: number }>> = {
  blackout: { icon: "hidden", names: ["pause the game"], bets: ["pause", "blackout"], suggest: SUGGEST.blackout },
  endBlackout: { icon: "shown", names: ["resume", "unpause"], bets: ["blackout"], suggest: SUGGEST.blackout },
  showPlayers: { icon: "shown", names: ["reveal the scene"] },
  follow: { icon: "dm", names: ["follow the dm", "players' maps", "players' screens"] },
  bringEveryone: { icon: "dm", names: ["move players' maps"] },
  movePlayers: { icon: "scenes", names: ["send players here", "change scene"] },
  phase: { icon: "scenes", names: ["map phase"] },
  hideHandout: { icon: "hidden", names: ["close handout"] },
  showRecent: { icon: "library", names: ["show again"] },
  showHandout: { icon: "library", names: ["handouts", "picture", "image", "pdf", "letter"], suggest: SUGGEST.showHandout },
  viewAsParty: { icon: "viewAs", names: ["preview party", "what players see"] },
  viewAsTv: { icon: "viewAs", names: ["preview TV", "check the TV"] },
  viewAs: { icon: "viewAs", names: ["preview"] },
};

/**
 * The DM menu's items as the search's rows (design-v1-qol.md 5, Acting and
 * What keeps it current): each titled as the menu titles it, a recent showing
 * with its audience ("Show
 * Belak's letter to Pat", design-v1-qol.md 10, The catalogs), and running the item's own function,
 * found by its id in `dmMenuSections` when picked, so the menu and the
 * search send the same op.
 */
export function dmMenuEntries(view: DmMenuView): CatalogEntry[] {
  const recent = new Map(view.recent.map((e) => [`recent:${entryKey(e)}`, e]));
  const out: CatalogEntry[] = [];
  for (const s of dmMenuSections(view)) {
    // The blackout's two items lead the menu with no heading of their own, under the chip that opens them.
    const where = `${CHIP_WORDS.dmMenuName} menu · ${s.heading ?? CHIP_WORDS.playersSeeBlack}`;
    for (const item of s.items) {
      if (!searchedKind(item.kind)) continue;
      const kind = item.kind;
      const { icon, ...words } = ITEM_WORDS[kind];
      const shown = recent.get(item.id);
      // The members a re-show goes to, as the menu names them (chipMenus.ts audienceNames).
      const names = shown && shown.to !== "all" ? shown.to.map((id) => view.members[id]?.name ?? "").filter((n) => n !== "") : "all";
      out.push({
        id: `item:${item.id}`,
        kind: "action",
        title: shown ? `${item.title} ${audienceDetail(names)}` : item.title,
        ...words,
        where,
        icon,
        // Black out stands in the menu only while off, so its row says nothing more. Follow me's says which way it stands.
        ...(item.role === "checkbox" && kind !== "blackout" ? { value: onOff(item.checked === true) } : kind === "movePlayers" && item.note ? { value: item.note } : null),
        ...(item.description ? { description: item.description } : null),
        act: { t: "item", itemId: item.id, twin: TWINS[kind](view, item.id) },
      });
    }
  }
  return out;
}

/**
 * The DM menu's view from the room's state alone, for an index built
 * without the menu's own (catalog/types.ts SearchContext): no recent
 * showings, and Bring everyone here offered wherever the DM looks at the
 * players' scene, since its run checks the camera itself.
 */
export function dmMenuViewOf(state: Pick<RoomView, "view" | "sceneId">): DmMenuView {
  const view = state.view;
  const viewing = (state.sceneId ? view?.scenes[state.sceneId] : undefined) ?? null;
  return {
    blackout: view?.meta.view.blackout === true,
    follow: view?.meta.view.follow === true,
    viewing,
    playerScene: view ? playerSceneOf(view) : null,
    playersHoldHere: view && state.sceneId ? openFloor(view, state.sceneId) : false,
    playersSceneHere: view && state.sceneId ? onPlayersScene(view, state.sceneId) : false,
    focusHere: true,
    handouts: view?.handouts ?? {},
    handoutDocs: view?.handoutDocs ?? {},
    members: view?.members ?? {},
    recent: [],
    images: null,
    time: null,
    nowPlaying: false,
    volume: null,
    view: null,
    floor: null,
    redo: null,
    moveAsks: view && viewing ? moveQuestion(viewing, { viewingId: viewing.id, sight: sightOf(view) }) : null,
    movingTo: null,
    revealing: null,
    outShown: false,
  };
}

/** The quick start leads for the words a new DM types. The DM guide still comes first by its own name. */
const DOC_ENTRIES: readonly CatalogEntry[] = [
  docRow(STARTS.dm, { names: ["first game", "tutorial", "getting started"], bets: ["guide", "help"] }),
  docRow(DM_GUIDE, { names: ["help", "manual"] }),
];

export const DM_CATALOG: Catalog = {
  entries: [...DM_PANEL_ENTRIES, ...ROOM_SETTINGS_ENTRIES, ...DM_MEMBERS_ENTRIES, ...SCENES_ENTRIES, ...TIME_ENTRIES, ...SOUND_ENTRIES, ...TRACKER_ENTRIES, ...DM_CHARACTERS_ENTRIES, ...DOC_ENTRIES],
  fields: DM_TOKEN_FIELDS,
  panels: { dm: { names: ["dm tools"] }, monsters: { names: ["creatures", "bestiary"] }, scenes: { names: ["maps"] } },
  // The DM menu's items, and the "Show" results of the DM's own parts that this device hides (modules/search.ts).
  items: (ctx) => (ctx.role === "dm" && ctx.state.view ? [...dmMenuEntries(ctx.dmMenu ?? dmMenuViewOf(ctx.state)), ...showEntries(ctx, "dm")] : []),
};
