import { UndoWire, setupHistory } from "./helpers/undoScope.ts";
import { damageSummaryAlignment } from "./helpers/damageSummary.ts";
import { OUTCOME_RESTORED, OUTCOME_UNAVAILABLE, OUTCOME_UNDONE } from "./helpers/saveOutcomes.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { build } from "vite";
import { chromium, request as playwrightRequest, type APIRequestContext, type Browser, type BrowserContext, type ElementHandle, type Locator, type Page, type Route, type WebSocketRoute } from "playwright-core";
import { ddbSheetUrl } from "#core/rules/dnd5e/ddbLink.ts";
import { STAT_BLOCK_SCHEMA_VERSION } from "#core/rules/dnd5e/statBlock.ts";
import { STAT_BLOCK_FILE_FORMAT, STAT_BLOCK_FILE_VERSION, writeStatBlockFile, type StatBlockFile } from "#core/rules/dnd5e/statBlockFile.ts";
import { sampleStatBlock } from "#core/testing/statBlock.ts";
import { binaryStl, figure, zUp } from "../client/features/models/fixtures.testutil.ts";
import { uuidv7 } from "../shared/ids.ts";
import { boardLabel, numberScope, previewNumbers } from "../shared/numbering.ts";
import { readDdbCharacter } from "../shared/ddb/read.ts";
import { SKILLS } from "../shared/rules/skills.ts";
import { loadMonsters, monsterActor, type SrdMonster } from "../shared/srd/monsters.ts";
import { trapPreset } from "../shared/srd/traps.ts";
import { assertCanvasAt, barControl, ConsoleWatch, dragCells, expandBar, hpApply, multiSelect, OpSocket, goToFloor, openSceneGroup, openSideTab, pagePoint, pickOption, pickTool, pressFit, pressOption, reopenRoom, ROOT, sceneGroup, sceneGroupFold, Shots, sideTabName, SocketWatch, startServer, tapCell, touchSwipe, untilReady, waitFor, wholeInReach, TURN_BOX, trackerFold, type Server, newSceneFromVtt, openNewScene } from "./harness.ts";
import { pointerText } from "./helpers/pointerText.ts";
import { endTurnInBar } from "./helpers/endTurn.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { INTER_FILES } from "../client/lib/interFont.ts";
import { PALETTES, theme } from "../client/lib/theme.ts";
import { fitScale, parseUiScale, tabRowOffered, type UiScale } from "../client/features/device/fit.ts";
import { alignmentLines, badgeCrossLines, badgeGapsInPage, containmentLines, disabledLookLines, headerLines, headerPlaces, leadLines, LIMIT_PX, measureAlignment, menuWordLines, pillLines, popoverScrollbarLines, proficiencyHeightLines, proficiencyLines, rollingGridLines, rollRowLines, saveOutlineLines, toastLaneLines, toastsUnderCards, type HeaderPlace, type PillPoint } from "./helpers/alignment.ts";
import { measureSpacing, spacingLines, type SpacingFinding } from "./helpers/spacing.ts";
import { moreMenuFixture } from "./helpers/menuFixture.ts";
import { foldLine, foldPart, foldValue, openGroup, openStatBlock } from "./helpers/groups.ts";
import { pressScene, pressSettled, removeTwice } from "./helpers/pressAgain.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { bonusPopover } from "./helpers/typedBonus.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";
import { openTracker } from "./helpers/tracker.ts";
import { floorRoot, LINK_PANE_ATTR } from "../client/features/floors/ids.ts";
import { framesFor, silentFrames } from "../shared/audio/mp3Testutil.ts";

/**
 * The alignment sweep (docs/design/design-v1-polish.md 4): the screens the
 * polish pass measured, at the sizes it measured them, each run through
 * the alignment helper (e2e/helpers/alignment.ts), so a part that drifts
 * off its middle, a label that wraps alone above its field, a pill that
 * runs off the board or a header that stands apart fails here.
 *
 * One room built by ops: the DM, Pat playing Thorn, a fight on Thorn's
 * turn, a Hidden Pit, a long-named needle trap with every section of its
 * pane filled, a door trap and a found trip wire, the attach set (a
 * warhorse, a goblin carrying a lantern and dragging a prisoner), and
 * walls with a door. For each of 6 sizes at 100% and 130% the DM measures
 * the toolbar's Setup tools or Tools menu where it has one, the shortcut
 * sheet's Toolbar section, the Trap tool, the four traps' panes with every
 * group unfolded, the alerts as traps go off on Pat's walks (the toast
 * under a pane, the column, a toast under its first card, the summary row
 * and the alerts over the screen), the board's pills, the Attach list and
 * Ride, and the holder's, rider's and group windows: their headers, play
 * rows and group lines (the windows' older rows are not this sweep's), and
 * on an upright phone Thorn's whole bar in its larger size. Pat measures
 * the Ruler's options, readings and kept list, a drag's stop note, and the
 * toast of his own walk. Three older screens the trap flows open are
 * measured too, as live play 17 found them: Pat's ask card and Request a
 * roll from the needle trap's Ask to disarm at 390 and 320, and the group
 * save page a trap card's Save and damage opens there and at 1440.
 *
 * The combat controls' screens (docs/design/design-v1-combat-controls.md 9) are
 * measured at 390 x 844, 320 x 568 and 1440 x 900, at 100% and 130%, in a
 * fight of their own: Thorn dying with his class resources, an adult red
 * dragon with Fire Breath used, and a troll at 0 HP that took Fire, with
 * monsters dying at 0 HP off. Pat measures Thorn's Uses section with its
 * level-up question, a pool's amount field open and with its range error,
 * the Add sheet with no class, from Barbarian 14, Ranger 3 and Bard with
 * its modifier's error, and of his own with Spend an amount, the Update
 * and Edit sheets, his death save card, his turn card with a pool's amount
 * field, and Thorn's Uses in his row and his bar. The DM measures the
 * section in Thorn's token panel, the dragon's Uses in its row, its bar
 * and its token panel, In lair while it waits for the server, the dragon's
 * recharge card and its turn card folded and open, and the troll's
 * Regeneration card with its death save card waiting for it.
 *
 * The second icon pass (docs/design/design-v1-icons-2.md 15) is measured at its
 * own seven sizes: 320 x 568 and 390 x 844 at 130%, 390 x 844 at 115% and
 * 85%, and 1280 x 800 at 100%, 115% and 85%, in a fight of its own: Thorn
 * at level 7 with a stat block and a counted Hex, Wren a druid with known
 * forms, Exhaustion 2 and Poisoned, and the goblin hidden, locked and its
 * name hidden. The DM measures the side panel's tabs (one line, each
 * 44 px, no name cut) or a phone's Panels list, Thorn's and Wren's panels
 * with every group folded (each name on one line, a summary cut only at
 * its 4em floor or wider, and on a computer the Stat block's action on its
 * name's line), the goblin's header tags, the round header with its clock as tall
 * as without the timer, the tracker's and party bar's chips in their
 * 20 x 18 box, and the time-up and ended-effect lines as tall and on as
 * many lines with their lead as without it.
 *
 * At every pair the DM's page also measures each Initiative row's state
 * line, with the monsters kept from players until their first turn and so
 * marked "Turn not shown", End the fight under the order
 * (fe-tracker-end), and the board's pills with the pit renamed past a
 * pill's cap (docs/design/design-v1-interface-sizes.md 6.3 and 4.4,
 * f4-tracker-rows and f4-pill-cap).
 *
 * Each size's step gathers every line the helper reports, shoots the
 * screens that have any, and fails once with all of them. A screen the
 * sweep must reach and did not, a root that matches nothing or only what
 * is hidden, a window with no header place, a board with no pill and a
 * holder's line missing a word are lines too. The screens that show only
 * at some sizes are counted over each file's sizes, and pl3-c fails when
 * one showed at fewer sizes than the polish pass found, so no check passes
 * by measuring nothing.
 *
 * The group save page's lifecycle (docs/design/design-v1-undo-scope.md 8) is
 * measured at 390 x 844, 320 x 568 and 1440 x 900 at 100% and 130%, and at
 * 844 x 390 and 480 x 320 at 130%: Apply waiting for its status, the page
 * reopened by Undo, locked again by Redo, Ask again waiting, that request
 * refused, and the page that can no longer be checked, each with its
 * controls whole in reach once its passing toasts are gone.
 *
 * The pages outside a room (docs/design/design-v1-interface-sizes.md 2) are
 * measured at 390 x 844, 320 x 568 and 1440 x 900 at 100% and 130%, and at
 * the large pairs of the first and the last: Home's header and each card,
 * the size dialog, the DM link step and Join, in a short context of their
 * own.
 *
 * The DM's page runs in a touch context for the phone and tablet sizes and
 * a mouse context for the desktop, one at a time, beside Pat's touch
 * context, so no more than two contexts hold a room.
 *
 * The isometric view's choice (docs/design/design-v1-isometric-view.md 8) is
 * measured at follow-up batch 30's sizes: the top bar with the View button,
 * the View menu in Top-down and in Isometric, and Scene settings'
 * Suggested view. So is the scene settings page with its groups folded and
 * open (docs/design/design-v1-map-discovery.md 9), beside every other page with
 * the shared radio cards: Room settings, This device and Show a handout.
 *
 * The sweep runs as seven files, each with its own server, browsers and
 * room, so the CI shards run them side by side: alignment.e2e.ts has the
 * drawn cases, the upright phones and the scrolling strip,
 * alignment-wide.e2e.ts the sideways phone, the tablet, the desktop and
 * 480 x 320, alignment-large.e2e.ts the interface sizes past 130% at the
 * pairs that show them (LARGE_AT), and alignment-icons.e2e.ts the second icon pass and the
 * Sound panel's Library view and playlist maker roots
 * (docs/design/design-v1-sound-layout.md 10.4).
 * alignment-followups.e2e.ts has follow-up batches 30 and 32, the app
 * icon's places and This device's Sheet handle. alignment-settings.e2e.ts
 * has the builder's note and forget question, the scene settings page
 * and the view choice. alignment-confirms.e2e.ts has the armed confirms
 * behind a tool's More, a monster's page with its editor, Add token's
 * row with the placement marker, and the controls that put a character in
 * the party before a player plays it.
 * This module holds every step, from alignmentFile on, and each file lists
 * the ones it runs, so a step keeps its id whichever file runs it.
 *
 * Each file runs with `pnpm test:e2e` on E2E_PORT plus twenty-seven, one
 * file after another as the others. The other environment variables are
 * the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 27;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-alignment-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

/** The least a popover keeps from the viewport's edge, in layout px (the field Popover.tsx follows it in). */
const POPOVER_GUTTER = theme.space(2);
const BOUNDS = { w: 20, h: 14 };
/** The needle trap's uses, given back at each size, since each size sets it off twice. */
const NEEDLE_USES = 3;

type Size = { name: string; width: number; height: number; touch: boolean };
/** The polish pass's sizes, touch ones first, so the DM's touch context closes before the mouse one opens. */
const SIZES: Size[] = [
  { name: "390x844", width: 390, height: 844, touch: true },
  { name: "360x740", width: 360, height: 740, touch: true },
  { name: "320x568", width: 320, height: 568, touch: true },
  { name: "844x390", width: 844, height: 390, touch: true },
  { name: "820x1180", width: 820, height: 1180, touch: true },
  { name: "1440x900", width: 1440, height: 900, touch: false },
];
const SCALES = [1, 1.3];
/** One of SIZES by its name, failing at once for a name the sweep does not have. */
function sizeNamed(name: string): Size {
  const size = SIZES.find((s) => s.name === name);
  assert.ok(size, `${name} is not one of the sweep's sizes`);
  return size;
}
/** A window at an interface size, the unit every step of the sweep runs at. */
type Pair = { size: Size; scale: number };
/** A pair's name in step ids, lines and shots: the size's, and past 100% the interface size, as "390x844-150". */
const atName = (at: Pair) => `${at.size.name}${at.scale === 1 ? "" : `-${Math.round(at.scale * 100)}`}`;
/**
 * The interface size the room shows at a pair (features/device/fit.ts):
 * the chosen one, or past 130% the largest that keeps the swept floors on
 * that window. The sweep runs pairs where the two agree.
 */
const shownScale = (at: Pair): UiScale => fitScale(parseUiScale(String(at.scale)), at.size);
/** The width a pair lays the room out at, in layout px, which every breakpoint reads (features/device/layout.ts). */
const layoutWidth = (at: Pair): number => at.size.width / shownScale(at);
/**
 * Whether a pair lays the room out as an upright phone, whose token bar
 * rests as the strip at the map's foot with End turn in reach of the thumb
 * (canvas/barDock.ts uprightLayout): under 600 layout px wide
 * (DOCK_MIN_WIDTH, which this file cannot import, as barDock.ts reads the
 * browser's globals) and no wider than tall. 1440 x 900 at 200% lays out
 * 720 x 450, a phone held sideways.
 */
const uprightLayout = (at: Pair): boolean => layoutWidth(at) < 600 && at.size.width <= at.size.height;
/**
 * Whether a fight's turn strip can only take the band under the top bar
 * (features/encounter/band.ts turnPlaces "band"): under 900 layout px and
 * not a short landscape one, where the strip stays in the bar while it has
 * room (SHORT_LANDSCAPE_MAX, which this file cannot import, as band.ts
 * loads the client's stores). 1440 x 900 at 200% lays out 720 x 450, short.
 */
const bandOnlyLayout = (at: Pair): boolean => {
  const width = layoutWidth(at);
  const height = at.size.height / shownScale(at);
  return width < theme.layout.wideMinWidth && !(width > height && height < 500);
};
/**
 * From this layout width the top bar keeps every chip of this room at
 * rest, the clock chip among them (theme.ts chipNameMinWidth). From 900 px
 * up it gives the clock chip way as it runs short (docs/design/design-v1-qol.md
 * 4, The give-way), as at 1440 x 900 at 150% (960 px), and under 900 px it
 * never shows it.
 */
const DESK_BAR_PX = theme.layout.chipNameMinWidth;
/**
 * The sweep's computers, with a mouse: the desk, and the 1080p monitor
 * alignment-large.e2e.ts sweeps at 200% (960 x 540, the side panel's
 * layout). A per-size set below names a size, and so every pair it is swept
 * at: 390 x 844 at 150% and the desk at 200% too, and each set that
 * measures the desk measures the monitor. 1180 x 820 at 200% is in none.
 */
const DESKS = ["1440x900", "1920x1080"];
/** The sizes where the sweep also measures the older screens a trap's flows open (live play 17): Pat's ask card and Request a roll on phones, and the group save page there and on a computer. */
const PHONE_ROOTS = new Set(["390x844", "320x568"]);
const GROUP_SAVE_AT = new Set([...PHONE_ROOTS, ...DESKS]);
/** The sizes where the sweep measures the Dice panel's pass (docs/design/design-v1-dice-pass.md 11.3). */
const DICE_AT = new Set([...PHONE_ROOTS, ...DESKS]);
/** The sizes where the sweep measures what a player writes in Chat: every phone, and the computers. */
const CHAT_AT = new Set([...PHONE_ROOTS, "360x740", "844x390", ...DESKS]);
/** The sizes where the sweep measures the pages outside a room (entryTest). */
const ENTRY_AT = new Set([...PHONE_ROOTS, "1440x900"]);
/**
 * The sizes where the sweep measures the combat controls, as their own e2e
 * files do, and a phone held sideways, where the token bar docks beside the
 * alerts column and the turn card gives way to it (docs/design/design-v1-combat-controls.md 9).
 */
const COMBAT_AT = new Set([...PHONE_ROOTS, "844x390", ...DESKS]);
/** The lane rule's smallest screen, measured for the combat controls alone (9): 480 x 320 at 130%. */
const COMBAT_SMALL: Size = { name: "480x320", width: 480, height: 320, touch: true };
/**
 * alignment-large.e2e.ts's pairs, f4-c1 to f4-c4
 * (docs/design/design-v1-interface-sizes.md 9): a 390 px phone at 150%, the
 * size it shows there, and at 200% a tablet held sideways (590 x 410 of
 * layout), the desk (720 x 450) and a 1080p monitor (960 x 540). Each shows
 * as chosen (features/device/fit.ts). The desk at 150% is left out, since
 * the monitor at 200% lays out its 960 px side panel, and 820 x 1180 runs
 * once by hand (D-261221-005). Touch sizes first, as in SIZES.
 */
const LARGE_AT: Pair[] = [
  { size: sizeNamed("390x844"), scale: 1.5 },
  { size: { name: "1180x820", width: 1180, height: 820, touch: true }, scale: 2 },
  { size: sizeNamed("1440x900"), scale: 2 },
  { size: { name: "1920x1080", width: 1920, height: 1080, touch: false }, scale: 2 },
];
/** A size the sweep runs, by its name: one of SIZES, the combat controls' smallest, or one of LARGE_AT's. */
function sweepSize(name: string): Size {
  const size = [...SIZES, COMBAT_SMALL, ...LARGE_AT.map((at) => at.size)].find((s) => s.name === name);
  assert.ok(size, `${name} is not a size the sweep runs`);
  return size;
}
/**
 * A per-size step's sizes, from its file's list, each with the interface
 * sizes it runs at: a size's name, as "390x844", runs at the step's own
 * (`scales`), and a pair's name, as "390x844-150" (atName), at that one.
 */
function sizesNamed(names: readonly string[], scales: (name: string) => readonly number[]): (readonly [Size, readonly number[]])[] {
  return names.map((name): readonly [Size, readonly number[]] => {
    const pair = /^(.+)-(\d+)$/.exec(name);
    return pair ? [sweepSize(pair[1]!), [Number(pair[2]) / 100]] : [sweepSize(name), scales(name)];
  });
}

let server: Server;
let srd: readonly SrdMonster[] = [];
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let dmTouch = true;
let ops: OpSocket;
let patOps: OpSocket;
let dmSocket = new SocketWatch("dm");
/** Every DM page's watch on the session newDmSession signed in last, its sign-in page's first (withinSnapshotBudget). */
let dmWatches: SocketWatch[] = [];
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat") };

const run = {
  roomId: "",
  roomName: `E2E alignment ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  patId: "",
  ids: {
    thornChar: uuidv7(),
    thorn: uuidv7(),
    horse: uuidv7(),
    torch: uuidv7(),
    kobold: uuidv7(),
    cart: uuidv7(),
    goblin: uuidv7(),
    lantern: uuidv7(),
    prisoner: uuidv7(),
    boss: uuidv7(),
    mule: uuidv7(),
    dragon: uuidv7(),
    wolf: uuidv7(),
    redDragon: uuidv7(),
    troll: uuidv7(),
    wrenChar: uuidv7(),
    wren: uuidv7(),
  },
  /**
   * The combat screens' fight: its rows, Thorn's first. The second icon pass's fight takes the goblin and Wren too.
   * Each start makes its rows under new ids, as each pass makes the wolf, the dragons and the troll of `ids` again:
   * a room takes an id once, so one whose row or token was deleted is never taken again.
   */
  fight: { thorn: uuidv7(), dragon: uuidv7(), troll: uuidv7(), goblin: uuidv7(), wren: uuidv7() },
  traps: { pit: uuidv7(), needle: uuidv7(), door: uuidv7(), wire: uuidv7() },
  /** The room's DM link, which newDmSession signs in by. */
  dmLink: "",
};

function actor(over: Record<string, unknown> = {}) {
  return { hp: { cur: 30, max: 30, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...over };
}

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

function cookieOf(context: BrowserContext): Promise<string> {
  return context.cookies(server.origin).then((cs) => cs.map((c) => `${c.name}=${c.value}`).join("; "));
}

/** How many size steps measured each screen, over the file's run, for pl3-c. */
const seenAt = new Map<string, number>();

/** The files that sweep sizes, for pl3-c: the upright phones' (alignment.e2e.ts), the wider windows' (alignment-wide.e2e.ts) and the large interface sizes' (alignment-large.e2e.ts). */
export type SizesFile = "phones" | "wide" | "large";

/**
 * The screens that show only at some sizes, and at how many the sweep
 * meets them on the polish pass's build, in each file that sweeps sizes:
 * a chip or pop-up the row shows only where it has room, the column's
 * summary row on a short screen, and a trap name's pointer where the zoom
 * shows names. pl3-c fails when one shows at fewer, so a screen that
 * stops showing everywhere is caught. The large file's counts are its four
 * pairs' (LARGE_AT), as the prototype of docs/design/design-v1-interface-sizes.md
 * measured them.
 */
const SOME_SIZES: Record<string, Record<SizesFile, number>> = {
  // The dungeon dialog at 1280 x 720, from the computer's size at 100% (docs/design/design-v1-polish-pass.md 3.4).
  "dungeon-dialog-1280x720": { phones: 0, wide: 1, large: 0 },
  "trap-start-from": { phones: 6, wide: 6, large: 4 },
  "trap-more": { phones: 2, wide: 0, large: 1 },
  "trap-pane-header-place": { phones: 0, wide: 6, large: 2 },
  "pane-dock": { phones: 6, wide: 0, large: 2 },
  "alerts-beside-pane": { phones: 0, wide: 5, large: 1 },
  "alerts-column": { phones: 6, wide: 3, large: 4 },
  "alerts-column-open": { phones: 6, wide: 3, large: 3 },
  "alerts-summary": { phones: 1, wide: 4, large: 4 },
  "alerts-overlay": { phones: 1, wide: 4, large: 4 },
  "toast-under-card": { phones: 6, wide: 1, large: 3 },
  "toast-hint": { phones: 6, wide: 6, large: 4 },
  // At 1180 x 820 at 200% the options have a row of their own, which draws Straight and Walking whole, so no chip stands for them there. At 1440 x 900 at 200% they share the toolbar's row with Chat's own button, and both wait under More options (ruler-kept-list).
  "ruler-measure-chip": { phones: 4, wide: 2, large: 0 },
  // At every size, since a fitted map gives up the room round it before it gives up its names (canvas/Stage.tsx fitScene).
  "board points at Poisoned Needle": { phones: 6, wide: 6, large: 4 },
  "board points at Hidden Pit": { phones: 6, wide: 6, large: 4 },
  "pat-board points at Poisoned Needle": { phones: 6, wide: 6, large: 4 },
  "pat-ask": { phones: 4, wide: 0, large: 1 },
  "request-roll": { phones: 4, wide: 0, large: 1 },
  "group-save": { phones: 4, wide: 2, large: 3 },
  "group-save-row": { phones: 4, wide: 2, large: 3 },
  "fl4-hp-bar": { phones: 6, wide: 6, large: 4 },
  "fl4-defense-lines": { phones: 6, wide: 6, large: 4 },
  "fl4-long-formula": { phones: 4, wide: 2, large: 3 },
  "fl4-hp-heal": { phones: 6, wide: 6, large: 4 },
  "fl4-hp-temp": { phones: 6, wide: 6, large: 4 },
  "fl4-hp-panel": { phones: 4, wide: 2, large: 3 },
  "fl4-hp-character": { phones: 4, wide: 2, large: 3 },
  "fl4-hp-group": { phones: 6, wide: 6, large: 4 },
  // Scene settings' Export with Export as VTT file, at the sweep's export sizes (VTT_EXPORT_AT).
  "export-buttons": { phones: 4, wide: 2, large: 3 },
  "vtt-export": { phones: 4, wide: 2, large: 3 },
  // The monster editor's top box with a stat block file read, refused and dragged over, at STAT_BLOCK_FILE_AT.
  "sbf-read": { phones: 4, wide: 2, large: 3 },
  "sbf-refused": { phones: 4, wide: 2, large: 3 },
  "sbf-drop": { phones: 4, wide: 2, large: 3 },
  // Setup on the phone layout (the upright phones, the tablet, 844 x 390 at 100%, and the tablet and the desk at 200%), Tools in the pair (844 x 390 at 130%).
  "setup-menu": { phones: 6, wide: 3, large: 3 },
  "tools-menu": { phones: 0, wide: 1, large: 0 },
  // The token bar expanded from the strip, on the upright phones where Expand is drawn (docs/design/design-v1-bar-compact.md 5.1), and the group's.
  "window-expanded": { phones: 5, wide: 0, large: 1 },
  "group-expanded": { phones: 5, wide: 0, large: 1 },
  // The dice pass's roots (docs/design/design-v1-dice-pass.md 11.3), at the three dice sizes at 100% and 130%.
  "dp-modes": { phones: 4, wide: 2, large: 3 },
  "dp-card-dragon": { phones: 4, wide: 2, large: 3 },
  "dp-groups-dragon": { phones: 4, wide: 2, large: 3 },
  "dp-recent": { phones: 4, wide: 2, large: 3 },
  "dp-last": { phones: 4, wide: 2, large: 3 },
  "dp-several": { phones: 4, wide: 2, large: 3 },
  "dp-open-save": { phones: 4, wide: 2, large: 3 },
  "dp-card-tabs": { phones: 4, wide: 2, large: 3 },
  "dp-card-wolf": { phones: 4, wide: 2, large: 3 },
  "dp-card-typed": { phones: 4, wide: 2, large: 3 },
  "dp-bonus-popover": { phones: 4, wide: 2, large: 3 },
  "dp-groups-wolf": { phones: 4, wide: 2, large: 3 },
  "fl6-skills-wolf": { phones: 4, wide: 2, large: 3 },
  "fl6-skills-thorn": { phones: 4, wide: 2, large: 3 },
  "fl6-skills-dragon": { phones: 4, wide: 2, large: 3 },
  "fl6-skills-several": { phones: 4, wide: 2, large: 3 },
  // The one-roll menus open, and the host of each with its menu open (docs/design/design-v1-roll-mode-menu.md 6), at the three dice sizes at 100% and 130%.
  "dpf1-menu-formula": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-formula-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-again": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-again-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-save": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-save-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-damage": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-damage-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-death": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-death-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-dragon-attack": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-dragon-attack-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-recent": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-recent-host": { phones: 4, wide: 2, large: 3 },
  // Lanes B and C: several selected and Pat's ask card at the dice and phone sizes, and the fight's at the combat sizes (COMBAT_AT).
  "dpf1-menu-several": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-several-host": { phones: 4, wide: 2, large: 3 },
  "dpf1-menu-request": { phones: 4, wide: 0, large: 1 },
  "dpf1-menu-request-host": { phones: 4, wide: 0, large: 1 },
  "dpf1-menu-death-card": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-death-card-host": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-death": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-death-host": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-auto": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-auto-host": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-sheet": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-sheet-host": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-bar": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-hp-bar-host": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-tracker": { phones: 4, wide: 4, large: 3 },
  "dpf1-menu-tracker-host": { phones: 4, wide: 4, large: 3 },
  // A player's next step, its words over its buttons, and its one row under 360 layout px of height: 844 x 390 at 130%.
  "fe-next-step": { phones: 6, wide: 5, large: 4 },
  "fe-next-step-row": { phones: 0, wide: 1, large: 0 },
  // The DM's turn card folds under 600 px wide, so on the upright phones and at 480 x 320 at 130%.
  "cu-turn-folded": { phones: 4, wide: 1, large: 1 },
  // With the dragon's bar across the column, the turn card folds to its row, or leaves the column where even its row would meet the bar (4.2).
  // At 844 x 390 the recharge card and the fade's room under it leave the bar too little room to stack, so it docks beside the column (barDock.ts COLUMN_FADE).
  // So it does at 1440 x 900 at 200%, where the turn band takes 96 px from the bar's room, and the card beside it stands open.
  "cu-turn-fold-bar": { phones: 4, wide: 2, large: 2 },
  // Not on the upright phones, whose bar rests as the strip at the map's foot, clear of the card (docs/design/design-v1-bar-compact.md 3.1).
  "cu-turn-hidden-bar": { phones: 0, wide: 4, large: 2 },
};

/**
 * One size's sweep: every line the checks report, a list of the screens
 * measured, and a shot of each screen that reported something.
 */
export class Sweep {
  readonly lines: string[] = [];
  readonly seen = new Set<string>();
  readonly at: string;
  /** Whether a screen with lines is shot. The drawn cases' sweeps are not. */
  readonly shoot: boolean;

  constructor(at: string, shoot = true) {
    this.at = at;
    this.shoot = shoot;
  }

  /** Adds a check's lines for `screen`, shooting `page` when there are any. */
  async add(page: Page, screen: string, lines: readonly string[]): Promise<void> {
    this.seen.add(screen);
    if (lines.length === 0) return;
    this.lines.push(...lines);
    if (this.shoot) await shots.take(page, `alignment-${this.at}-${screen}`);
  }

  /**
   * Measures what `root` matches and shows with the five checks and the
   * disabled look, as `screen`. A root that matches nothing, or only what
   * is hidden, is a screen missing, unless `optional`, when it is a screen
   * that did not show. Either way it is not counted as seen, since nothing was measured.
   */
  async measure(page: Page, screen: string, root: Locator, opts: { optional?: boolean } = {}): Promise<void> {
    const shown = root.filter({ visible: true });
    if ((await shown.count()) === 0) {
      if (!opts.optional) await this.missing(page, screen, (await root.count()) === 0 ? "nothing on the page matched it" : "what matched it is hidden");
      return;
    }
    await this.add(page, screen, [...alignmentLines(await measureAlignment(shown, { optional: opts.optional }), `${this.at} ${screen}`), ...await damageSummaryAlignment(shown, `${this.at} ${screen}`)]);
    if (await shown.locator('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]').count()) await this.add(page, screen, await menuWordLines(shown, `${this.at} ${screen}`));
    const popovers = shown.and(page.locator("[data-rvtt-popover]")).or(shown.locator("[data-rvtt-popover]"));
    if (await popovers.count()) await this.add(page, screen, await popoverScrollbarLines(popovers, `${this.at} ${screen}`));
    await this.add(page, screen, await proficiencyLines(shown, `${this.at} ${screen}`, false));
    await this.add(page, screen, await proficiencyHeightLines(shown, `${this.at} ${screen}`, false));
    await this.add(page, screen, spacingLines(await measureSpacing(shown, { optional: opts.optional }), `${this.at} ${screen}`));
    await this.add(page, screen, await disabledLookLines(shown, `${this.at} ${screen}`));
  }

  /** The board's pills, as `screen`, with each trap name's pointer it read counted as a screen of its own. */
  async pills(page: Page, screen: string, opts: { points?: readonly PillPoint[]; needPills?: boolean } = {}): Promise<void> {
    const check = await pillLines(page, `${this.at} ${screen}`, opts);
    for (const words of check.matched) this.seen.add(`${screen} points at ${words}`);
    const trapNames = Object.values(dmSocket.state?.traps ?? {}).map((t) => t.name);
    await this.add(page, screen, [...check.lines, ...(await badgeCrossLines(page, `${this.at} ${screen}`, trapNames))]);
  }

  /** A screen the sweep must reach at this size and did not, shot as it stands. */
  async missing(page: Page, screen: string, why: string): Promise<void> {
    this.lines.push(`${this.at} ${screen}: never showed (${why})`);
    if (this.shoot) await shots.take(page, `alignment-${this.at}-${screen}-missing`);
  }

  /** Counts this size's screens into the file's tally. */
  tally(): void {
    for (const screen of this.seen) seenAt.set(screen, (seenAt.get(screen) ?? 0) + 1);
  }
}

/** Whether a locator shows within `ms`, without failing. A probe for what may not show, which a short `ms` keeps quick. */
function showsWithin(l: Locator, ms: number): Promise<boolean> {
  return l.waitFor({ timeout: ms }).then(
    () => true,
    () => false,
  );
}

/**
 * How long the sweep waits for a screen or state it must reach before it calls it missing, as harness waitFor's
 * default does. A slow runner's late screen is not a missing one, and one that shows ends the wait at once.
 */
const SHOWS_MS = 15_000;

/** Whether a screen the sweep must reach shows, within SHOWS_MS. */
function shows(l: Locator): Promise<boolean> {
  return showsWithin(l, SHOWS_MS);
}

/** Whether a control the sweep must press takes a press within SHOWS_MS: shown, enabled and not busy. */
function takesPress(l: Locator, what: string): Promise<boolean> {
  return untilReady(l, what, SHOWS_MS).then(
    () => true,
    () => false,
  );
}

async function visible(l: Locator): Promise<boolean> {
  return (await l.count()) > 0 && (await l.first().isVisible());
}

async function escapeAll(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
}

/** Leaves a window with changes in it: Escape asks, another would mean no, and its Discard throws them away once the question can be read. */
async function throwAway(page: Page, dialog: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  const discard = dialog.getByRole("button", { name: /^Discard( changes\?)?$/ });
  await discard.waitFor();
  await pressSettled();
  await discard.click();
  await dialog.waitFor({ state: "detached" });
}

/** Opens the room at a size and interface scale, from a new navigation, on the whole map, with any other stored settings `store` names. */
async function openAt(page: Page, size: Size, scale: number, store: Record<string, string> = {}): Promise<void> {
  if (page === pat) await patPace();
  await page.setViewportSize({ width: size.width, height: size.height });
  if (!page.url().startsWith(server.origin)) await page.goto(`${server.origin}/`);
  await page.evaluate((kv) => {
    for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
  }, { ...store, "rvtt.uiScale": String(scale) });
  if (page.url().includes(`/r/${run.roomId}`)) await reopenRoom(page);
  else await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  await pressFit(page);
}

/** The DM's page in a context of the size's kind, replacing the other kind's, so only two contexts are ever open. */
async function dmPageFor(size: Size): Promise<Page> {
  if (dm && !dm.isClosed() && dmTouch === size.touch) return dm;
  const state = await dmContext.storageState();
  await dmContext.close();
  dmContext = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, isMobile: size.touch, hasTouch: size.touch, storageState: state });
  dmTouch = size.touch;
  dm = await dmContext.newPage();
  await holdPreviews(dm);
  consoles.dm.attach(dm);
  dmSocket = new SocketWatch("dm");
  await dmSocket.attach(dmContext, dm);
  dmWatches.push(dmSocket);
  return dm;
}

/**
 * Signs the DM in again by the DM link, on a session of its own, moves the
 * op socket to it and closes the DM's page, which dmPageFor opens again on
 * the new session. Each session has its own snapshot budget (design 10.4,
 * twenty a minute), and a sweep that opens the DM's page at every size
 * spends most of one, so each such sweep starts on a whole budget rather
 * than wait out what the sweep before it spent.
 */
async function newDmSession(): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const signIn = new SocketWatch("DM sign-in");
  await signIn.attach(context, page);
  dmWatches = [signIn];
  const watch = new ConsoleWatch("DM sign-in");
  // Signing in by the DM link first asks who this is, which the server answers with these two.
  watch.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
  watch.attach(page);
  await page.goto(run.dmLink);
  await page.getByRole("button", { name: /Dana the DM/ }).click();
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  assert.deepEqual(watch.errors, [], "the DM's sign-in logged errors");
  await page.close();
  ops.close();
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(context) });
  await dmContext.close();
  dmContext = context;
}

/**
 * A sweep that opens the DM's page at every size on one session spends
 * that session's snapshots: the sign-in page's, the op socket's one and
 * each DM page's since (newDmSession). One more than the budget's twenty a
 * minute waits out its window (design 10.4), so each such sweep checks it
 * stayed within one budget, and a step added to it fails here rather than
 * as a minute's delay (MDJ-F-1).
 */
function withinSnapshotBudget(sweep: string): void {
  const spent = dmSnapshotsSpent();
  const most = DEFAULT_SNAPSHOT_BUDGET.sessionCount;
  console.log(`${sweep}: ${spent} DM snapshots on its session`);
  assert.ok(spent <= most, `${sweep} spent ${spent} DM snapshots on one session, past the ${most} a minute it gets without waiting`);
}

/** The snapshots the DM's session has spent since newDmSession signed it in: the op socket's one and each DM page's (withinSnapshotBudget). */
function dmSnapshotsSpent(): number {
  return 1 + dmWatches.reduce((n, w) => n + w.snapshotBytes.length, 0);
}

/**
 * Signs the DM in on a new session (newDmSession) when `loads` more
 * snapshots would take this one past its budget, so a step that opens the
 * DM's page at more pairs than one session's minute holds goes on with a
 * whole one. A session held over its budget for the abuse window has every
 * socket closed, the op socket's too, which fails a later step's op
 * (design 10.4).
 */
async function dmBudgetFor(loads: number): Promise<void> {
  if (dmSnapshotsSpent() + loads > DEFAULT_SNAPSHOT_BUDGET.sessionCount) await newDmSession();
}

/**
 * When each room socket of Pat's page opened, for patPace. Pat keeps one
 * session for the whole file, so his loads keep to its snapshot budget by
 * waiting rather than by a new session.
 */
const patHellos: number[] = [];

/**
 * Waits, before a load of Pat's page, until his session's last minute
 * leaves room for it and a reconnect besides, so a step at many pairs
 * never has a load held past openAt's wait (design 10.4).
 */
async function patPace(): Promise<void> {
  const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
  const recent = patHellos.filter((at) => at > Date.now() - windowMs);
  const room = sessionCount - 2;
  if (recent.length < room) return;
  const wait = recent[recent.length - room]! + windowMs - Date.now() + 250;
  console.log(`Pat's page waits ${Math.round(wait / 1000)} s for his session's snapshot budget`);
  await pat.waitForTimeout(wait);
}

/** Every waiting springing settled and every trap armed again with its uses back, so each size starts from the same alerts. */
async function settleTraps(): Promise<void> {
  for (const [id, trap] of Object.entries(dmSocket.state?.traps ?? {})) {
    for (const due of trap.rig?.due ?? []) await ops.send({ t: "trap.settle", trapId: id, due: due.id });
    if (trap.rig?.usesLeft !== undefined) await ops.send({ t: "trap.update", trapId: id, patch: { rig: { usesLeft: NEEDLE_USES } } });
    if (trap.state !== "armed") await ops.send({ t: "trap.update", trapId: id, patch: { state: "armed" } });
  }
}

/** The page's cards for springings that settled are gone. One stands a moment longer, and Fit the map keeps clear of it. */
async function settledCardsLeave(page: Page): Promise<void> {
  await waitFor("the settled trap cards to leave", async () => (await page.getByRole("group", { name: /went off$/ }).count()) === 0 ? true : null);
}

/** Sets a trap off on Thorn by hand, and arms it again. */
async function spring(trapId: string): Promise<void> {
  await ops.send({ t: "trap.spring", trapId, tokenIds: [run.ids.thorn] });
  await ops.send({ t: "trap.update", trapId, patch: { state: "armed" } });
}

/** Thorn back at 5,5 on the ground, off any mount. */
async function resetThorn(): Promise<void> {
  await ops.send({ t: "token.detach", tokenId: run.ids.thorn, x: 5, y: 5, elevation: 0 }).catch(() => {});
  await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 5, y: 5, elevation: 0 } });
}

/** Pat walks Thorn across the trip wire, which the server sets off on the walk. */
async function patCrosses(): Promise<void> {
  await ops.send({ t: "trap.update", trapId: run.traps.wire, patch: { state: "armed" } });
  await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 15, y: 5, elevation: 0 } });
  await patOps.send({ t: "token.move", tokenId: run.ids.thorn, x: 15, y: 8 });
}

/** A fresh fight on Thorn's turn, so his walked path starts empty. */
/** Ends the fight and starts it again on Thorn's turn. It returns the new fight's first entry, for a caller that reads the DM's socket after it (fightSeen). */
async function restartFight(): Promise<string> {
  await ops.endFight();
  const first = uuidv7();
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: first, tokenId: run.ids.thorn, value: 18 },
      { id: uuidv7(), tokenId: run.ids.goblin, value: 14 },
      { id: uuidv7(), tokenId: run.ids.horse, value: 12 },
      { id: uuidv7(), tokenId: run.ids.boss, value: 9 },
    ],
  });
  await ops.send({ t: "encounter.next" });
  return first;
}

/** Waits until the DM's socket shows the fight whose first entry is `first`. The ops socket's answers can come before it, and a read of that socket would find the old fight's ids or none. */
async function fightSeen(first: string): Promise<void> {
  await waitFor("the DM's socket on the new fight's first turn", () => (dmSocket.state?.encounter?.activeEntryId === first ? true : null));
}

/** The long wall at x 13 with its door locked, or back to the short wall with the door closed. */
async function setWall(long: boolean): Promise<void> {
  const edges: { key: string; feature: unknown }[] = [];
  for (let y = 0; y < BOUNDS.h; y++) {
    if (y === 10) edges.push({ key: "13,10,w", feature: { kind: "door", state: long ? "locked" : "closed", secret: false, discovered: false } });
    else if (y < 8 || y > 12) edges.push({ key: `13,${y},w`, feature: long ? { kind: "wall" } : null });
  }
  await ops.send({ t: "build.edge", sceneId: run.sceneId, edges });
}

/** The page's own toasts with these words, by their mark: the live region that speaks them is hidden and holds the same words. */
function toasts(page: Page, words: RegExp): Locator {
  return page.locator("[data-toast]").filter({ hasText: words }).filter({ visible: true });
}

/** Answers the lasting notice that Thorn is down with its OK, where one shows, as Pat does before he taps the map: on the smallest screen it stands over Thorn's token. */
async function okLifeNotice(page: Page): Promise<void> {
  const notice = page.locator("[data-rvtt-life-notices]");
  if ((await notice.count()) === 0) return;
  await notice.getByRole("button", { name: /^OK/ }).click();
  await notice.waitFor({ state: "detached" });
}

/** Measures the toast `cause` brings, by its words, as `screen`, alone on the page, and dismisses it. */
async function toastScreen(sweep: Sweep, page: Page, screen: string, words: RegExp, cause: () => Promise<unknown>): Promise<void> {
  await dismissToasts(page);
  await cause();
  const toast = toasts(page, words);
  if (await shows(toast.first())) await sweep.measure(page, screen, toast);
  else await sweep.missing(page, screen, `no toast read ${words}`);
  await dismissToasts(page);
}

/**
 * An undo another's change overtook, and so refused, as `page` presses Ctrl+Z: `mine` moves Thorn, and `theirs` moves
 * him after. The page undoes the head its own history names, so a page still a batch behind the op sockets names one
 * the room has moved past, and the room refuses it as a changed history instead. That refusal comes behind the
 * batches the page lacked, on its own socket, so the page has caught up by then and its second Ctrl+Z is the one meant.
 */
async function refusedUndo(page: Page, mine: OpSocket, theirs: OpSocket): Promise<void> {
  // From his place on the ground, so neither move meets the pit or a ledge.
  await resetThorn();
  await mine.send({ t: "token.move", tokenId: run.ids.thorn, x: 5, y: 6 });
  await theirs.send({ t: "token.move", tokenId: run.ids.thorn, x: 5, y: 5 });
  const behind = toasts(page, /^Play history changed\./);
  for (let i = 0; i < 2; i++) {
    await escapeAll(page);
    await page.keyboard.press("Control+z");
    // toastScreen says it if neither shows.
    if (!(await shows(toasts(page, /^Could not undo/).or(behind).first())) || !(await visible(behind))) return;
    // The last pass leaves its toast up: dismissing it would make toastScreen report "no toast read" and hide why none showed.
    if (i === 0) await dismissToasts(page);
  }
}

/** A roll of Perception with its d20, by `who`'s token, which every viewer sees. */
function rollFor(socket: OpSocket, who: string): Promise<unknown> {
  return socket.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d20+3", label: "Perception", creature: { tokenId: who } }] });
}

/** A pane's fields' notes as they show for a cleared name and dice that do not read, each left by Enter, and then those fields as they were. */
async function notesScreen(sweep: Sweep, page: Page, pane: Locator): Promise<void> {
  const name = pane.locator('input[aria-label="Name"]');
  const dice = pane.locator('input[aria-label="Damage dice"]').first();
  if (!(await visible(name)) || !(await visible(dice))) return sweep.missing(page, "trap-pane-notes", "the pit's pane has no Name or Damage dice field");
  const was = { name: await name.inputValue(), dice: await dice.inputValue() };
  await name.fill("");
  await name.press("Enter");
  await dice.fill("2d");
  await dice.press("Enter");
  const notes = (await shows(pane.getByText("A trap needs a name."))) && (await shows(pane.getByText(/^Not a dice formula/)));
  if (notes) await sweep.measure(page, "trap-pane-notes", pane);
  else await sweep.missing(page, "trap-pane-notes", "Enter on a cleared name and on 2d gave no notes");
  await name.fill(was.name);
  await name.press("Enter");
  await dice.fill(was.dice);
  await dice.press("Enter");
}

/** Unfolds every group of a pane, each fold once. Menus and pop-ups are not folds. */
async function unfoldAll(root: Locator): Promise<void> {
  const done = new Set<string>();
  for (let i = 0; i < 24; i++) {
    const folded = root.locator("button[aria-expanded=false]:not([aria-haspopup])");
    const n = await folded.count();
    let next: ElementHandle | null = null;
    for (let k = 0; k < n && !next; k++) {
      const b = folded.nth(k);
      const label = (await b.getAttribute("aria-label")) ?? (await b.innerText());
      if (done.has(label) || /^(More|Add|Start from|Party level)/.test(label)) continue;
      done.add(label);
      next = await b.elementHandle();
    }
    if (!next) return;
    await next.click();
    // The fold itself, not the nth folded one, which is another once it opens.
    const fold = next;
    await waitFor("the group to unfold", async () => ((await fold.getAttribute("aria-expanded")) !== "false" ? true : null), SHOWS_MS);
    await fold.dispose();
  }
}

/**
 * Waits until the alerts column draws the same box and the same cards for
 * five frames and 150 ms running, at most `ms`: a card opened in it is
 * measured on the next frame, and the cards may then stand over the tool's
 * options or go over the screen.
 */
async function columnSettled(page: Page, ms = 3_000): Promise<void> {
  const settled = await page.evaluate((limit) => {
    type El = { parentElement: El | null; hidden: boolean; getAttribute(n: string): string | null; getBoundingClientRect(): { top: number; height: number; width: number } };
    const g = globalThis as unknown as { document: { querySelector(s: string): El | null }; getComputedStyle(e: El): { display: string }; performance: { now(): number }; requestAnimationFrame(f: () => void): void };
    const box = (el: El | null | undefined) => {
      const r = el?.getBoundingClientRect();
      return r ? `${r.top} ${r.height} ${r.width}` : "none";
    };
    // The cards' box as markColumn finds it, and the column around it.
    const look = () => {
      let cards = g.document.querySelector("[data-alert]")?.parentElement ?? null;
      while (cards && g.getComputedStyle(cards).display === "contents") cards = cards.parentElement;
      return `${cards?.hidden} ${cards?.parentElement?.getAttribute("role")} ${box(cards)} ${box(cards?.parentElement)}`;
    };
    return new Promise<boolean>((resolve) => {
      const start = g.performance.now();
      let last = look();
      let since = start;
      let frames = 0;
      const tick = () => {
        const now = g.performance.now();
        const seen = look();
        if (seen !== last) {
          last = seen;
          since = now;
          frames = 0;
        } else frames++;
        if (frames >= 5 && now - since >= 150) resolve(true);
        else if (now - start > limit) resolve(false);
        else g.requestAnimationFrame(tick);
      };
      g.requestAnimationFrame(tick);
    });
  }, ms);
  assert.ok(settled, `the alerts column still moved ${ms} ms after the card opened`);
}

/** Marks the alerts column, the box that holds the alert cards (each kind marked `data-alert`), for measuring it as one root. */
async function markColumn(page: Page): Promise<Locator | null> {
  const marked = await page.evaluate(() => {
    type El = { parentElement: El | null; setAttribute(n: string, v: string): void; removeAttribute(n: string): void; getBoundingClientRect(): { height: number } };
    const g = globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<El> }; getComputedStyle(e: El): { display: string } };
    for (const e of Array.from(g.document.querySelectorAll("[data-alignment-column]"))) e.removeAttribute("data-alignment-column");
    const first = g.document.querySelectorAll("[data-alert]")[0];
    let col = first?.parentElement ?? null;
    while (col && g.getComputedStyle(col).display === "contents") col = col.parentElement;
    if (!col || col.getBoundingClientRect().height < 2) return false;
    col.setAttribute("data-alignment-column", "");
    return true;
  });
  return marked ? page.locator("[data-alignment-column]") : null;
}

/**
 * Where the squares traps' names point, in page px: the middle of the top
 * edge of each zone's top rectangle (features/traps/TrapLayer.tsx
 * trapNamePill). A player sees the found needle trap's, the DM both.
 */
async function trapPoints(page: Page, dmView: boolean): Promise<PillPoint[]> {
  const needle = { words: "Poisoned Needle", at: await pagePoint(page, BOUNDS, { x: 15.5, y: 2 }) };
  return dmView ? [needle, { words: "Hidden Pit", at: await pagePoint(page, BOUNDS, { x: 11, y: 6 }) }] : [needle];
}

/** Whether a tap at a cell's middle would land on the map, not on a window or a sheet over it. */
async function canvasAt(page: Page, cell: { x: number; y: number }): Promise<boolean> {
  return canvasAtWorld(page, { x: cell.x + 0.5, y: cell.y + 0.5 });
}

/** Whether a tap at a world point (in cells) would land on the map. */
async function canvasAtWorld(page: Page, world: { x: number; y: number }): Promise<boolean> {
  const p = await pagePoint(page, BOUNDS, world);
  return page.evaluate(([x, y]) => (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { tagName: string } | null } }).document.elementFromPoint(x, y)?.tagName === "CANVAS", [p.x, p.y] as const);
}

/**
 * Moves the map where a bar, a band or a sheet covers a world point (in
 * cells), so a step's tap there lands on the map, and gives whether it
 * does. The taller chrome of a larger interface size can cover a cell
 * that a step taps and today's sizes leave clear
 * (docs/design/design-v1-interface-sizes.md 6.6). Where the point is
 * clear it does nothing. Else a middle-button drag, which moves the map
 * with any tool and on touch pages too (canvas/Stage.tsx), carries the
 * point to the clear map nearest that map's middle, starting on clear
 * map. The camera's bounds may stop it short, so it tries again from
 * where it stopped, and a point still covered is the step's to report.
 */
async function clearAt(page: Page, world: { x: number; y: number }): Promise<boolean> {
  for (let tries = 0; tries < 3; tries++) {
    if (await canvasAtWorld(page, world)) return true;
    const from = await pagePoint(page, BOUNDS, world);
    const clear = await page.evaluate(() => {
      const g = globalThis as unknown as { innerWidth: number; innerHeight: number; document: { elementFromPoint(x: number, y: number): { tagName: string } | null } };
      const found: { x: number; y: number }[] = [];
      for (let y = 8; y < g.innerHeight - 8; y += 12) for (let x = 8; x < g.innerWidth - 8; x += 12) if (g.document.elementFromPoint(x, y)?.tagName === "CANVAS") found.push({ x, y });
      return found;
    });
    if (clear.length === 0) return false;
    const middle = { x: clear.reduce((n, p) => n + p.x, 0) / clear.length, y: clear.reduce((n, p) => n + p.y, 0) / clear.length };
    const near = (a: { x: number; y: number }) => Math.hypot(a.x - middle.x, a.y - middle.y);
    const to = clear.reduce((best, p) => (near(p) < near(best) ? p : best));
    const by = { x: to.x - from.x, y: to.y - from.y };
    const size = page.viewportSize()!;
    // The drag starts on clear map and ends inside the window, nearest the clear map's middle first.
    const start = [...clear].sort((a, b) => near(a) - near(b)).find((p) => p.x + by.x >= 4 && p.x + by.x <= size.width - 4 && p.y + by.y >= 4 && p.y + by.y <= size.height - 4);
    if (!start) return false;
    await page.mouse.move(start.x, start.y);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(start.x + by.x / 4, start.y + by.y / 4, { steps: 4 });
    await page.mouse.move(start.x + by.x, start.y + by.y, { steps: 12 });
    await page.mouse.up({ button: "middle" });
  }
  return canvasAtWorld(page, world);
}

/** Selects a token by a tap on its cell, clear of the chrome first (clearAt), and returns its window. */
async function selectToken(page: Page, name: string, cell: { x: number; y: number }): Promise<Locator | null> {
  await clearAt(page, { x: cell.x + 0.5, y: cell.y + 0.5 });
  await tapCell(page, BOUNDS, cell);
  const bar = page.getByRole("dialog", { name: `${name} actions` });
  return (await shows(bar)) ? bar : null;
}

/**
 * A bar's header: its sticky header, or on a strip that scrolls, whose
 * header scrolls with it (docs/design/design-v1-bar-compact.md 5.4), the row that
 * holds its Close (a group's Deselect all), marked for the measure.
 */
async function barHeader(bar: Locator): Promise<Locator> {
  const sticky = bar.locator("[data-sticky-header]");
  if ((await sticky.count()) > 0) return sticky;
  // A group's bar names its Close "Deselect all".
  const close = bar.getByRole("button", { name: /^(Close|Deselect all)$/ }).first();
  if ((await close.count()) === 0) return sticky;
  await close.evaluate((el) => {
    type El = { parentElement: El | null; getBoundingClientRect(): { width: number }; setAttribute(n: string, v: string): void; closest(s: string): El | null };
    const button = el as unknown as El;
    const width = button.closest("[data-bar-mode]")?.getBoundingClientRect().width ?? 0;
    let row = button.parentElement;
    while (row && row.getBoundingClientRect().width < width * 0.8) row = row.parentElement;
    row?.setAttribute("data-e2e-header", "");
  });
  return bar.locator("[data-e2e-header]");
}

/**
 * Measures a token window's header, play row and group line (where it has
 * one), and keeps where its header stands. An upright phone's bar is
 * measured resting as the strip for its header, and expanded for the
 * rest (docs/design/design-v1-bar-compact.md 11), which it stays.
 */
async function measureWindow(sweep: Sweep, page: Page, screen: string, bar: Locator, headers: HeaderPlace[], groupLine: boolean): Promise<void> {
  if ((await bar.getAttribute("data-bar-state")) === "expanded") {
    await bar.getByRole("button", { name: "Collapse", exact: true }).click();
    await waitFor("the strip", async () => ((await bar.getAttribute("data-bar-state")) === "rest" ? true : null), SHOWS_MS);
  }
  await sweep.measure(page, `${screen}-header`, await barHeader(bar));
  await expandBar(bar);
  await sweep.measure(page, `${screen}-play-row`, bar.locator('[data-bar-row="play"]'));
  if (await visible(bar.getByRole("button", { name: /^More/ }).and(bar.locator('[aria-expanded="false"]')))) {
    await barControl(bar, "Multi-select");
    await sweep.measure(page, `${screen}-more`, bar);
  }
  await sweep.measure(page, `${screen}-group-line`, bar.getByRole("group", { name: "Attached tokens" }), { optional: !groupLine });
  // Back at its top, since a header's place is read against the box it scrolls over.
  await bar.locator("[data-bar-scroll]").evaluate((el) => ((el as unknown as { scrollTop: number }).scrollTop = 0));
  const places = await headerPlaces(bar);
  if (places.length !== 1) await sweep.missing(page, `${screen}-header-place`, `read ${places.length} header places, not 1`);
  headers.push(...places);
}

/**
 * The toolbar's menu of tool tiles where it has one (docs/design/design-v1-tool-options.md
 * 5.1 and 5.2): Setup tools on the phone layout, Tools in the pair, whose
 * second button opens it once its own tool is active.
 */
async function toolMenuScreen(sweep: Sweep, page: Page): Promise<void> {
  const nav = page.locator('nav[aria-label="Tools"]').first();
  const setup = nav.getByRole("button", { name: /^Setup tools/ });
  const buttons = nav.locator("button[data-active]");
  // The toolbar draws its buttons once it has measured its room.
  await waitFor("the toolbar's buttons", async () => ((await visible(setup)) || (await buttons.count()) > 1 ? true : null), SHOWS_MS);
  let name = "Setup tools";
  if (await visible(setup)) await setup.first().click();
  else if ((await buttons.count()) <= 3) {
    name = "Tools";
    const second = buttons.nth(1);
    if ((await second.getAttribute("data-active")) !== "true") await second.click();
    await second.click();
  } else return;
  const menu = page.getByRole("menu", { name });
  if (!(await shows(menu))) {
    await sweep.missing(page, name === "Tools" ? "tools-menu" : "setup-menu", `${name} opened no menu`);
    await escapeAll(page);
    return;
  }
  await sweep.measure(page, name === "Tools" ? "tools-menu" : "setup-menu", page.locator("[data-rvtt-popover]").filter({ has: menu }));
  await escapeAll(page);
  await menu.waitFor({ state: "detached" });
}

/**
 * The shortcut sheet's Toolbar section, whose row for the tool's key grew
 * with the tool cycle (docs/design/design-v1-tool-cycle.md 7). No other file
 * measures the sheet.
 */
async function shortcutSheetScreen(sweep: Sweep, page: Page): Promise<void> {
  await escapeAll(page);
  await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "Shortcuts" });
  if (!(await shows(sheet))) {
    await sweep.missing(page, "shortcut-sheet-toolbar", "? opened no sheet");
    return;
  }
  const section = sheet.getByRole("heading", { name: "Toolbar", exact: true }).locator("xpath=ancestor::section[1]");
  await section.scrollIntoViewIfNeeded();
  await sweep.measure(page, "shortcut-sheet-toolbar", section);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
}

/** The DM's screens at one size. */
/**
 * Each of `root`'s buttons that shows words: its words, how many lines they
 * lay out on, and its box. A label broken inside its button is a fault
 * measureAlignment cannot see (docs/design/design-v1-polish-pass.md 3.5).
 * Words with no box of their own to draw in, a screen reader's alone, are
 * left out.
 */
async function buttonWordLines(root: Locator): Promise<{ words: string; lines: number; l: number; r: number; t: number }[]> {
  return root.evaluate((el) => {
    type Rect = { left: number; right: number; top: number; width: number; height: number };
    type El = { getBoundingClientRect(): Rect; parentElement: El | null; textContent: string | null };
    type Doc = { createRange(): { selectNodeContents(n: unknown): void; getClientRects(): ArrayLike<Rect> }; createTreeWalker(root: unknown, what: number): { nextNode(): El | null } };
    const doc = (globalThis as unknown as { document: Doc }).document;
    const out: { words: string; lines: number; l: number; r: number; t: number }[] = [];
    for (const button of Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<El> }).querySelectorAll("button"))) {
      const box = button.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const tops: number[] = [];
      const walker = doc.createTreeWalker(button, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const host = n.parentElement?.getBoundingClientRect();
        if (!(n.textContent ?? "").trim() || !host || host.width < 2 || host.height < 2) continue;
        const range = doc.createRange();
        range.selectNodeContents(n);
        for (const r of Array.from(range.getClientRects())) if (r.width > 1 && r.height > 1) tops.push(r.top);
      }
      if (tops.length === 0) continue;
      tops.sort((a, b) => a - b);
      // A wrapped line starts a line's height lower. Words a few px apart, in another size or weight, share a line.
      out.push({ words: (button.textContent ?? "").trim(), lines: tops.filter((t, i) => i === 0 || t > tops[i - 1]! + 4).length, l: box.left, r: box.right, t: box.top });
    }
    return out;
  });
}

/**
 * Puts a trap's pane away by its Done, scrolled to the pane's foot first as
 * a thumb scrolls it. Done must take the tap: at 844 x 390 at 130% in a
 * fight, where the turn band leaves a card less than its least height, the
 * card once ran under the toolbar, whose fill took the tap
 * (labelEdit.ts panePlacement). A Done that cannot be tapped is a finding,
 * and the pane then closes by Escape so the rest of the sweep goes on.
 */
async function paneDone(sweep: Sweep, page: Page, pane: Locator, screen: string): Promise<void> {
  const done = pane.getByRole("button", { name: "Done", exact: true });
  await done.evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "end" }));
  const over = await done.evaluate((el) => {
    type Node = { getBoundingClientRect(): { x: number; y: number; width: number; height: number }; contains(n: unknown): boolean; ownerDocument: { elementFromPoint(x: number, y: number): { outerHTML: string } | null } };
    const node = el as unknown as Node;
    const r = node.getBoundingClientRect();
    const top = node.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && node.contains(top) ? null : (top?.outerHTML.slice(0, 80) ?? "nothing on the screen");
  });
  // A click scrolls Done into view its own way, which can lift it under the bars again, so a click that cannot land counts the same.
  const clicked = over === null && (await done.click({ timeout: 3_000 }).then(() => true, () => false));
  if (!clicked) {
    sweep.lines.push(`${sweep.at} ${screen}: Done takes no tap, it stands under ${over ?? "the bars once a click scrolls to it"}`);
    await page.keyboard.press("Escape");
  }
}

async function dmScreens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  const headers: HeaderPlace[] = [];
  // Pat's walk left a springing waiting, whose card could cover a trap.
  await settleTraps();
  await settledCardsLeave(page);
  // The page was fitted clear of that card, and on a phone held sideways that is too small for a trap's name.
  await pressFit(page);
  await sweep.pills(page, "board", { points: await trapPoints(page, true), needPills: true });
  await toolMenuScreen(sweep, page);
  await shortcutSheetScreen(sweep, page);

  // FL5: the real room's More menu, alongside the component fixture at phone widths where Room uses a sheet instead.
  const morePanels = page.getByRole("tablist", { name: "Panels" }).locator('[aria-haspopup="menu"]');
  if (await visible(morePanels)) {
    await morePanels.click();
    const menu = page.getByRole("menu", { name: "More panels" });
    await menu.waitFor();
    await sweep.measure(page, "fl5-more-panels", page.locator("[data-rvtt-popover]").filter({ has: menu }));
    // The Run the table label (panel-groups design 3) is measured whole with the menu's other labels, and it must be there.
    await menu.getByText("Run the table", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
  }

  // The Trap tool's options, its Start from, and its More where the row has one.
  await pickTool(page, "Trap");
  const bar = page.getByRole("toolbar", { name: "Trap options" });
  await bar.waitFor();
  await page.locator('[data-options-line="shown"]').first().waitFor();
  await sweep.measure(page, "trap-tool", bar);
  const startFrom = bar.getByRole("button", { name: /^Start from/ });
  if (await visible(startFrom)) {
    await startFrom.first().click();
    const pop = page.getByRole("dialog", { name: "Start from" });
    await pop.waitFor();
    await sweep.measure(page, "trap-start-from", pop);
    await escapeAll(page);
  }
  const more = bar.getByRole("button", { name: "More options" });
  if (await visible(more)) {
    await more.first().click();
    const pop = page.getByRole("dialog", { name: "More Trap options" });
    await pop.waitFor();
    await sweep.measure(page, "trap-more", pop);
    await escapeAll(page);
  }

  // Each trap's pane, every group unfolded.
  const pane = page.getByRole("dialog", { name: "Edit trap" });
  for (const [which, at] of [
    ["pit", { x: 10.5, y: 6.5 }],
    ["needle", { x: 14.5, y: 2.5 }],
    ["door", { x: 13, y: 10.5 }],
    ["wire", { x: 16, y: 7 }],
  ] as const) {
    await clearAt(page, at);
    const p = await pagePoint(page, BOUNDS, at);
    await page.mouse.click(p.x, p.y);
    if (!(await shows(pane))) {
      await sweep.missing(page, `trap-pane-${which}`, "a tap on the trap opened no pane");
      await escapeAll(page);
      continue;
    }
    // Its header's place as it opens, before an unfolded group scrolls the frame. A pane standing as a sheet has a grab area, and its grabber places its header.
    if (which === "pit") {
      const places = await headerPlaces(pane);
      if (places.length > 0) sweep.seen.add("trap-pane-header-place");
      else if ((await pane.locator("[data-sheet-grab]").count()) === 0) await sweep.missing(page, "trap-pane-header-place", "the pane is no sheet, and its header place was not read");
      headers.push(...places);
    }
    await unfoldAll(pane);
    await sweep.measure(page, `trap-pane-${which}`, pane);
    // Its fields' notes too, which push the groups under them down (live play 18).
    if (which === "pit") await notesScreen(sweep, page, pane);
    if (which === "needle" && PHONE_ROOTS.has(size.name)) await requestScreen(sweep, page, pane);
    if (await visible(pane)) {
      await dismissToasts(page);
      await paneDone(sweep, page, pane, `trap-pane-${which}`);
      await pane.waitFor({ state: "detached" });
    }
  }

  // A toast under the open pane, as a trap goes off on Pat's walk.
  await settleTraps();
  await resetThorn();
  await clearAt(page, { x: 10.5, y: 6.5 });
  const p = await pagePoint(page, BOUNDS, { x: 10.5, y: 6.5 });
  await page.mouse.click(p.x, p.y);
  await pane.waitFor();
  await spring(run.traps.needle);
  await patCrosses();
  const wentOff = toasts(page, /went off/);
  if (await shows(wentOff.first())) await sweep.measure(page, "toast-under-pane", wentOff);
  else await sweep.missing(page, "toast-under-pane", "no toast for the trip wire");
  const dock = page.locator("[data-rvtt-pane-dock]");
  if (await visible(dock)) await sweep.measure(page, "pane-dock", dock);
  const beside = await markColumn(page);
  if (beside) await sweep.measure(page, "alerts-beside-pane", beside);
  await sweep.measure(page, "trap-pane-alerts", pane);
  // A toast over the pane's foot would take the tap.
  await dismissToasts(page);
  await paneDone(sweep, page, pane, "trap-pane-alerts");
  await pane.waitFor({ state: "detached" });
  await pickTool(page, "Select");
  await dismissToasts(page);

  // The DM's other toasts (live play 18): Pat's whisper, an undo Pat's move overtook, and Pat's roll with its die. They come before the group save pages, which leave a computer's Dice tab open, and a roll shows there with no toast.
  const dmId = dmSocket.you?.memberId;
  if (dmId) await toastScreen(sweep, page, "toast-whisper", /altar hums/, () => patOps.send({ t: "log.whisper", to: [dmId], text: "The altar hums." }));
  else await sweep.missing(page, "toast-whisper", "the DM's member id was not known");
  await toastScreen(sweep, page, "toast-refusal", /^Could not undo/, () => refusedUndo(page, ops, patOps));
  await toastScreen(sweep, page, "toast-roll", /Perception/, () => rollFor(patOps, run.ids.thorn));
  await resetThorn();

  // One trap card leaves room for a toast below every drawn card, even on
  // the shortest phone. A full stack is measured separately below.
  await settleTraps();
  await settledCardsLeave(page);
  await patCrosses();
  const underCard = toasts(page, /went off/);
  if (await shows(underCard.first())) {
    await sweep.add(page, "toast-lane", await toastLaneLines(page, `${sweep.at} toast-under-card`));
    if ((await toastsUnderCards(page)) > 0) sweep.seen.add("toast-under-card");
    else if (size.width < size.height && size.width <= 430) await sweep.missing(page, "toast-under-card", "the toast stood under no alert card");
  } else await sweep.missing(page, "toast-under-card", "no toast for the trip wire");
  await dismissToasts(page);

  // The full column must also leave every toast clear of its cards.
  await spring(run.traps.door);
  await spring(run.traps.pit);
  await spring(run.traps.pit);
  await spring(run.traps.needle);
  await patCrosses();
  const wentOff2 = toasts(page, /went off/);
  if (await shows(wentOff2.first())) {
    await sweep.measure(page, "toast-column", wentOff2);
    await sweep.add(page, "toast-lane", await toastLaneLines(page, `${sweep.at} toast-lane`));
  } else await sweep.missing(page, "toast-column", "no toast for the trip wire");
  const column = await markColumn(page);
  if (column) {
    await sweep.measure(page, "alerts-column", column);
    const fold = column.locator("[data-alert] button[aria-expanded=false]").first();
    if (await visible(fold)) {
      // The tapped card itself, held across the tap: once open it no longer matches the locator, and another card
      // may stand open already, so neither tells this tap's card drew open (R6-01). It may leave the page as the
      // cards go over the screen.
      const tapped = (await fold.elementHandle())!;
      // The trip wire's card has just come in at the top and moved the others down.
      await pressSettled();
      await tapped.click();
      await waitFor("the tapped card to draw open", async () => ((await tapped.evaluate((el) => !el.isConnected || el.getAttribute("aria-expanded") === "true")) ? true : null), SHOWS_MS);
      await tapped.dispose();
      // The open card's height is read on the frame after the tap. Where it leaves the first card no room above the tool's options, the cards are asked for as the summary row's tap asks for them. A measure taken sooner read a column still moving, which on a slow CI page folded into its row mid-measure.
      await columnSettled(page);
      const open = await markColumn(page);
      if (!open) await sweep.missing(page, "alerts-column-open", "the card opened in the column folded it into its summary row");
      else {
        await sweep.measure(page, "alerts-column-open", open);
        // Asked for, the cards stand over the tool's options until a tap lands outside them, or over the screen until Close. Let them go, so the summary below starts from the row that tap leaves.
        if (await visible(page.getByRole("dialog", { name: "Alerts" }))) await page.keyboard.press("Escape");
        else if (await canvasAt(page, { x: 4, y: 4 })) await tapCell(page, BOUNDS, { x: 4, y: 4 });
      }
    }
  }
  await dismissToasts(page);

  // An opened first card must itself exceed the column. Extra cards no longer
  // force a summary, so give this card a long note for the summary and overlay cases.
  const wireNote = dmSocket.state?.traps?.[run.traps.wire]?.rig?.note ?? null;
  const tallNote = Array.from({ length: 60 }, (_, i) => `Reset step ${i + 1}`).join("\n");
  await ops.send({ t: "trap.update", trapId: run.traps.wire, patch: { rig: { note: tallNote } } });
  const summary = page.getByRole("button", { name: SUMMARY_NAME });
  try {
    if (await shows(summary.first())) {
      await sweep.measure(page, "alerts-summary", summary.first());
      await summary.first().click();
      const overlay = page.getByRole("dialog", { name: "Alerts" });
      if (await shows(overlay)) await sweep.measure(page, "alerts-overlay", overlay);
      else await sweep.missing(page, "alerts-overlay", "a tap on the summary row showed no alerts");
    } else await sweep.missing(page, "alerts-summary", "the opened first card's long note did not force a summary");
    if (!column && !(await visible(summary))) await sweep.missing(page, "alerts-column", "neither the column nor its summary row showed");
  } finally {
    try {
      await escapeAll(page);
    } finally {
      await ops.send({ t: "trap.update", trapId: run.traps.wire, patch: { rig: { note: wireNote } } });
    }
  }
  // The needle trap's page holds its outcome's fields. Its cone caught no one, so the door trap, which hits the creature that set it off, is set off again for a page that holds Thorn's row, its card new at the column's top.
  if (GROUP_SAVE_AT.has(size.name)) {
    await groupSaveScreen(sweep, page, "group-save", "Poisoned Needle Gauntlet of the Sunless Citadel");
    await spring(run.traps.door);
    await groupSaveScreen(sweep, page, "group-save-row", "Scything Door");
    // The Hidden Pit has no save, so its page holds Apply in its sticky foot from the start (review LP17-HP-1). Under the side panel's 900 px, as on a phone or the desk at 200%, its card is folded among the others.
    if (layoutWidth({ size, scale }) >= theme.layout.wideMinWidth) await groupSaveScreen(sweep, page, "group-save-no-save", "Hidden Pit");
  }

  // The Passive Perception hint as Thorn walks near the needle trap, unfound again.
  const needle = dmSocket.state?.traps?.[run.traps.needle];
  if (needle?.rig) await ops.send({ t: "trap.update", trapId: run.traps.needle, patch: { found: false, rig: { find: needle.rig.find } } });
  await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 10, y: 4, elevation: 0 } });
  await patOps.send({ t: "token.move", tokenId: run.ids.thorn, x: 12, y: 4 });
  const hint = toasts(page, /Passive Perception|notice/i);
  if (await showsWithin(hint.first(), 2_000)) await sweep.measure(page, "toast-hint", hint);
  await ops.send({ t: "trap.update", trapId: run.traps.needle, patch: { found: true } });
  await dismissToasts(page);
  await settleTraps();
  await resetThorn();

  // Thorn's window, the Attach list and Ride's question.
  await pickTool(page, "Select");
  await escapeAll(page);
  const thorn = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (thorn) {
    await measureWindow(sweep, page, "window-thorn", thorn, headers, false);
    const before = dmSocket.state!.characters[run.ids.thornChar]!;
    try {
      // FL-4: differing result widths expose drifting originals, and the two defense lines expose their labels' baselines.
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { stats: { defenses: { fire: "resistant", slashing: "immune" } } } });
      await thorn.getByLabel("HP change", { exact: true }).fill("28 fire + 14 slashing + 10");
      await thorn.getByLabel("HP change", { exact: true }).blur();
      const slip = thorn.locator("[data-damage-summary]");
      await slip.getByText("Immune: Slashing", { exact: true }).waitFor();
      await slip.getByText("Resists: Fire", { exact: true }).waitFor();
      assert.deepEqual(await slip.locator("s").allTextContents(), ["28", "14"]);
      await sweep.measure(page, "fl4-hp-bar", slip);
      await sweep.measure(page, "fl4-defense-lines", slip);
    } finally {
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { stats: before.stats ?? null, ...(!before.stats ? { actor: { initBonus: before.actor.initBonus, passivePerception: before.actor.passivePerception } } : {}) } });
    }
    for (const [screen, value] of [["fl4-hp-heal", "+5"], ["fl4-hp-temp", "t5"]] as const) {
      await thorn.getByLabel("HP change", { exact: true }).fill(value);
      await thorn.getByLabel("HP change", { exact: true }).blur();
      await sweep.measure(page, screen, thorn.locator("[data-damage-summary]"));
    }
    await thorn.getByLabel("HP change", { exact: true }).fill("");
    // An upright phone's bar expanded from the strip, whole (docs/design/design-v1-bar-compact.md 5), as measureWindow leaves it.
    if ((await thorn.getAttribute("data-bar-state")) === "expanded") await sweep.measure(page, "window-expanded", thorn);
    const attach = await barControl(thorn, "Attach");
    await attach.click();
    const sheet = page.getByRole("dialog", { name: "Attach Thorn" });
    await sheet.waitFor();
    await sweep.measure(page, "attach-list", sheet);
    await sheet.getByRole("button", { name: "Ride Warhorse" }).click();
    await sheet.getByRole("radiogroup").first().waitFor();
    await sweep.measure(page, "attach-ride", sheet);
    await escapeAll(page);
  } else await sweep.missing(page, "window-thorn", "a tap on Thorn opened no window");

  // The goblin's window, a holder's line, then the group window.
  const goblin = await selectToken(page, "Goblin", { x: 9, y: 3 });
  if (goblin) {
    await measureWindow(sweep, page, "window-goblin", goblin, headers, true);
    await sweep.add(page, "holder-line", await leadLines(goblin.getByRole("group", { name: "Attached tokens" }), ["Carrying", "Dragging"], `${sweep.at} holder-line`));
    const multi = await barControl(goblin, "Multi-select");
    await multi.click();
    await clearAt(page, { x: 4.5, y: 4.5 });
    await tapCell(page, BOUNDS, { x: 4, y: 4 });
    // The prisoner too where the window leaves its cell clear, as on a short screen it may not.
    if (await canvasAt(page, { x: 10, y: 3 })) await tapCell(page, BOUNDS, { x: 10, y: 3 });
    const group = page.locator('[role="dialog"][data-bar-mode]');
    if (await shows(group.first())) {
      // FL-3: both group entry points show mixed typed damage at every measured size.
      await group.first().getByLabel("HP change", { exact: true }).fill("11 cold + 3 fire");
      await group.first().getByLabel("HP change", { exact: true }).blur();
      await measureWindow(sweep, page, "window-group", group.first(), headers, false);
      await sweep.measure(page, "fl4-hp-group", group.first().locator("[data-damage-summary]"));
      // The group's bar expanded from its strip on an upright phone.
      if ((await group.first().getAttribute("data-bar-state")) === "expanded") await sweep.measure(page, "group-expanded", group.first());
      await openTracker(page);
      const several = page.locator("[data-together]").filter({ hasText: /\d selected:/ }).last();
      await several.getByLabel("HP change", { exact: true }).fill("11 cold + 3 fire");
      await several.getByLabel("HP change", { exact: true }).blur();
      await sweep.measure(page, "tracker-group-hp", several);
      const trackerSheet = page.locator("dialog[data-rvtt-sheet]").filter({ has: page.locator(TURN_BOX) });
      if (await visible(trackerSheet)) await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Deselect all" }).first().click();
    } else await sweep.missing(page, "window-group", "Multi-select and two taps opened no group window");
    await escapeAll(page);
  } else await sweep.missing(page, "window-goblin", "a tap on the goblin opened no window");

  // Snap off (docs/design/design-v1-snap-off.md 9): a placed token's bar gains Snap to grid, and Place freely once is pressed. Both are under More. The mule carries nothing that would take the tap, and the outline is canvas, which no DOM check reads.
  await ops.send({ t: "token.update", tokenId: run.ids.mule, patch: { drawnAt: { x: 8.25, y: 7.75 } } });
  await waitFor("the mule drawn off its square", () => (dmSocket.state?.tokens[run.ids.mule]?.nudge ? true : null));
  try {
    // The group above leaves Multi-select on at some sizes, where a tap adds the mule to a group instead of opening its own bar.
    const done = page.getByRole("button", { name: "Done", exact: true });
    if (await visible(done)) await done.click();
    await escapeAll(page);
    const placed = await selectToken(page, "Pack mule", { x: 8, y: 8 });
    if (placed) {
      const place = await barControl(placed, "Place freely once");
      const snap = placed.getByRole("button", { name: "Snap to grid", exact: true });
      if ((await place.count()) === 0 || (await snap.count()) === 0) await sweep.missing(page, "snapoff-snap-row", "the bar of a placed mule has no Place freely once or no Snap to grid");
      else {
        await sweep.measure(page, "snapoff-snap-row", placed);
        await place.click();
        await waitFor("Place freely once pressed", async () => ((await place.getAttribute("aria-pressed")) === "true" ? true : null), SHOWS_MS);
        await sweep.measure(page, "snapoff-pressed-row", placed);
        await pressSettled();
        await place.click();
      }
    } else await sweep.missing(page, "snapoff-snap-row", "a tap on the placed mule opened no window");
  } finally {
    await escapeAll(page);
    await ops.send({ t: "token.update", tokenId: run.ids.mule, patch: { drawnAt: null } });
  }

  // A rider's window: Thorn on the warhorse, steering it.
  await ops.send({ t: "token.attach", tokenId: run.ids.thorn, to: run.ids.horse, kind: "ride", steer: true, x: 6, y: 5, elevation: 0 });
  const rider = await selectToken(page, "Thorn", { x: 6, y: 5 });
  if (rider) await measureWindow(sweep, page, "window-rider", rider, headers, true);
  else await sweep.missing(page, "window-rider", "a tap on the mounted Thorn opened no window");
  await escapeAll(page);
  await resetThorn();

  // A dying Thorn's strip, Crit in its quick row where it fits (docs/design/design-v1-bar-compact.md 3.3), on the upright phones the design measured. The row is the strip's content, measured wherever the strip draws one.
  if (PHONE_ROOTS.has(size.name)) {
    await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "damage", amount: 30 } });
    await waitFor("Thorn at 0 HP", () => (dmSocket.state?.characters[run.ids.thornChar]?.actor.hp.cur === 0 ? true : null));
    const dying = await selectToken(page, "Thorn", { x: 5, y: 5 });
    if (dying) {
      const row = dying.locator("[data-rest-row]");
      await sweep.measure(page, "rest-crit", row, { optional: (await row.count()) === 0 });
    } else await sweep.missing(page, "rest-crit", "a tap on the dying Thorn opened no window");
    await escapeAll(page);
    await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "heal", amount: 30 } });
  }

  if (GROUP_SAVE_AT.has(size.name)) {
    // FL-4: panel and character pages share the entry, but have different available widths.
    const panel = await ic2TokenPanel(page, "Goblin", "Goblin", { x: 9, y: 3 });
    for (const [screen, host] of [["fl4-hp-panel", panel], ["fl4-hp-character", null]] as const) {
      const target = screen === "fl4-hp-character" ? await thornsPage(page) : host;
      if (!target) { await sweep.missing(page, screen, "the HP page did not open"); continue; }
      const field = target.getByLabel("HP change", { exact: true });
      await field.fill("28 fire + 14 slashing + 10");
      await field.blur();
      await sweep.measure(page, screen, target.locator("[data-damage-summary]"));
      await field.fill("");
      await closeSheets(page);
      await escapeAll(page);
    }
  }

  await outlinerScreen(sweep, page, "fe-outliner-dm");

  if (headers.length === 0) await sweep.missing(page, "headers", "no header place was read");
  await sweep.add(page, "headers", headerLines(headers, `${sweep.at} headers`));
}

/** A panel by its title: the side panel's tab where the page has one, else the Panels sheet's. */
async function openPanelOf(page: Page, title: string): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await visible(tabs)) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await visible(sheet)) return sheet;
  await closeSheets(page);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** pv-a: the sizes where the sweep measures the whole Fog and vision group on a per-player scene, as docs/design/design-v1-per-player-vision.md 11 asks. */
const VISION_SECTION_AT = new Set([...PHONE_ROOTS, ...DESKS]);

/**
 * pv4: per-player vision's settings in Fog and vision
 * (docs/design/design-v1-per-player-vision.md 7.1 and 11): the Sight row, and who
 * sees for themselves with Pat unticked, listed off, and asked about as the
 * DM unticks him. The scene is made per player with vision and fog off, so
 * nothing Pat sees changes, and whole party again after. At
 * VISION_SECTION_AT's sizes the whole section is measured first with
 * vision on (pv-a), so Custom with its fold open and the rows that lend
 * sight to Pat show too: Pat's page is closed by then, and the fold back
 * to whole party empties the list.
 */
/** The sizes where the sweep measures Scene settings' Export with Export as VTT file open (docs/design/design-v1-uvtt-export.md 9). */
const VTT_EXPORT_AT = new Set(["390x844", "320x568", ...DESKS]);

/** Scene settings' Export: its two buttons, which wrap at 320 px, then Export as VTT file's options open. */
async function vttExportScreens(sweep: Sweep, page: Page): Promise<void> {
  await escapeAll(page);
  const panel = await openPanelOf(page, "Scenes");
  const section = panel.locator("section").filter({ has: page.getByRole("heading", { name: "Export", exact: true }) }).last();
  const open = section.getByRole("button", { name: "Export as VTT file…", exact: true });
  if (!(await shows(open))) {
    await sweep.missing(page, "vtt-export", "Scene settings showed no Export as VTT file");
    await escapeAll(page);
    return;
  }
  await open.scrollIntoViewIfNeeded();
  await sweep.measure(page, "export-buttons", section);
  await open.click();
  await section.getByRole("radiogroup", { name: "Version", exact: true }).waitFor();
  await section.scrollIntoViewIfNeeded();
  await sweep.measure(page, "vtt-export", section);
  await shots.take(page, `alignment-${sweep.at}-vtt-export`);
  await section.getByRole("button", { name: "Close", exact: true }).click();
  await escapeAll(page);
}

/**
 * SB2: the monster editor's top box (docs/design/design-v1-stat-block-file.md
 * 2) with a stat block file's read-back, with a refusal's lines, and with
 * the outline files dragged over it show, at the upright phones and the
 * computer. The files are core's sample block through core's own writer.
 */
const STAT_BLOCK_FILE_AT = new Set([...PHONE_ROOTS, ...DESKS]);

function statBlockFilePayload(block: Record<string, unknown>, over: Record<string, unknown> = {}): { name: string; mimeType: string; buffer: Buffer } {
  const file = { format: STAT_BLOCK_FILE_FORMAT, version: STAT_BLOCK_FILE_VERSION, system: "dnd5e", schemaVersion: STAT_BLOCK_SCHEMA_VERSION, statBlock: { ...sampleStatBlock(), ...block }, ...over };
  const written = writeStatBlockFile(file as StatBlockFile);
  return { name: "hedge-raccoon.statblock.json", mimeType: "application/json", buffer: Buffer.from(written.ok ? written.text : JSON.stringify(file)) };
}

async function statBlockFileScreens(sweep: Sweep, page: Page): Promise<void> {
  await escapeAll(page);
  const panel = await openPanelOf(page, "Monsters");
  // An earlier screen may have left the panel on a monster's page.
  const back = panel.getByRole("button", { name: "Back to Monsters", exact: true });
  if (await visible(back)) await back.click();
  const open = panel.getByRole("button", { name: "New monster…", exact: true });
  if (!(await shows(open))) {
    await sweep.missing(page, "sbf-read", "the Monsters panel showed no New monster");
    await escapeAll(page);
    return;
  }
  await open.click();
  const editor = page.getByRole("dialog", { name: "New monster" });
  await editor.waitFor();
  const box = editor.locator("section").filter({ has: page.getByText("Paste a stat block", { exact: true }) }).last();
  const input = editor.getByRole("button", { name: "Open a stat block file", exact: true });
  await input.setInputFiles(statBlockFilePayload({}, { srd: { version: "5.2.1", id: "goblin-warrior" } }));
  await box.getByRole("status").getByText(/^Read Hedge Raccoon from the file\./).waitFor();
  await sweep.measure(page, "sbf-read", box);
  await input.setInputFiles(statBlockFilePayload({ type: 7, size: "colossal" }));
  await box.getByRole("alert").getByText("This file could not be read.", { exact: true }).waitFor();
  await sweep.measure(page, "sbf-refused", box);
  // Files dragged over the editor, as a drag from the desktop's arrives: an event that holds a file, aimed at the box.
  const dragged = (type: string) =>
    box.evaluate((el, eventType) => {
      const g = globalThis as unknown as { DataTransfer: new () => { items: { add(f: unknown): void } }; File: new (parts: string[], name: string) => unknown; DragEvent: new (type: string, init: { dataTransfer: unknown; bubbles: boolean; cancelable: boolean; relatedTarget: null }) => unknown };
      const dt = new g.DataTransfer();
      dt.items.add(new g.File(["{}"], "hedge-raccoon.statblock.json"));
      (el as unknown as { dispatchEvent(e: unknown): boolean }).dispatchEvent(new g.DragEvent(eventType, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget: null }));
    }, type);
  await dragged("dragenter");
  await box.getByText("Drop the file to read it", { exact: true }).waitFor();
  await sweep.measure(page, "sbf-drop", box);
  await dragged("dragleave");
  await box.getByText("Drop the file to read it", { exact: true }).waitFor({ state: "detached" });
  // The draft holds the read block. Escape then closes a phone's Monsters sheet.
  await throwAway(page, editor);
  await escapeAll(page);
}

async function visionScreens(sweep: Sweep, page: Page, size: Size): Promise<void> {
  const sceneId = run.sceneId;
  // Fog stays off, as the room has it: turning vision on would turn it on too, and fog would hide from Pat what the next size's screens show him.
  const sight = (perPlayer: boolean, on = false) => ops.send({ t: "scene.update", sceneId, patch: { fogEnabled: false, vision: { on, light: "bright", perPlayer } } });
  try {
    await escapeAll(page);
    if (VISION_SECTION_AT.has(size.name)) {
      await sight(true, true);
      const panel = await openPanelOf(page, "Scenes");
      // Setup, so folded on a phone (docs/design/design-v1-scenes-reorg.md 3).
      await openSceneGroup(panel, "Fog and vision");
      const lends = panel.getByText("Lends its sight to Pat");
      if (await shows(lends.first())) {
        const section = panel.locator("[data-vision-sight]").locator("xpath=ancestor::*[@data-panel-group][1]");
        await section.scrollIntoViewIfNeeded();
        await sweep.measure(page, "vision-section", section);
      } else await sweep.missing(page, "vision-section", "the Fog and vision group on a per-player scene with vision on named no creature lending its sight to Pat");
      await escapeAll(page);
    }
    await sight(true);
    const panel = await openPanelOf(page, "Scenes");
    await openSceneGroup(panel, "Fog and vision");
    const row = panel.locator("[data-vision-sight]");
    if (!(await shows(row))) {
      await sweep.missing(page, "vision-sight", "the Scenes panel showed no Sight row");
      return;
    }
    await row.scrollIntoViewIfNeeded();
    await sweep.measure(page, "vision-sight", row);
    const list = panel.getByRole("group", { name: "Who sees for themselves" });
    await list.scrollIntoViewIfNeeded();
    await sweep.measure(page, "vision-holders", list);
    await ops.send({ t: "vision.holders", sceneId, on: [run.patId] });
    await ops.send({ t: "vision.holders", sceneId, on: [] });
    const off = list.getByText("Pat sees here only through creatures that share sight and characters in the party that nobody plays yet.");
    if (await shows(off)) await sweep.measure(page, "vision-holders-off", list);
    else await sweep.missing(page, "vision-holders-off", "Pat's entry turned off showed no line");
    await ops.send({ t: "vision.holders", sceneId, on: [run.patId] });
    const box = list.getByRole("checkbox", { name: "Pat" });
    await waitFor("Pat ticked", async () => ((await box.isChecked()) ? true : null), SHOWS_MS);
    await box.click();
    const question = list.getByRole("group", { name: "Untick Pat?" });
    if (await shows(question)) {
      await question.scrollIntoViewIfNeeded();
      await sweep.measure(page, "vision-untick", list);
      await pressSettled();
      await question.getByRole("button", { name: "Cancel", exact: true }).click();
    } else await sweep.missing(page, "vision-untick", "an untick asked nothing");
  } finally {
    await sight(false);
    await escapeAll(page);
  }
}

/**
 * DG-C: New scene's Builder form, its Dungeon form, and the Generate a
 * dungeon dialog once its first preview has drawn
 * (docs/design/design-v1-dungeon-generator.md 4.2 and 4.7), with Custom's
 * Across and Down showing. Nothing is made: the dialog is cancelled.
 */
/** Waits until `el`'s box holds still over two reads a frame apart, as a layout measured by a ResizeObserver settles after a resize. */
async function settled(el: Locator): Promise<void> {
  let last = "";
  await waitFor("the layout to hold still", async () => {
    const box = JSON.stringify(await el.boundingBox());
    const still = box === last;
    last = box;
    if (!still) await twoFrames(el);
    return still ? true : null;
  }, SHOWS_MS);
}

/**
 * Waits until the side panel's tab row holds still, over two reads two frames apart, where the page draws one. The
 * row fits its tabs again as a badge lands or the room loads, so a row read before then is not the one the
 * measures run on. (More's menu stays open across a new fit now, pages/SideTabs.tsx.)
 */
async function tabRowSettled(page: Page): Promise<void> {
  const list = page.getByRole("tablist", { name: "Panels" });
  const panels = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ });
  await list.or(panels).first().waitFor({ timeout: SHOWS_MS });
  if (!(await visible(list))) return;
  let last = "";
  await waitFor("the tab row to hold still", async () => {
    await twoFrames(list);
    const now = JSON.stringify(await list.getByRole("tab").evaluateAll((tabs) => tabs.map((t) => {
      const box = (t as unknown as { getBoundingClientRect(): { x: number; width: number } }).getBoundingClientRect();
      return [(t as unknown as { textContent: string | null }).textContent, box.x, box.width];
    })));
    const still = now === last;
    last = now;
    return still ? true : null;
  }, SHOWS_MS);
}

/** Two animation frames of `el`'s page. */
function twoFrames(el: Locator): Promise<unknown> {
  return el.page().evaluate(() => {
    // The e2e files compile without the DOM library, so the page's global is typed by hand.
    const win = globalThis as unknown as { requestAnimationFrame(cb: () => void): number };
    const frame = (cb: () => void) => win.requestAnimationFrame(cb);
    return new Promise<void>((done) => frame(() => frame(done)));
  });
}

async function dungeonScreens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  try {
    await escapeAll(page);
    const panel = await openPanelOf(page, "Scenes");
    const form = await openNewScene(panel);
    await form.getByRole("radio", { name: "Builder", exact: true }).check();
    await form.getByRole("button", { name: "Create", exact: true }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "new-scene-builder", form);
    await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
    const generate = form.getByRole("button", { name: "Generate a dungeon…", exact: true });
    await generate.scrollIntoViewIfNeeded();
    await sweep.measure(page, "new-scene-dungeon", form);
    await generate.click();
    const dialog = page.getByRole("dialog", { name: "Generate a dungeon" });
    await dialog.getByRole("radio", { name: "Custom", exact: true }).click();
    if (!(await showsWithin(dialog.getByRole("img", { name: /^Preview of the dungeon/ }), 30_000))) {
      await sweep.missing(page, "dungeon-dialog", "its preview never drew");
      return;
    }
    await sweep.measure(page, "dungeon-dialog", dialog);
    await shots.take(page, `alignment-${sweep.at}-dungeon-dialog`);
    // pe1: the xl card at a smaller computer window too, its preview capped by the body's height (docs/design/design-v1-polish-pass.md 3.4).
    if (size.name === "1440x900" && scale === 1) {
      await page.setViewportSize({ width: 1280, height: 720 });
      try {
        await settled(dialog.getByRole("img", { name: /^Preview of the dungeon/ }));
        await sweep.measure(page, "dungeon-dialog-1280x720", dialog);
        await shots.take(page, `alignment-${sweep.at}-dungeon-dialog-1280x720`);
      } finally {
        await page.setViewportSize({ width: size.width, height: size.height });
      }
      await settled(dialog.getByRole("img", { name: /^Preview of the dungeon/ }));
    }
    // Phase 2's rows: the light line in both states, Secret doors held on Cave, and Look closer's viewer.
    const preview = dialog.getByRole("img", { name: /^Preview of the dungeon/ });
    const keepLit = dialog.getByRole("button", { name: "Keep it lit", exact: true });
    await keepLit.scrollIntoViewIfNeeded();
    await sweep.measure(page, "dungeon-light-line", keepLit.locator("xpath=ancestor::div[2]"));
    await keepLit.click();
    const startDark = dialog.getByRole("button", { name: "Start it dark", exact: true });
    await sweep.measure(page, "dungeon-light-line-kept", startDark.locator("xpath=ancestor::div[2]"));
    await startDark.click();
    await dialog.getByRole("radio", { name: "Cave", exact: true }).click();
    await settled(preview);
    const secrets = dialog.getByRole("slider", { name: "Secret doors" });
    await secrets.scrollIntoViewIfNeeded();
    await sweep.measure(page, "dungeon-secrets-held", secrets.locator("xpath=ancestor::fieldset[1]"));
    await dialog.getByRole("radio", { name: "Dungeon", exact: true }).click();
    await settled(preview);
    await sweep.measure(page, "dungeon-dialog-rows", dialog);
    await dialog.getByRole("button", { name: "Look closer", exact: true }).click();
    const picture = page.getByRole("img", { name: /, the DM view$/ });
    if (await showsWithin(picture, 30_000)) {
      const viewer = page.getByRole("dialog").filter({ has: picture });
      await sweep.measure(page, "dungeon-look-closer", viewer);
      await shots.take(page, `alignment-${sweep.at}-dungeon-look-closer`);
      await viewer.getByRole("button", { name: /^Close/ }).first().click();
      await viewer.waitFor({ state: "detached" });
    } else await sweep.missing(page, "dungeon-look-closer", "Look closer never opened its picture");
    // DG3 (dungeon generator phase 3, 4.1): the room panel in the choices' place, then the edits line under the seed once a room is edited.
    const editRooms = dialog.getByRole("switch", { name: "Edit rooms", exact: true });
    if (await showsWithin(editRooms.and(dialog.locator("button:not([disabled])")), 30_000)) {
      await editRooms.click();
      const roomPanel = dialog.getByRole("region", { name: /^Room \d+$/ });
      await roomPanel.waitFor();
      await sweep.measure(page, "dungeon-room-panel", roomPanel);
      await shots.take(page, `alignment-${sweep.at}-dungeon-room-panel`);
      // The edit flips the room's light, whichever way the plan left it, so it always makes an edit.
      await roomPanel.getByRole("switch", { name: "Lit", exact: true }).click();
      await roomPanel.getByRole("button", { name: "Done", exact: true }).click();
      const line = dialog.locator("[data-edits-line]");
      await line.scrollIntoViewIfNeeded();
      await sweep.measure(page, "dungeon-edits-line", line);
      await removeTwice(line, "Drop edits");
      await line.waitFor({ state: "detached" });
    } else await sweep.missing(page, "dungeon-room-panel", "Edit rooms never came on");
    // DSTOCK (docs/design/design-v1-dungeon-stock.md 6): the Monsters rows stocked at Half with the party editor open, then back to None, so the next size opens as this one did.
    const monsterMarks = dialog.getByRole("radiogroup", { name: "Monsters marks", exact: true });
    const editParty = dialog.getByRole("button", { name: "Edit the party", exact: true });
    const half = monsterMarks.getByRole("radio", { name: "Half", exact: true });
    // A room with no leveled characters holds Monsters at None with the party under it, and a party with a level shows it only above None.
    const held = await editParty.isVisible();
    if (!held) await half.click();
    await editParty.scrollIntoViewIfNeeded();
    await editParty.click();
    if (held) await half.click();
    await settled(preview);
    const stockRows = dialog.locator('[data-choice="monsters"]');
    await stockRows.scrollIntoViewIfNeeded();
    await sweep.measure(page, "dungeon-stocked-rows", stockRows);
    await sweep.measure(page, "dungeon-dialog-stocked", dialog);
    await shots.take(page, `alignment-${sweep.at}-dungeon-dialog-stocked`);
    // The room's characters first, while the party row still shows: with no level among them Monsters is held at None again, else None puts it back.
    await dialog.getByRole("button", { name: "Use the room's characters", exact: true }).click();
    if (!held) await monsterMarks.getByRole("radio", { name: "None", exact: true }).click();
    await settled(preview);
    await dialog.getByRole("radio", { name: "Medium", exact: true }).click();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
  } finally {
    await escapeAll(page);
  }
  await wingScreens(sweep, page);
}

/** The sizes where the sweep measures animated maps' screens: the phones upright and sideways, the tablet and the computer. */
const ANIMMAP_AT = new Set([...PHONE_ROOTS, "844x390", "820x1180", ...DESKS]);

/** The lagoon: a scene whose map is the WebM fixture over its still, made once for the file. */
let lagoon: { sceneId: string; videoId: string } | null = null;

async function lagoonScene(): Promise<{ sceneId: string; videoId: string }> {
  if (lagoon) return lagoon;
  const webm = readFileSync(path.join(ROOT, "e2e", "fixtures", "map-loop.webm"));
  const put = async (kind: "video" | "map", type: string, data: Buffer) => {
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": type }, data });
    assert.ok(res.ok(), `the ${kind} upload answered ${res.status()}`);
    return (await res.json()) as { id: string; width: number; height: number; video?: Record<string, unknown> };
  };
  const video = await put("video", "video/webm", webm);
  const still = await put("map", "image/png", await sharp({ create: { width: video.width, height: video.height, channels: 3, background: { r: 40, g: 90, b: 110 } } }).png().toBuffer());
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Lagoon", bounds: { w: 16, h: 9 }, background: "#2b2b31", fogEnabled: false, autoWalls: "floor", blockMovement: true } });
  // The client sends the video's id with the upload answer's facts, which the server fills again from the row (design 9.2).
  await ops.send({
    t: "scene.setMap",
    sceneId: id,
    map: { assetId: still.id, widthPx: still.width, heightPx: still.height, cellPx: still.width / 16, originPx: { x: 0, y: 0 }, video: { assetId: video.id, widthPx: video.width, heightPx: video.height, ...video.video } },
  });
  lagoon = { sceneId: id, videoId: video.id };
  return lagoon;
}

/**
 * am-a: animated maps' screens (docs/design/design-v1-animated-maps.md 8 and
 * 12): the lagoon's Map and grid group folded and open, with its
 * device line and Use the still only, a video's upload step on the busy
 * button, the still pick when this device cannot read the first frame,
 * This device's Animated maps row, and the Library's film strip tile and
 * its viewer. The DM's page goes back to the players' scene after.
 */
async function animatedMapScreens(sweep: Sweep, page: Page): Promise<void> {
  const { sceneId } = await lagoonScene();
  const webm = readFileSync(path.join(ROOT, "e2e", "fixtures", "map-loop.webm"));
  try {
    await escapeAll(page);
    const panel = await openPanelOf(page, "Scenes");
    await viewScene(panel, sceneId);
    const fold = sceneGroupFold(panel, "Map and grid");
    if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
    await fold.scrollIntoViewIfNeeded();
    await sweep.measure(page, "animmap-map-group-folded", sceneGroup(panel, "Map and grid").locator("xpath=./div[1]"));
    const group = await openSceneGroup(panel, "Map and grid");
    const row = group.locator("[data-setting-row]").filter({ has: page.getByText("Map image", { exact: true }) }).first();
    await group.getByRole("button", { name: "Use the still only", exact: true }).waitFor();
    await row.scrollIntoViewIfNeeded();
    await sweep.measure(page, "animmap-map-image-row", row);
    await sweep.measure(page, "animmap-map-group-open", group);
    await shots.take(page, `alignment-${sweep.at}-animmap-map-group`);

    // A video's upload, held on its first step's percent by a slow upload, then cancelled: the room holds that file already, so nothing is deleted.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 4 * 1024 });
    // The server may answer busy to a video, and the app then sends it again by itself (client/lib/api.ts retryOn503). The browser logs each such answer.
    consoles.dm.allow = [/status of 503 .*\/api\/rooms\/[0-9A-Z]{8}\/assets\?kind=video&name=lagoon\.webm\)$/];
    try {
      await row.locator('input[type="file"]').first().setInputFiles({ name: "lagoon.webm", mimeType: "video/webm", buffer: webm });
      await row.getByText(/^Uploading the video… \d+%$/).waitFor({ timeout: 30_000 });
      // The line's spinner is measured still: a turning one's box grows at 45 degrees, though its ring stays in place.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await sweep.measure(page, "animmap-upload-step", row);
      await page.emulateMedia({ reducedMotion: null });
      await shots.take(page, `alignment-${sweep.at}-animmap-upload-step`);
      await row.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await cdp.detach();
    }

    // This device cannot read the first frame, of the picked file or of its stored copy (docs/design/design-v1-video-turns.md 8): the form's probes' play() refused, as on an iPhone before iOS 17.4.
    await page.evaluate(() => {
      type P = { play(this: { hasAttribute(name: string): boolean }): Promise<void>; __alignPlay?: P["play"] };
      const proto = (globalThis as unknown as { HTMLMediaElement: { prototype: P } }).HTMLMediaElement.prototype;
      proto.__alignPlay ??= proto.play;
      const real = proto.__alignPlay;
      proto.play = function (this: { hasAttribute(name: string): boolean }) {
        return this.hasAttribute("data-animmap-probe") ? Promise.reject(new DOMException("refused", "NotSupportedError")) : real.call(this);
      };
    });
    try {
      await row.locator('input[type="file"]').first().setInputFiles({ name: "lagoon.webm", mimeType: "video/webm", buffer: webm });
      await row.getByText("Pick a still image", { exact: true }).waitFor({ timeout: 30_000 });
      await sweep.measure(page, "animmap-still-pick", row);
      await shots.take(page, `alignment-${sweep.at}-animmap-still-pick`);
      await row.getByRole("button", { name: "Cancel", exact: true }).click();
    } finally {
      await page.evaluate(() => {
        type P = { play: unknown; __alignPlay?: unknown };
        const proto = (globalThis as unknown as { HTMLMediaElement: { prototype: P } }).HTMLMediaElement.prototype;
        if (proto.__alignPlay) proto.play = proto.__alignPlay;
      });
    }
    await viewScene(panel, run.sceneId);
    await closeSheets(page);

    // This device's Animated maps row.
    const menu = await openMenu(page);
    const back = page.getByRole("button", { name: /^Back to Menu/ });
    if (await visible(back)) await back.click();
    await menu.getByRole("button", { name: /^This device/ }).click();
    await openGroup(menu, "Map");
    // The row is radio cards in Map, its legend naming the group (features/device/ThisDevice.tsx).
    const animated = menu.getByRole("group", { name: "Animated maps", exact: true }).locator("xpath=..");
    await animated.scrollIntoViewIfNeeded();
    await sweep.measure(page, "animmap-this-device", animated);
    await shots.take(page, `alignment-${sweep.at}-animmap-this-device`);
    if (await visible(back)) await back.click();
    await closeSheets(page);

    // The Library: the video among the maps as a film strip, then open in the viewer.
    const library = await openPanelOf(page, "Library");
    const maps = library.getByRole("list", { name: "Maps in this room", exact: true });
    const tile = maps.getByRole("button", { name: /^Animated map/ }).first();
    await tile.scrollIntoViewIfNeeded();
    await sweep.measure(page, "animmap-library-maps", maps);
    await shots.take(page, `alignment-${sweep.at}-animmap-library-tile`);
    await tile.click();
    const viewer = page.getByRole("dialog", { name: "Animated map", exact: true });
    await viewer.waitFor();
    await viewer.getByText(/^\d+ × \d+ px, \d+:\d\d/).waitFor();
    await sweep.measure(page, "animmap-library-viewer", viewer);
    await shots.take(page, `alignment-${sweep.at}-animmap-library-viewer`);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await closeSheets(page);
  } finally {
    consoles.dm.allow = [];
    await escapeAll(page);
  }
}

/** The sizes where the sweep measures the Sound panel (docs/design/design-v1-sound-layout.md 10.4): two phones and a computer. */
const SOUND_AT = new Set([...PHONE_ROOTS, ...DESKS]);

/** The room's sounds for Sound's screens, made once: frames of silence, so nothing needs an encoder. */
let soundLibrary: { playlist: string; music: string[]; loops: string[]; effect: string } | null = null;

/** Uploads `ms` of silence as a sound file, at 128 kbps or `kbps`, and gives its asset's id. */
async function uploadSilence(name: string, ms: number, kbps?: number): Promise<string> {
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=sound`, { headers: { Origin: server.origin, "content-type": "audio/mpeg" }, data: Buffer.from(silentFrames(framesFor(ms), { kbps })) });
  assert.ok(res.ok(), `the ${name} upload answered ${res.status()}`);
  return ((await res.json()) as { id: string }).id;
}

async function soundsReady(): Promise<NonNullable<typeof soundLibrary>> {
  if (soundLibrary) return soundLibrary;
  const add = async (name: string, use: "music" | "loop" | "effect", ms: number) => {
    const id = uuidv7();
    await ops.send({ t: "sound.create", id, assetId: await uploadSilence(name, ms), name, use, ms });
    return id;
  };
  // Long names, so the sweep sees them wrap between words at 320 px and 130%.
  const music = [await add("The Prancing Pony at midnight", "music", 31_000), await add("Road", "music", 32_000)];
  const loops = [await add("Rain on the cobblestones", "loop", 3_000), await add("Crowd", "loop", 3_000)];
  const effect = await add("Thunder", "effect", 1_000);
  const playlist = uuidv7();
  await ops.send({ t: "playlist.create", id: playlist, name: "Tavern night", sounds: music, repeat: "all", fade: 5 });
  soundLibrary = { playlist, music, loops, effect };
  return soundLibrary;
}

/** Music and two background sounds playing, as Sound's full screens need. */
async function soundPlaying(): Promise<void> {
  const lib = await soundsReady();
  await ops.send({ t: "sound.stopAll" });
  await ops.send({ t: "music.play", run: uuidv7(), playlistId: lib.playlist, order: lib.music, index: 0, repeat: "all", fade: 5 });
  for (const soundId of lib.loops) await ops.send({ t: "loop.start", id: uuidv7(), soundId, volume: 70 });
}

/** A section of the Sound panel, or any other section or group, by its label. */
function soundSection(panel: Locator, label: string): Locator {
  return panel.getByRole("heading", { name: label, exact: true }).locator("xpath=ancestor::*[self::section or @data-panel-group][1]");
}

/** The playlist maker's pop-up, whichever tab it shows (docs/design/design-v1-sound-layout.md 4.5). */
function makerDialogOf(page: Page): Locator {
  return page.locator("dialog[open]").filter({ has: page.locator("[data-music-maker]") });
}

/** Sound's view row (4.1): picks `view` where it is not shown, and gives that view's root. */
async function soundView(panel: Locator, view: "Now playing" | "Library"): Promise<Locator> {
  const tab = panel.getByRole("tablist", { name: "Sound", exact: true }).getByRole("tab", { name: view, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  const root = panel.locator(`[data-sound-view="${view === "Library" ? "library" : "now"}"]`);
  await root.waitFor();
  return view === "Library" ? root.locator("[data-music-library]") : root;
}

/** Opens the playlist maker by a press on `opener` (a row, New playlist or a More item picked by the caller) and waits for its pop-up. */
async function openMakerFrom(page: Page, opener: Locator): Promise<Locator> {
  await opener.click();
  const dialog = makerDialogOf(page);
  await dialog.waitFor();
  return dialog;
}

/** Closes the playlist maker with Cancel, which asks nothing while the draft has no changes, where one is open. */
async function closeMaker(page: Page): Promise<void> {
  const dialog = makerDialogOf(page);
  if ((await dialog.count()) === 0) return;
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
}

/**
 * sn-d: the DM's Sound panel (docs/design/design-v1-sound-layout.md 4): with
 * nothing playing, with music, two background sounds and the board, the
 * board in Edit, a sound's page, the playlist maker and an upload in the
 * Library view, and with the server's switch off, which a page load reads
 * from /api/config, routed here. The room is left silent.
 */
async function soundScreens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  await soundsReady();
  try {
    await escapeAll(page);
    await ops.send({ t: "sound.stopAll" });
    let panel = await openPanelOf(page, "Sound");
    await panel.locator("[data-music-idle]").waitFor();
    await sweep.measure(page, "sound-panel-silent", panel);

    await soundPlaying();
    await panel.locator("[data-music-track]").waitFor();
    await waitFor("two background volumes", async () => ((await panel.locator("[data-sound-volume]").count()) >= 4 ? true : null));
    await sweep.measure(page, "sound-panel-playing", panel);
    await shots.take(page, `alignment-${sweep.at}-sound-panel-playing`);

    // Only DM devices play (docs/design/design-v1-sound-dm-only.md 11): its reminder under the player, and Table sound with the switch on.
    await ops.send({ t: "room.update", settings: { soundDmOnly: true } });
    const player = panel.locator("[data-sound-player]");
    await player.getByText("Only DM devices play the sound.", { exact: true }).waitFor();
    await player.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-dmonly-player", player);
    const table = soundSection(panel, "Table sound");
    await table.getByRole("switch", { name: "Only DM devices play" }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-dmonly-table", table);
    await shots.take(page, `alignment-${sweep.at}-sound-dmonly-table`);

    const effects = soundSection(panel, "Effects");
    await effects.getByRole("button", { name: "Edit", exact: true }).click();
    await effects.getByRole("button", { name: /^Thunder/ }).waitFor();
    await effects.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-board-edit", effects);
    await effects.getByRole("button", { name: /^Thunder/ }).click();
    await page.getByRole("button", { name: /^Back to Sound/ }).first().waitFor();
    await sweep.measure(page, "sound-sound-page", panel);
    await page.getByRole("button", { name: /^Back to Sound/ }).first().click();
    await soundSection(panel, "Effects").getByRole("button", { name: "Done", exact: true }).click();

    // The playlist maker, a pop-up over the panel (docs/design/design-v1-sound-layout.md 4.5).
    const library = await soundView(panel, "Library");
    const win = await openMakerFrom(page, library.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Tavern night/ }));
    await win.getByRole("heading", { name: "Tavern night", exact: true }).waitFor();
    await sweep.measure(page, "sound-playlist-maker", win);
    await closeMaker(page);

    // An upload in progress under Library's Add music (sound/upload/AddSounds.tsx's rows), held on its percent by a slow upload, then cancelled.
    const music = library.locator('[data-add-sounds="music"]');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 4 * 1024 });
    try {
      await music.locator('input[type="file"]').setInputFiles({ name: "Slow road.mp3", mimeType: "audio/mpeg", buffer: Buffer.from(silentFrames(framesFor(60_000))) });
      const row = music.locator('[data-sound-row="uploading"]').filter({ hasText: /^Uploading Slow road\.mp3… \d+%/ });
      await row.waitFor({ timeout: 30_000 });
      await row.scrollIntoViewIfNeeded();
      await sweep.measure(page, "sound-upload-progress", music);
      await row.getByRole("button", { name: /^Cancel/ }).click();
    } finally {
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await cdp.detach();
    }

    // A refused file on its row under Add effects (sound/upload/AddSounds.tsx's rows), then dismissed. Effects sit on Now playing.
    await soundView(panel, "Now playing");
    const adds = panel.locator('[data-add-sounds="effect"]');
    await adds.locator('input[type="file"]').setInputFiles({ name: "Broken.wav", mimeType: "audio/wav", buffer: Buffer.from("not a sound at all") });
    const refused = adds.locator('[data-sound-row="refused"]');
    await refused.waitFor({ timeout: 15_000 });
    await refused.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-upload-refused", adds);
    await refused.getByRole("button", { name: /^Dismiss/ }).click();

    // This device's Sounds, unmuted and muted (sound/device/DeviceSound.tsx's controls).
    const menu = await openMenu(page);
    const menuBack = page.getByRole("button", { name: /^Back to Menu/ });
    if (await visible(menuBack)) await menuBack.click();
    await menu.getByRole("button", { name: /^This device/ }).click();
    await openGroup(menu, "Sounds");
    const sounds = foldPart(menu, "Sounds");
    await sounds.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-this-device-on", sounds);
    const mute = sounds.getByRole("button", { name: "Mute", exact: true });
    await mute.click();
    await waitFor("muted", async () => ((await mute.getAttribute("aria-pressed")) === "true" ? true : null));
    await sweep.measure(page, "sound-this-device-off", sounds);
    // Muted, the device line with its Unmute under Only DM devices play's reminder, which unmutes in place.
    const quietPlayer = (await openPanelOf(page, "Sound")).locator("[data-sound-player]");
    await quietPlayer.getByText("This device is muted.").waitFor();
    await quietPlayer.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-dmonly-device-line", quietPlayer);
    await ops.send({ t: "room.update", settings: { soundDmOnly: false } });
    await quietPlayer.getByRole("button", { name: "Unmute", exact: true }).click();
    await quietPlayer.getByText("This device is muted.").waitFor({ state: "detached" });
    await openMenu(page);
    if (await visible(menuBack)) await menuBack.click();

    // Room settings' Backup with Include sounds, which shows once the room's storage names its sounds (settings/ExportSection.tsx).
    await menu.getByRole("button", { name: /^Room settings/ }).click();
    const backup = soundSection(menu, "Backup");
    await backup.getByRole("checkbox", { name: "Include sounds" }).waitFor({ timeout: 15_000 });
    await backup.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-backup-include", backup);
    // The admin import command wraps at its spaces and breaks inside a word only where one is wider than the line (docs/design/design-v1-sound-layout.md 7), so it never runs past its box.
    const command = backup.locator("code");
    await sweep.measure(page, "sound-backup-command", command.locator("xpath=.."));
    const sideways = await command.evaluate((el) => {
      const box = (el as unknown as { parentElement: { scrollWidth: number; clientWidth: number } | null }).parentElement;
      return box ? box.scrollWidth - box.clientWidth : 0;
    });
    if (sideways > 0) sweep.lines.push(`${sweep.at} sound-backup-command: the command runs ${sideways} px past its box`);
    if (await visible(menuBack)) await menuBack.click();
    await escapeAll(page);

    // Home's import card saying how many sounds a backup left out (settings/ImportRoomCard.tsx), the server's answer routed.
    await page.route("**/api/rooms/import", (route) => route.fulfill({ json: { roomId: run.roomId, dmLink: `${server.origin}/r/${run.roomId}`, soundsLeftOut: 2 } }));
    try {
      await page.goto(`${server.origin}/`);
      const card = page.locator("section").filter({ has: page.getByRole("heading", { name: "Import a room", exact: true }) }).last();
      await page.getByRole("button", { name: "Import from a backup", exact: true }).click();
      // The card's fields came up under the pointer, so they take no press for half a second (client/lib/pressAgain.ts).
      await pressSettled();
      await card.locator('input[type="file"]').first().setInputFiles({ name: "room.zip", mimeType: "application/zip", buffer: Buffer.from("PK\x05\x06" + "\0".repeat(18), "binary") });
      // Home's create card has a Your name of its own.
      const yourName = card.getByLabel("Your name", { exact: true });
      if (!(await yourName.inputValue())) await yourName.fill("Dana the DM");
      await card.getByRole("button", { name: "Import room", exact: true }).click();
      await page.getByText(/^The room is imported\. 2 sounds were left out\.$/).waitFor({ timeout: 15_000 });
      await sweep.measure(page, "sound-import-left-out", card);
    } finally {
      await page.unroute("**/api/rooms/import");
      await openAt(page, size, scale);
    }

    // The switch off, as a page load reads it.
    await page.route("**/api/config", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), roomSound: false } });
    });
    try {
      await openAt(page, size, scale);
      panel = await openPanelOf(page, "Sound");
      await panel.getByText(/^This server doesn't offer sound files\./).waitFor();
      await sweep.measure(page, "sound-panel-switch-off", panel);
    } finally {
      await page.unroute("**/api/config");
      await openAt(page, size, scale);
    }
  } finally {
    await ops.send({ t: "room.update", settings: { soundDmOnly: false } });
    await ops.send({ t: "sound.stopAll" });
    await escapeAll(page);
  }
}

/**
 * sn-d: a player's Sound with music and two background sounds, with names
 * and without (docs/design/design-v1-sound-layout.md 7), then while Only DM
 * devices play, the open panel's line and This device's Sounds with its
 * note (docs/design/design-v1-sound-dm-only.md 11).
 */
async function patSoundScreens(sweep: Sweep, page: Page): Promise<void> {
  await soundPlaying();
  try {
    await escapeAll(page);
    // The ask (sound/engine/useSoundAsk.ts's toast), left unanswered so the next size's load asks again.
    const ask = page.getByText("The DM is playing sound for the room.", { exact: true }).locator("xpath=ancestor::*[.//button][1]");
    await ask.waitFor({ timeout: 15_000 });
    await sweep.measure(page, "sound-ask", ask);
    const panel = await openPanelOf(page, "Sound");
    await panel.locator("[data-sound-player-music]").filter({ hasText: /^Music is playing$/ }).waitFor();
    await sweep.measure(page, "sound-player-unnamed", panel);
    // On an upright phone the unanswered ask stands in the sheet, between its header and its body.
    const inSheet = '[data-rvtt-modal-slot="quiet"] [role="status"]';
    if ((await panel.locator(`[data-rvtt-modal-notices] ${inSheet}`).count()) > 0) await sweep.add(page, "sound-player-unnamed", await noticeEdgeLines(panel, `${sweep.at} sound-player-unnamed`, inSheet));
    await ops.send({ t: "room.update", settings: { soundNames: true } });
    await panel.locator("[data-sound-player-music]").filter({ hasNotText: /^Music is playing$/ }).waitFor();
    await sweep.measure(page, "sound-player-named", panel);
    await ops.send({ t: "room.update", settings: { soundDmOnly: true } });
    await panel.getByText("The DM plays the sound on their own device.", { exact: true }).waitFor();
    await sweep.measure(page, "sound-player-dmonly", panel);
    const menu = await openMenu(page);
    const back = page.getByRole("button", { name: /^Back to Menu/ });
    if (await visible(back)) await back.click();
    await menu.getByRole("button", { name: /^This device/ }).click();
    await openGroup(menu, "Sounds");
    const sounds = foldPart(menu, "Sounds");
    await sounds.getByText("The DM plays the sound on their own device.", { exact: true }).waitFor();
    await sounds.scrollIntoViewIfNeeded();
    await sweep.measure(page, "sound-this-device-dmonly", sounds);
    if (await visible(back)) await back.click();
  } finally {
    await ops.send({ t: "room.update", settings: { soundDmOnly: false } });
    await ops.send({ t: "room.update", settings: { soundNames: false } });
    await ops.send({ t: "sound.stopAll" });
    await escapeAll(page);
  }
}

/** The preview socket the DM page asked for last, held unanswered (previewWaitScreens). */
let heldPreview: WebSocketRoute | null = null;

/**
 * Holds every preview socket (`as=`, not a display's) the page opens. Set
 * as the page is made, before it loads the room: Playwright routes only
 * the sockets of a document loaded after the route.
 */
async function holdPreviews(page: Page): Promise<void> {
  await page.routeWebSocket(/[?&]as=(?!display)/, (ws) => {
    heldPreview = ws;
  });
}

/**
 * What is wrong with a preview wait's words at the interface size `scale`:
 * they must draw at 14 px times it, since the preview's dialog zooms
 * nothing and the wait zooms its words itself (review PV4-ASTRA-2), and
 * keep inside their box and the window.
 */
async function previewWaitTextLines(words: Locator, scale: number, label: string): Promise<string[]> {
  const got = await words.evaluate((el) => {
    type El = {
      currentCSSZoom?: number;
      scrollWidth: number;
      clientWidth: number;
      getBoundingClientRect(): { left: number; right: number; top: number; bottom: number };
      ownerDocument: { defaultView: { innerWidth: number; innerHeight: number; getComputedStyle(e: unknown): { fontSize: string } } };
    };
    const box = el as unknown as El;
    const view = box.ownerDocument.defaultView;
    const r = box.getBoundingClientRect();
    return {
      px: parseFloat(view.getComputedStyle(box).fontSize) * (box.currentCSSZoom ?? 1),
      sideways: box.scrollWidth - box.clientWidth,
      inside: r.left >= -0.5 && r.top >= -0.5 && r.right <= view.innerWidth + 0.5 && r.bottom <= view.innerHeight + 0.5,
    };
  });
  const lines: string[] = [];
  if (Math.abs(got.px - 14 * scale) > 0.5) lines.push(`${label}: its words draw at ${got.px.toFixed(1)} px, not ${(14 * scale).toFixed(1)}`);
  if (got.sideways > 0) lines.push(`${label}: its words run ${got.sideways} px past their box`);
  if (!got.inside) lines.push(`${label}: its words leave the window`);
  return lines;
}

/**
 * pv4: View as a player's wait (docs/design/design-v1-per-player-vision.md 7.4
 * and 11): its socket is held unanswered (holdPreviews), so "Loading
 * what Pat sees…" stands, then closed, so it says it could not load, in
 * an alert with Try again (docs/design/design-v1-design-pass.md 4.4). Each time
 * its words' drawn size and fit are checked at `scale`.
 */
async function previewWaitScreens(sweep: Sweep, page: Page, scale: number): Promise<void> {
  heldPreview = null;
  await escapeAll(page);
  const panel = await openPanelOf(page, "DM");
  await openGroup(panel, "Preview");
  const view = panel.getByRole("button", { name: "View as Pat", exact: true });
  await view.scrollIntoViewIfNeeded();
  await view.click();
  const preview = page.locator('dialog[aria-label="Viewing as Pat"]');
  await preview.waitFor();
  try {
    const loading = preview.locator('[data-preview-wait="loading"]');
    // The status stays mounted, empty until the shared delay, so the wait is for its words.
    const loadingWords = loading.getByRole("status").filter({ hasText: "Loading what Pat sees" });
    if (await shows(loadingWords)) {
      await sweep.measure(page, "preview-loading", loading);
      await sweep.add(page, "preview-loading-words", await previewWaitTextLines(loadingWords, scale, `${sweep.at} preview-loading-words`));
    } else await sweep.missing(page, "preview-loading", "the preview showed no loading line");
    // Read through a cast: the route's handler sets it after the reset above, which the compiler cannot see.
    const held = await waitFor("the preview's socket", () => heldPreview as WebSocketRoute | null, 5_000);
    await held.close();
    const failed = preview.locator('[data-preview-wait="failed"]');
    const failedWords = failed.getByRole("alert").filter({ hasText: "Could not load what Pat sees." });
    if (await shows(failedWords)) {
      await sweep.measure(page, "preview-failed", failed);
      await sweep.add(page, "preview-failed-words", await previewWaitTextLines(failedWords, scale, `${sweep.at} preview-failed-words`));
    } else await sweep.missing(page, "preview-failed", "a closed preview socket said nothing");
  } finally {
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
    await escapeAll(page);
  }
}

/** Where the Adult Black Dragon stands while the dice screens measure it: a huge token's corner, its cells free of the traps and walls. */
const DRAGON_AT = { x: 5, y: 10 };

/** The Dice panel: the side panel's tab where the page has one, else the Panels sheet's Dice. */
async function openDice(page: Page): Promise<Locator> {
  return openPanel(page, "Dice");
}

/** Every skill's name and bonus stay on one line, wholly inside their button, even if its tag needs another line. */
async function skillLabelScreen(sweep: Sweep, page: Page, host: Locator, creature: string): Promise<void> {
  const screen = `fl6-skills-${creature}`;
  const skills = foldPart(host, "Skills");
  await skills.evaluate(async (el) => { await (el as unknown as { ownerDocument: { fonts: { ready: Promise<unknown> } } }).ownerDocument.fonts.ready; });
  await sweep.measure(page, screen, skills);
  const lines = await skills.locator("button[aria-label]").evaluateAll((buttons, names) => {
    type Rect = { top: number; left: number; right: number; width: number };
    type El = { textContent: string | null; querySelector(selector: string): El | null; getBoundingClientRect(): Rect; ownerDocument: { createRange(): { selectNodeContents(el: El): void; getClientRects(): ArrayLike<Rect> }; defaultView: { getComputedStyle(el: El): { paddingLeft: string; paddingRight: string; borderLeftWidth: string; borderRightWidth: string } } }; currentCSSZoom?: number };
    const out: string[] = [];
    if (buttons.length !== names.length) out.push(`found ${buttons.length} skill labels, expected ${names.length}`);
    for (const name of names) {
      const button = buttons.find((el) => {
        const text = (el as unknown as El).textContent;
        return text === name || text?.startsWith(`${name} `);
      }) as unknown as El | undefined;
      if (!button) { out.push(`${name} is missing`); continue; }
      const label = button.querySelector("span:first-child") ?? button;
      const range = label.ownerDocument.createRange();
      range.selectNodeContents(label);
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
      if (rects.length === 0 || rects.some((r) => Math.abs(r.top - rects[0]!.top) > 1)) out.push(`${name} is hidden or wraps`);
      const box = button.getBoundingClientRect();
      const css = label.ownerDocument.defaultView.getComputedStyle(button);
      const zoom = button.currentCSSZoom ?? 1;
      const left = box.left + (parseFloat(css.paddingLeft) + parseFloat(css.borderLeftWidth)) * zoom;
      const right = box.right - (parseFloat(css.paddingRight) + parseFloat(css.borderRightWidth)) * zoom;
      if (rects.some((r) => r.left < left - 1 || r.right > right + 1)) out.push(`${name} runs past its button's content box`);
    }
    return out;
  }, Object.values(SKILLS).map((s) => s.name));
  await sweep.add(page, screen, lines.map((line) => `${sweep.at} ${screen}: ${line}`));
}

/** Closes the Dice sheet where it stands over the map, so the map takes taps again. */
async function closeDiceSheet(page: Page): Promise<void> {
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (!(await visible(sheet))) return;
  await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });
}

/**
 * A roll button's one-roll menu, opened by its ContextMenu key with the
 * button settled in its scroller's middle, so no scroll moves it under the
 * menu, measured as `screen`: the popover, then `host` with the menu
 * open as `screen`-host, whose proficiency borders and rows must hold. The
 * button keeps its box to the pixel as its menu opens, by ContextMenu and
 * again by Shift+F10, and each Escape closes the menu alone, focus back on
 * the button. Docs/design-v1-roll-mode-menu.md 6.
 *
 * The box is read before the measures: their hide-and-compare can let a
 * scroller at its far end fall back while marks are off, which is the
 * sweep's doing, not the menu's.
 *
 * `reshow` brings back a host that an Escape took away with the menu, so
 * Shift+F10 is still measured once that is noted: the alerts a phone opens
 * from their summary row, for one.
 */
async function rollMenuScreen(sweep: Sweep, page: Page, screen: string, button: Locator, name: RegExp, host: Locator, reshow?: () => Promise<unknown>): Promise<void> {
  if (!(await shows(button))) return sweep.missing(page, screen, "its roll button never showed");
  // A roll button is drawn busy while what it rolls waits on the room, as Again is while its roll waits for its answer, and opens no menu then.
  if (!(await takesPress(button, screen))) return sweep.missing(page, screen, "its roll button stayed busy or disabled");
  /** The scrolled boxes around the button, innermost first. */
  const scrolls = () => button.evaluate((el) => {
    type El = { scrollTop: number; parentElement: El | null; tagName: string };
    const out: string[] = [];
    for (let n = (el as unknown as El).parentElement; n; n = n.parentElement) if (n.scrollTop) out.push(`${n.tagName}:${n.scrollTop}`);
    return out.join(" ");
  });
  const frames = () => page.evaluate(() => {
    const raf = (globalThis as unknown as { requestAnimationFrame(f: () => void): number }).requestAnimationFrame;
    return new Promise<void>((done) => raf(() => raf(() => done())));
  });
  const menu = page.getByRole("menu", { name });
  /** Opens the menu by `key` on the settled button, and adds a line if the button moved as it opened. False if no menu opened. */
  const open = async (key: string): Promise<boolean> => {
    await button.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "center" }));
    let before = "";
    await waitFor(`${screen}'s button to settle`, async () => {
      await page.waitForTimeout(120);
      const box = JSON.stringify(await button.boundingBox());
      const still = box === before;
      before = box;
      return still || null;
    });
    const scrollBefore = await scrolls();
    await button.evaluate((el) => (el as unknown as { focus(o: object): void }).focus({ preventScroll: true }));
    await page.keyboard.press(key);
    if (!(await shows(menu))) return false;
    await frames();
    const after = JSON.stringify(await button.boundingBox());
    if (after !== before) {
      // A scroller that moved under the opening menu reads apart from a box that changed, since the fix differs.
      const scrollAfter = await scrolls();
      const why = scrollAfter === scrollBefore ? "" : `, a scroller moving under it (scrollTop ${scrollBefore || "none"} to ${scrollAfter || "none"})`;
      await sweep.add(page, screen, [`${sweep.at} ${screen}: the roll button's box changed as ${key} opened its menu${why}, ${before} to ${after}`]);
    }
    return true;
  };
  const focused = () => page.evaluate(() => {
    type El = { tagName: string; getAttribute(n: string): string | null; textContent: string | null };
    const el = (globalThis as unknown as { document: { activeElement: El | null } }).document.activeElement;
    return el ? `${el.tagName} "${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 60) ?? ""}"` : "nothing";
  });
  /** Escape on an open menu: the menu goes, and nothing else does, so focus is back on the button. */
  const close = async (key: string, shown: boolean) => {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" }).catch(() => undefined);
    if (!shown) return;
    const back = await waitFor(`${screen}'s button to take focus back`, () => button.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement || null, undefined, { timeout: 500 }).catch(() => null), SHOWS_MS).catch(() => false);
    if (back) return;
    const gone = (await visible(button)) ? "" : ", and the button went from view";
    await sweep.add(page, screen, [`${sweep.at} ${screen}: the Escape that closed ${key}'s menu closed more than the menu: focus went to ${await focused()}${gone}`]);
  };
  let shown = false;
  try {
    shown = await open("ContextMenu");
    if (!shown) return sweep.missing(page, screen, "ContextMenu opened no menu");
    await sweep.measure(page, screen, page.locator("[data-rvtt-popover]").filter({ has: menu }));
    await sweep.measure(page, `${screen}-host`, host);
  } finally {
    await close("ContextMenu", shown);
  }
  if (reshow && !(await visible(button))) await reshow();
  if (!(await shows(button))) return sweep.add(page, screen, [`${sweep.at} ${screen}: the roll button never came back for Shift+F10`]);
  shown = false;
  try {
    shown = await open("Shift+F10");
    if (!shown) await sweep.add(page, screen, [`${sweep.at} ${screen}: Shift+F10 opened no menu`]);
  } finally {
    await close("Shift+F10", shown);
  }
}

/**
 * The dice pass's roots on Pat's page (docs/design/design-v1-dice-pass.md 11.3):
 * his creatures' tabs across the card, Thorn's wolf picked, its card, and
 * every group of its options unfolded. The wolf joins Pat's creatures for
 * these screens only, so no other screen meets it.
 */
async function patDiceScreens(sweep: Sweep, page: Page): Promise<void> {
  run.ids.wolf = uuidv7();
  await ops.send({ t: "token.create", token: { id: run.ids.wolf, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Wolf", x: 2, y: 2, disposition: "ally", ownerIds: [run.patId], companion: { of: run.ids.thornChar, turn: "shared" }, actor: { inline: actor({ srdId: "wolf" }) } } });
  await waitFor("the wolf on Pat's page", () => (dmSocket.state?.tokens[run.ids.wolf] ? true : null));
  try {
    const host = await openDice(page);
    const tabs = host.getByRole("tablist", { name: "Roll for" });
    if (!(await shows(tabs))) return sweep.missing(page, "dp-card-tabs", "Pat's creatures showed no tabs");
    await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
    await host.getByRole("region", { name: "Rolls for Thorn" }).waitFor();
    await sweep.measure(page, "dp-card-tabs", host.locator("[data-dice-card]"));
    await unfoldAll(host.locator("[data-roll-options]"));
    await skillLabelScreen(sweep, page, host, "thorn");
    // The widest of the skills' names with the widest bonuses, and the popover that asks for one.
    for (const [skill, value] of [["Animal Handling", "-20"], ["Sleight of Hand", "+30"]] as const) {
      const button = host.getByRole("button", { name: new RegExp(`^${skill} d20`) });
      await button.click();
      const { box, field } = bonusPopover(page, `${skill} check`);
      await field.fill(value);
      await sweep.measure(page, "dp-bonus-popover", box);
      await field.press("Escape");
      await box.waitFor({ state: "detached" });
    }
    await skillLabelScreen(sweep, page, host, "thorn");
    await sweep.measure(page, "dp-card-typed", host.locator("[data-dice-card]"));
    await host.getByRole("button", { name: "Clear the bonuses", exact: true }).click();
    await tabs.getByRole("tab", { name: "Wolf", exact: true }).click();
    await host.getByRole("region", { name: "Rolls for Wolf" }).waitFor();
    await host.getByRole("button", { name: /^(Attack[^,]*|Damage), Bite/ }).first().waitFor();
    await unfoldAll(host.locator("[data-roll-options]"));
    await sweep.measure(page, "dp-card-wolf", host.locator("[data-dice-card]"));
    await sweep.measure(page, "dp-groups-wolf", host.locator("[data-roll-options] [data-panel-group]"));
    await skillLabelScreen(sweep, page, host, "wolf");
    // The one-roll menus over the wolf's options, its save's with its proficiency border, and its damage's with no d20 choice.
    const groups = host.locator("[data-roll-options] [data-panel-group]");
    await rollMenuScreen(sweep, page, "dpf1-menu-save", host.getByRole("button", { name: /^DEX [^,]*, Dexterity save/ }).first(), /^Roll options for Dexterity save/, groups);
    await rollMenuScreen(sweep, page, "dpf1-menu-damage", host.getByRole("button", { name: /^Damage, Bite/ }).first(), /^Roll options for Damage, Bite/, groups);
    // The formula's Roll, and the sticky line's Again with its fixed visibility and the repeat's longer help.
    const field = host.getByLabel("Dice formula", { exact: true });
    await field.fill("1d20+3");
    await rollMenuScreen(sweep, page, "dpf1-menu-formula", host.getByRole("button", { name: "Roll", exact: true }), /^Roll options for Dice formula$/, host.locator("[data-dice-modes]").locator("xpath=.."));
    await field.press("Enter");
    const again = host.locator("[data-dice-last]").getByRole("button", { name: "Again", exact: true });
    await rollMenuScreen(sweep, page, "dpf1-menu-again", again, /^Roll options for Again$/, host.locator("[data-dice-last]"));
    await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
    // Thorn dying, his Death Save with Secret shown off for the creature's reason.
    await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "damage", amount: 30 } });
    try {
      await waitFor("Thorn dying", () => (dmSocket.state?.characters[run.ids.thornChar]?.actor.life === "dying" ? true : null));
      await rollMenuScreen(sweep, page, "dpf1-menu-death", host.getByRole("button", { name: /^Death Save/ }), /^Roll options for Death Save/, host.locator("[data-dice-card]"));
    } finally {
      await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "heal", amount: 30 } });
      await waitFor("Thorn up again", () => (dmSocket.state?.characters[run.ids.thornChar]?.actor.life === "alive" ? true : null));
    }
    await closeDiceSheet(page);
  } finally {
    await ops.send({ t: "token.delete", tokenId: run.ids.wolf });
  }
}

/**
 * The dice pass's roots on the DM's page (docs/design/design-v1-dice-pass.md 11.3):
 * an Adult Black Dragon's roll modes, card and every group unfolded,
 * Recent rolls, the sticky line after a roll, three selected with their
 * card and groups, and the notice of a group save left open. The dragon
 * stands on the map for these screens only, made again each pass, so it
 * reads the number the table gives it (dmName).
 */
async function dmDiceScreens(sweep: Sweep, page: Page): Promise<void> {
  run.ids.dragon = uuidv7();
  await ops.send({ t: "token.create", token: { id: run.ids.dragon, sceneId: run.sceneId, size: "huge", visibility: "all", kind: "monster", name: "Adult Black Dragon", ...DRAGON_AT, disposition: "hostile", actor: { inline: actor({ srdId: "adult-black-dragon" }) } } });
  await waitFor("the dragon on the DM's page", () => (dmSocket.state?.tokens[run.ids.dragon] ? true : null));
  try {
    // The goblin's group window before this left Multi-select on, where a tap adds to the selection and Multi-select's own button turns it off.
    await escapeAll(page);
    const none = page.getByRole("button", { name: "Deselect all" }).first();
    if (await visible(none)) await none.click();
    const done = page.getByRole("button", { name: "Done", exact: true });
    if (await visible(done)) await done.click();
    const bar = await selectToken(page, dmName(run.ids.dragon), { x: DRAGON_AT.x + 1, y: DRAGON_AT.y + 1 });
    if (!bar) return sweep.missing(page, "dp-card-dragon", "a tap on the dragon opened no window");
    await (await barControl(bar, "Roll")).click();
    const host = await openDice(page);
    await host.getByRole("region", { name: `Rolls for ${dmName(run.ids.dragon)}` }).waitFor();
    await host.getByRole("button", { name: /^Attack[^,]*, Rend/ }).first().waitFor();
    await unfoldAll(host.locator("[data-roll-options]"));
    await unfoldAll(host.locator("[data-dice-recent]"));
    await sweep.measure(page, "dp-modes", host.locator("[data-dice-modes]"));
    await sweep.measure(page, "dp-card-dragon", host.locator("[data-dice-card]"));
    await sweep.measure(page, "dp-groups-dragon", host.locator("[data-roll-options] [data-panel-group]"));
    await skillLabelScreen(sweep, page, host, "dragon");
    await sweep.measure(page, "dp-recent", host.locator("[data-dice-recent]"));
    const field = host.getByLabel("Dice formula", { exact: true });
    await field.fill("1d20+5 Stealth");
    await field.press("Enter");
    await host.locator('[data-dice-last] [data-dice-open]').waitFor();
    await sweep.measure(page, "dp-last", host.locator("[data-dice-last]"));
    // The one-roll menus on the DM's side: the dragon's attack, and Recent rolls' Again of the roll just made.
    await rollMenuScreen(sweep, page, "dpf1-menu-dragon-attack", host.getByRole("button", { name: /^Attack[^,]*, Rend/ }).first(), /^Roll options for (Attack[^,]*, )?Rend/, host.locator("[data-roll-options] [data-panel-group]"));
    await rollMenuScreen(sweep, page, "dpf1-menu-recent", host.locator("[data-dice-recent]").getByRole("button", { name: /^Roll again: 1d20\+5 Stealth/ }).first(), /^Roll options for Again$/, host.locator("[data-dice-recent]"));

    // Three selected: the dragon, still selected with its window open, the goblin and the kobold. A second tap on the dragon would let it go.
    await closeDiceSheet(page);
    const again = page.getByRole("dialog", { name: `${dmName(run.ids.dragon)} actions` });
    if (!(await shows(again))) return sweep.missing(page, "dp-several", "the dragon's window closed with the Dice sheet");
    await (await barControl(again, "Multi-select")).click();
    // Two more creatures where the map shows them: the dragon's window covers some cells at some sizes.
    let added = 0;
    for (const cell of [{ x: 4, y: 4 }, { x: 9, y: 3 }, { x: 8, y: 8 }, { x: 15, y: 11 }, { x: 3, y: 7 }]) {
      if (added === 2) break;
      if (!(await canvasAt(page, cell))) continue;
      await tapCell(page, BOUNDS, cell);
      added++;
    }
    const group = page.locator('[role="dialog"][data-bar-mode]').filter({ hasText: /\d+ selected/ }).first();
    if (!(await shows(group))) return sweep.missing(page, "dp-several", `Multi-select and ${added} taps opened no group window`);
    await (await barControl(group, "Roll")).click();
    const several = await openDice(page);
    const rolls = several.locator('section[aria-label="Group rolls"]');
    if (!(await shows(rolls.getByRole("heading", { name: /^\d+ selected$/ })))) return sweep.missing(page, "dp-several", "the group window's Roll showed no several-selected card");
    await unfoldAll(rolls);
    await sweep.measure(page, "dp-several", rolls);
    await skillLabelScreen(sweep, page, rolls, "several");
    await rollMenuScreen(sweep, page, "dpf1-menu-several", rolls.getByRole("button", { name: /^DEX save for \d+$/ }).first(), /^Roll options for DEX save for \d+$/, rolls);

    // A group save set up and left open: the notice above the card.
    await rolls.getByRole("button", { name: "Set up a group save…", exact: true }).click();
    // The page's back button, in the sheet's header on a phone and in the side panel's header on a computer.
    await page.getByRole("button", { name: "Back to Dice" }).filter({ visible: true }).first().click();
    await sweep.measure(page, "dp-open-save", several.locator("[data-open-group-save]"));
    await several.locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true }).click();
    await several.getByRole("button", { name: "Discard", exact: true }).first().click();
    await several.locator("[data-open-group-save]").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Deselect all" }).first().click();
    await closeDiceSheet(page);
    await escapeAll(page);
  } finally {
    await ops.send({ t: "token.delete", tokenId: run.ids.dragon });
  }
}

// ------------------------------------------------------------ the combat controls (docs/design/design-v1-combat-controls.md 9)

const RED_DRAGON = "Adult Red Dragon";
/**
 * A combat creature's name as the DM's board reads it now. Each pass makes
 * the dragon and the troll again after the last pass deleted them, and the
 * table never gives a deleted creature's number again, so from the second
 * pass they read "Adult Red Dragon 2", "Troll 2" and on.
 */
function dmName(tokenId: string): string {
  const state = dmSocket.state!;
  const t = state.tokens[tokenId]!;
  return boardLabel(previewNumbers(state, numberScope(state, t)), t, "dm");
}
const redDragon = () => dmName(run.ids.redDragon);
const troll = () => dmName(run.ids.troll);
/** The troll's cells, in the board's corner, clear of the traps and the dragon. */
const TROLL_AT = { x: 1, y: 11 };
/** Thorn's class resources: Rage from a preset read at level 5, so his level of 7 asks to update it, and a pool. */
const THORN_RESOURCES = [
  { id: "rage", name: "Rage", max: 3, reset: "shortOne", preset: "barbarian-rage", level: 5, atLevel: 5 },
  { id: "loh", name: "Lay on Hands", max: 25, reset: "long", pool: true },
];
const LEVEL_UP = "Your level went up. Update Barbarian resources?";

function srdActor(id: string, hp?: number) {
  const m = srd.find((x) => x.srdId === id);
  assert.ok(m, `no SRD monster ${id}`);
  const made = monsterActor(m);
  return hp === undefined ? made : { ...made, hp: { ...made.hp, cur: hp } };
}

/** Moves the turn on, as the DM, until `entryId` acts. */
async function turnTo(entryId: string): Promise<void> {
  for (let i = 0; i < 4 && dmSocket.state?.encounter?.activeEntryId !== entryId; i++) {
    const encounter = dmSocket.state!.encounter!;
    await ops.send({ t: "encounter.next", from: { entry: encounter.activeEntryId, round: encounter.round } });
    await waitFor("the turn moved", () => (dmSocket.state?.encounter?.activeEntryId !== encounter.activeEntryId || dmSocket.state?.encounter?.round !== encounter.round ? true : null));
  }
  assert.equal(dmSocket.state?.encounter?.activeEntryId, entryId);
}

/**
 * The combat screens' fight, in place of the sweep's own: Thorn at 0 HP
 * with no class resources yet, the red dragon with Fire Breath used, and
 * the troll at 0 HP after Fire, all three in a fight on Thorn's turn, with
 * monsters dying at 0 HP off so the troll is dying, not dead.
 */
async function combatStart(): Promise<void> {
  await settleTraps();
  await ops.endFight();
  await ops.send({ t: "room.update", settings: { monstersDieAtZero: false } });
  const monster = (id: string, extra: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, visibility: "all", kind: "monster", disposition: "hostile", ...extra } });
  run.ids.redDragon = uuidv7();
  run.ids.troll = uuidv7();
  Object.assign(run.fight, { thorn: uuidv7(), dragon: uuidv7(), troll: uuidv7() });
  await monster(run.ids.redDragon, { name: RED_DRAGON, size: "huge", ...DRAGON_AT, actor: { inline: srdActor("adult-red-dragon") } });
  await monster(run.ids.troll, { name: "Troll", size: "large", ...TROLL_AT, actor: { inline: srdActor("troll", 10) } });
  await ops.send({ t: "actor.hp", target: { tokenId: run.ids.troll }, change: { kind: "damage", amount: 10, types: ["fire"] } });
  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "damage", amount: 30 } });
  await ops.send({ t: "actor.use", target: { tokenId: run.ids.redDragon }, use: { kind: "ability", key: "actions:fire-breath", name: "Fire Breath", limit: "recharge", max: 1, min: 5, ifReady: true } });
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: run.fight.thorn, tokenId: run.ids.thorn, value: 20 },
      { id: run.fight.dragon, tokenId: run.ids.redDragon, value: 15 },
      { id: run.fight.troll, tokenId: run.ids.troll, value: 10 },
    ],
  });
  await waitFor("the combat screens' fight", () => dmSocket.state?.encounter?.entries.some((e) => e.id === run.fight.troll) || null);
  await turnTo(run.fight.thorn);
  await waitFor("Thorn's turn record, dying", () => (dmSocket.state?.characters[run.ids.thornChar]?.actor.turnRecord?.life === "dying" ? true : null));
}

/** The sweep's room as it was: no fight of the combat screens, no dragon or troll, Thorn healed with no class resources or level. */
async function combatEnd(): Promise<void> {
  consoles.dm.expectSocketFailures = false;
  await dmContext.setOffline(false);
  await ops.endFight();
  for (const id of [run.ids.redDragon, run.ids.troll]) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
  await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { resources: [], classes: [], level: null } });
  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "heal", amount: 30 } });
  await ops.send({ t: "room.update", settings: { monstersDieAtZero: true } });
}

/** Puts away a phone's open sheets, which would take a tap meant for the map. */
async function closeSheets(page: Page): Promise<void> {
  const open = page.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
  for (let i = 0; i < 3; i++) {
    const n = await open.count();
    if (n === 0) return;
    await open.first().getByRole("button", { name: /^Close / }).first().click();
    await waitFor("a sheet put away", async () => ((await open.count()) < n ? true : null), SHOWS_MS);
  }
}

/**
 * An alert card by its name: in the alerts column, or, where the column
 * stands as its summary row, in the alerts that row opens over the screen.
 */
async function alertCard(page: Page, name: string | RegExp, opts: { optional?: boolean } = {}): Promise<Locator | null> {
  const inColumn = page.getByRole("group", { name, exact: true }).filter({ visible: true }).first();
  const summary = page.getByRole("button", { name: SUMMARY_NAME }).filter({ visible: true }).first();
  // A card that may have gone is probed briefly. One the sweep must reach is waited for, in whichever place the page draws it first.
  const appears = (l: Locator) => (opts.optional ? showsWithin(l, 3_000) : shows(l));
  if (!(await appears(inColumn.or(summary).first()))) return null;
  if (await visible(inColumn)) return inColumn;
  await summary.click();
  // A summary can restore the column or open Alerts. The named group is reachable in either place.
  return (await appears(inColumn)) ? inColumn : null;
}

/** A creature's Uses group in its tracker row's options, opened. */
async function rowUses(page: Page, name: string): Promise<{ tracker: Locator; group: Locator }> {
  const tracker = await openTracker(page);
  const toggle = tracker.getByRole("button", { name: `${name} options` });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const group = tracker.getByRole("group", { name: `${name}'s uses` });
  await group.waitFor();
  return { tracker, group };
}

/** A creature's token bar's Uses drawer, opened from a tap on its token, or null where the map has no room for the tap. */
async function barUses(page: Page, name: string, cell: { x: number; y: number }): Promise<{ bar: Locator; drawer: Locator } | null> {
  await closeSheets(page);
  await escapeAll(page);
  if (!(await canvasAt(page, cell))) return null;
  const bar = await selectToken(page, name, cell);
  if (!bar) return null;
  const uses = await barControl(bar, "Uses");
  await waitFor("the Uses button ready", async () => ((await uses.isEnabled()) ? true : null));
  if ((await uses.getAttribute("aria-expanded")) !== "true") await uses.click();
  const drawer = bar.locator("[data-uses-drawer]");
  await drawer.waitFor();
  return { bar, drawer };
}

async function closeBar(bar: Locator): Promise<void> {
  if ((await bar.count()) === 0) return;
  await bar.getByRole("button", { name: "Close", exact: true }).first().click();
  await bar.waitFor({ state: "detached" });
}

/** The Characters panel: the side panel's tab where there is a side panel, else a sheet from the tool bar's Panels list. */
async function openCharacters(page: Page): Promise<Locator> {
  return openPanel(page, "Characters");
}

/** A panel by its title: the side panel's tab where the page has one, else the Panels sheet's. */
async function openPanel(page: Page, title: string): Promise<Locator> {
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await visible(sheet)) return sheet;
  await closeSheets(page);
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await visible(tabs)) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  // A hidden desktop panel returns as tabs. A phone returns as the panel picker.
  if (await showsWithin(tabs, 300)) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/** Thorn's page, where Pat plays him alone, so the panel lands there. */
async function thornsPage(page: Page): Promise<Locator> {
  const panel = await openCharacters(page);
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Thorn" });
  const opener = panel.locator(`[data-opener="character:${run.ids.thornChar}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  return panel;
}

/** Combat's Uses section in a panel, where a character's class resources are listed, edited and added: the section whose own heading it is. */
function resourcesSection(scope: Locator): Locator {
  return scope.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Uses"]]');
}

/** What a new level asks, above the line of Uses and rest. */
const levelAsks = (scope: Locator): Locator => scope.locator("[data-uses-asks]");

function resourceRow(scope: Locator, name: string): Locator {
  return resourcesSection(scope).getByRole("listitem").filter({ has: scope.page().getByText(name, { exact: true }) });
}

function resourceSheet(page: Page, title: string): Locator {
  return page.getByRole("dialog", { name: title, exact: true });
}

/** Closes a class resource sheet by its Cancel. */
async function cancelSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await sheet.waitFor({ state: "detached" });
}

/**
 * Pat's combat screens, on his page opened again at this size: its First
 * steps, the Add sheet before Thorn has any class resource, then with Rage
 * and Lay on Hands at level 7, the section with its level-up question, the
 * Update sheet, a pool's amount field open and with its error, the Add
 * sheet's other forms, the Edit sheet, his death save and turn cards on his
 * turn, and Thorn's Uses in his row and his bar.
 */
async function patCombatScreens(sweep: Sweep, page: Page): Promise<void> {
  let scope = await thornsPage(page);
  // First steps (tokens/SetupGroup.tsx), each step's number beside its title.
  const steps = (panel: Locator) => panel.locator("[data-setup-group]");
  await steps(scope).getByRole("button", { name: "Add your classes", exact: true }).waitFor();
  await sweep.measure(page, "cs-first-steps", steps(scope));
  await openGroup(scope, "Uses and rest");
  await resourcesSection(scope).getByRole("button", { name: "Add a class resource" }).click();
  const add = resourceSheet(page, "Add a class resource");
  await add.getByText("Choose a class to see its resources at its level.", { exact: true }).waitFor();
  await sweep.measure(page, "cr-add-no-class", add);
  await cancelSheet(add);

  await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 7, resources: THORN_RESOURCES } });
  scope = await thornsPage(page);
  // Thorn is dying through these screens: HP's Death Save Roll in his page, its menu over HP.
  const sheetRoll = scope.getByRole("button", { name: "Roll a Death Save", exact: true }).first();
  await rollMenuScreen(sweep, page, "dpf1-menu-hp-sheet", sheetRoll, /^Roll options for Death Save$/, sheetRoll.locator("xpath=ancestor::section[1]"));
  const section = resourcesSection(scope);
  await levelAsks(scope).getByText(LEVEL_UP, { exact: true }).waitFor();
  await sweep.measure(page, "cr-asks-page", levelAsks(scope));
  await section.scrollIntoViewIfNeeded();
  await sweep.measure(page, "cr-section-page", section);
  // The same steps with one done, a check where its number was.
  await steps(scope).getByText("Rage, Lay on Hands", { exact: true }).waitFor();
  await sweep.measure(page, "cs-first-steps-one-done", steps(scope));

  await levelAsks(scope).locator("div").filter({ hasText: /^Your level went up\. Update Barbarian resources\?Update$/ }).getByRole("button", { name: "Update" }).click();
  const update = resourceSheet(page, "Update Barbarian resources");
  await update.getByRole("combobox", { name: "Barbarian level" }).waitFor();
  await sweep.measure(page, "cr-update", update);
  await cancelSheet(update);

  const hands = resourceRow(scope, "Lay on Hands");
  await hands.getByRole("button", { name: "Use Lay on Hands, 25 of 25 left" }).click();
  const field = hands.getByRole("textbox", { name: "Lay on Hands to spend, up to 25" });
  await field.waitFor();
  await sweep.measure(page, "cr-amount", hands);
  await field.fill("99");
  await hands.getByRole("button", { name: "Spend", exact: true }).click();
  await hands.getByText("Spend 1 to 25.", { exact: true }).waitFor();
  await sweep.measure(page, "cr-amount-error", hands);
  await hands.getByRole("button", { name: "Cancel", exact: true }).click();

  await section.getByRole("button", { name: "Add a class resource" }).click();
  await add.getByRole("combobox", { name: "Class" }).selectOption("barbarian");
  await add.getByRole("combobox", { name: "Barbarian level" }).selectOption("14");
  await add.getByText("Path of the Berserker. 1 use. Back on a Long Rest.", { exact: true }).waitFor();
  await sweep.measure(page, "cr-add-barbarian-14", add);
  await add.getByRole("combobox", { name: "Class" }).selectOption("ranger");
  await add.getByRole("combobox", { name: "Ranger level" }).selectOption("3");
  await add.getByText(/^No Ranger resources yet\./).waitFor();
  await sweep.measure(page, "cr-add-none-yet", add);
  await add.getByRole("combobox", { name: "Class" }).selectOption("bard");
  await add.getByRole("textbox", { name: "Charisma modifier" }).waitFor();
  await add.getByRole("button", { name: /^Add resources?$/ }).click();
  await add.getByText(/^Fill in the Charisma modifier/).waitFor();
  await sweep.measure(page, "cr-add-modifier-error", add);
  await add.getByRole("radio", { name: "Your own" }).check();
  await add.getByRole("checkbox", { name: "Spend an amount" }).check();
  await sweep.measure(page, "cr-add-own", add);
  await add.getByRole("button", { name: "Cancel", exact: true }).click();
  await pressSettled();
  await add.getByRole("button", { name: "Discard", exact: true }).click();
  await add.waitFor({ state: "detached" });

  await resourceRow(scope, "Rage").getByRole("button", { name: "Edit Rage" }).click();
  const edit = resourceSheet(page, "Edit Rage");
  await edit.getByRole("textbox", { name: "Name" }).waitFor();
  await sweep.measure(page, "cr-edit", edit);
  await cancelSheet(edit);
  await closeSheets(page);
  await escapeAll(page);

  // His turn's cards: the death save, and the turn's menu with a pool's amount field open. On a phone the turn card stands folded until Show.
  const save = await alertCard(page, "Death save for Thorn");
  if (save) {
    await sweep.measure(page, "cu-death-save", save);
    await rollMenuScreen(sweep, page, "dpf1-menu-death-card", save.getByRole("button", { name: "Roll", exact: true }), /^Roll options for Death Save for Thorn$/, save, () => alertCard(page, "Death save for Thorn"));
  } else await sweep.missing(page, "cu-death-save", "Thorn's turn at 0 HP showed Pat no death save card");
  let turn = await alertCard(page, "Thorn's turn");
  if (turn && (await turn.getAttribute("data-turn-folded")) !== null) {
    await turn.getByRole("button", { name: "Show Thorn's turn" }).click();
    turn = await alertCard(page, "Thorn's turn");
  }
  if (turn) {
    await turn.getByRole("button", { name: /^Use Lay on Hands/ }).click();
    await turn.getByRole("textbox", { name: /^Lay on Hands to spend/ }).waitFor();
    await sweep.measure(page, "cu-turn-amount", turn);
    await turn.getByRole("button", { name: "Cancel", exact: true }).click();
    // Dismissed here alone, so Thorn's token is free for the bar's tap.
    await turn.getByRole("button", { name: "Dismiss Thorn's turn" }).click();
  } else await sweep.missing(page, "cu-turn-amount", "Thorn's turn showed Pat no turn card");
  const saveAgain = await alertCard(page, "Death save for Thorn", { optional: true });
  if (saveAgain) {
    // Over the screen of a small phone, the turn's card just dismissed moved this one.
    await pressSettled();
    await saveAgain.getByRole("button", { name: "Dismiss", exact: true }).click();
  }
  await escapeAll(page);

  const { group } = await rowUses(page, "Thorn");
  await sweep.measure(page, "cu-row-uses-thorn", group);
  await closeSheets(page);
  await okLifeNotice(page);
  const thorn = await barUses(page, "Thorn", { x: 5, y: 5 });
  if (thorn) {
    await sweep.measure(page, "cu-bar-drawer-thorn", thorn.drawer);
    await closeBar(thorn.bar);
  } else await sweep.missing(page, "cu-bar-drawer-thorn", "a tap on Thorn opened no window");
}

/**
 * The DM's combat screens: the section in Thorn's token panel, the
 * dragon's Uses in its row, its bar and its token panel, In lair while it waits for the
 * server, then the dragon's turn with its recharge card and its turn card,
 * and the troll's with Regeneration and its death save card waiting.
 */
async function dmCombatScreens(sweep: Sweep, page: Page): Promise<void> {
  // Thorn's death save shows the DM too, and could cover a token.
  const save = await alertCard(page, "Death save for Thorn", { optional: true });
  if (save) await save.getByRole("button", { name: "Dismiss", exact: true }).click();
  await escapeAll(page);

  const thorn = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (thorn) {
    // HP's Death Save Roll in the bar itself, its menu over the bar.
    await rollMenuScreen(sweep, page, "dpf1-menu-hp-bar", await barControl(thorn, "Roll a Death Save"), /^Roll options for Death Save$/, thorn);
    await (await barControl(thorn, "Details")).click();
    const panel = page.getByRole("tabpanel", { name: sideTabName("Token") }).or(page.getByRole("region", { name: "Token", exact: true }));
    await panel.getByRole("heading", { name: "Thorn" }).first().waitFor();
    // The creature's header: its name's first line at its picture's middle (CreatureHeader.tsx).
    const header = panel.locator("[data-creature-header]").first();
    await sweep.measure(page, "creature-header", header);
    // The quick band under it: Thorn's HP at 0 and the entry, with the fight's rolled amounts and Crit (features/tokens/QuickBand.tsx).
    await sweep.measure(page, "quick-band-down", panel.locator("[data-quick-band]"));
    // Its name turned into the field that renames it, which Enter turns back with nothing sent. Escape would close a sheet over the whole screen as well.
    await header.getByRole("button", { name: "Thorn, rename", exact: true }).click();
    const renaming = header.getByRole("textbox", { name: "Token name", exact: true });
    await renaming.waitFor();
    await sweep.measure(page, "creature-header-renaming", header);
    await renaming.press("Enter");
    await renaming.waitFor({ state: "detached" });
    await openGroup(panel, "Uses and rest");
    // Thorn at 0 HP: HP's Death Save Roll in the panel, its menu over the sections under it.
    const deathRoll = panel.getByRole("button", { name: "Roll a Death Save", exact: true }).first();
    await rollMenuScreen(sweep, page, "dpf1-menu-hp-death", deathRoll, /^Roll options for Death Save$/, deathRoll.locator("xpath=ancestor::section[1]"));
    const section = resourcesSection(panel);
    await levelAsks(panel).getByText(LEVEL_UP, { exact: true }).waitFor();
    await section.scrollIntoViewIfNeeded();
    await sweep.measure(page, "cr-section-panel", section);
    await closeSheets(page);
    await escapeAll(page);
  } else await sweep.missing(page, "cr-section-panel", "a tap on Thorn opened no window");

  const { tracker, group } = await rowUses(page, redDragon());
  await sweep.measure(page, "cu-row-uses", group);
  // The dragon's value is set, so its row's Roll waits in the options just opened (Row.tsx), its menu over the row.
  const rowRoll = tracker.getByRole("button", { name: new RegExp(`^Roll [+−-]\\d+ Initiative for ${redDragon()}, replacing \\d+$`) }).first();
  await rollMenuScreen(sweep, page, "dpf1-menu-tracker", rowRoll, new RegExp(`^Roll options for Roll [+−-]\\d+ Initiative for ${redDragon()}$`), rowRoll.locator("xpath=ancestor::li[1]"));
  // Auto Initiative, its re-roll on so it has dice to roll, then off as it was.
  // Auto Initiative is the tracker's own part, outside the round's, folded at first.
  const values = await trackerFold(page, "Initiative values");
  const reroll = page.getByRole("checkbox", { name: "Re-roll monsters that have a value" }).filter({ visible: true }).first();
  if (await shows(reroll)) {
    await reroll.check();
    const auto = page.getByRole("button", { name: /^Auto Initiative \(\d+\)/ }).filter({ visible: true }).first();
    await rollMenuScreen(sweep, page, "dpf1-menu-auto", auto, /^Roll options for Initiative$/, values);
    await reroll.uncheck();
  } else await sweep.missing(page, "dpf1-menu-auto", "the tracker showed no Re-roll monsters that have a value");
  // In lair waits for the server while the page is offline, busy, and takes the lair's counts once it is back.
  const lair = tracker.getByRole("switch", { name: /^In lair/ });
  // It is busy too while the dragon's block loads, and drops a tap then: the busy state measured would be the load's, and nothing would reach the server.
  await untilReady(lair, "In lair");
  consoles.dm.expectSocketFailures = true;
  await dmContext.setOffline(true);
  await lair.click();
  await waitFor("In lair busy", async () => ((await lair.getAttribute("aria-busy")) === "true" ? true : null), SHOWS_MS);
  await sweep.measure(page, "cu-in-lair-busy", lair);
  await dmContext.setOffline(false);
  await waitFor("the dragon in its lair", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === run.fight.dragon)?.inLair ? true : null), 20_000);
  await waitFor("In lair answered", async () => ((await lair.getAttribute("aria-busy")) === null ? true : null), 20_000);
  consoles.dm.expectSocketFailures = false;
  await closeSheets(page);

  const dragon = await barUses(page, redDragon(), { x: DRAGON_AT.x + 1, y: DRAGON_AT.y + 1 });
  if (dragon) {
    await sweep.measure(page, "cu-bar-drawer", dragon.drawer);
    await closeBar(dragon.bar);
  } else await sweep.missing(page, "cu-bar-drawer", "a tap on the dragon opened no window");

  // The dragon's Uses in its Token panel, each count as pips at its title line's right end (docs/design/design-v1-monster-uses.md 3.1).
  const dragonBar = await selectToken(page, redDragon(), { x: DRAGON_AT.x + 1, y: DRAGON_AT.y + 1 });
  if (dragonBar) {
    await (await barControl(dragonBar, "Details")).click();
    const panel = page.getByRole("tabpanel", { name: sideTabName("Token") }).or(page.getByRole("region", { name: "Token", exact: true }));
    await panel.getByRole("heading", { name: redDragon() }).first().waitFor();
    await openGroup(panel, "Uses and rest");
    const section = resourcesSection(panel);
    await section.locator("[data-use-pips]").first().waitFor();
    await section.scrollIntoViewIfNeeded();
    await sweep.measure(page, "cu-panel-uses", section);
    // A raised Max HP asks in a row under its field (MaxHpChoice.tsx), which Cancel puts away with nothing sent.
    await panel.getByRole("button", { name: "Edit Max HP and Temp HP", exact: true }).click();
    const maxHp = panel.getByRole("textbox", { name: "Max HP", exact: true });
    await maxHp.fill("999");
    await maxHp.press("Enter");
    const choice = panel.getByRole("group", { name: "Max HP 999", exact: true });
    await choice.waitFor();
    await choice.scrollIntoViewIfNeeded();
    await sweep.measure(page, "max-hp-choice", choice);
    await choice.getByRole("button", { name: "Cancel", exact: true }).click();
    await choice.waitFor({ state: "detached" });
    await closeSheets(page);
    await escapeAll(page);
  } else await sweep.missing(page, "cu-panel-uses", "a tap on the dragon opened no window");

  // The row's words for what the dragon spent, on their own line under its LA and LR.
  const chips = (await openTracker(page)).locator("li[data-entry-row]").filter({ has: page.getByRole("button", { name: `${redDragon()} options` }) }).locator('[data-line-part="spent"]');
  await chips.getByText("Fire Breath used", { exact: true }).waitFor();
  await chips.scrollIntoViewIfNeeded();
  await sweep.measure(page, "cu-row-chips", chips);
  await closeSheets(page);

  await turnTo(run.fight.dragon);
  const recharge = await alertCard(page, `Fire Breath can recharge (5–6). ${redDragon()}`);
  if (recharge) {
    await sweep.measure(page, "cu-recharge", recharge);
    await pressSettled();
    // Rolled, the card says how with Done (4.5).
    await recharge.getByRole("button", { name: "Roll", exact: true }).click();
    await recharge.getByRole("status").getByText(/^Rolled \d+: Fire Breath /).waitFor();
    await recharge.getByRole("button", { name: "Done", exact: true }).waitFor();
    await sweep.measure(page, "cu-recharge-rolled", recharge);
  } else await sweep.missing(page, "cu-recharge", "the dragon's turn showed no recharge card");
  await escapeAll(page);
  let turn = await alertCard(page, `${redDragon()}'s turn`);
  if (turn && (await turn.getAttribute("data-turn-folded")) !== null) {
    await sweep.measure(page, "cu-turn-folded", turn);
    await turn.getByRole("button", { name: `Show ${redDragon()}'s turn` }).click();
    turn = await alertCard(page, `${redDragon()}'s turn`);
  }
  if (turn) {
    await sweep.measure(page, "cu-turn", turn);
    // Folded back where it was folded, so the bar below decides its form.
    const collapse = turn.getByRole("button", { name: `Collapse ${redDragon()}'s turn` });
    if (await visible(collapse)) await collapse.click();
  } else await sweep.missing(page, "cu-turn", "the dragon's turn showed no turn card");
  await escapeAll(page);
  // Under the recharge card, then alone once Done puts that card away.
  await turnBesideBar(sweep, page);
  const done = await alertCard(page, `Fire Breath can recharge (5–6). ${redDragon()}`, { optional: true });
  if (done) {
    // The cards move back as the bar goes, and take no press for half a second after.
    await pressSettled();
    await done.getByRole("button", { name: "Done", exact: true }).click();
    await done.waitFor({ state: "detached" });
  }
  await escapeAll(page);
  await turnBesideBar(sweep, page);

  await turnTo(run.fight.troll);
  const regeneration = await alertCard(page, `Regeneration for ${troll()}`);
  if (regeneration) {
    await regeneration.getByText(`${troll()} is at 0 HP and regenerates 15 HP.`, { exact: true }).waitFor();
    await sweep.measure(page, "cu-regeneration", regeneration);
  } else await sweep.missing(page, "cu-regeneration", "the troll's turn at 0 HP showed no Regeneration card");
  await escapeAll(page);
  const waits = await alertCard(page, `Death save for ${troll()}`);
  if (waits) {
    await waits.getByRole("status").getByText("Waiting for Regeneration", { exact: true }).waitFor();
    await sweep.measure(page, "cu-death-save-waits", waits);
  } else await sweep.missing(page, "cu-death-save-waits", "the troll's turn at 0 HP showed no death save card");
  await escapeAll(page);

  // Skipped, Regeneration leaves the troll's turn card a row with Reopen, and its death save rolls.
  const skip = await alertCard(page, `Regeneration for ${troll()}`);
  if (skip) {
    // The troll's cards came in with its turn, which a quick page can have measured within the half second they take no press.
    await pressSettled();
    await skip.getByRole("button", { name: "Skip", exact: true }).click();
  }
  await waitFor("Regeneration skipped", () => (trollRecord()?.settled?.regeneration?.state === "skipped" ? true : null));
  await escapeAll(page);
  let trollTurn = await alertCard(page, `${troll()}'s turn`);
  if (trollTurn && (await trollTurn.getAttribute("data-turn-folded")) !== null) {
    await pressSettled();
    await trollTurn.getByRole("button", { name: `Show ${troll()}'s turn` }).click();
    trollTurn = await alertCard(page, `${troll()}'s turn`);
  }
  if (trollTurn) {
    await trollTurn.getByRole("button", { name: "Reopen: Regeneration skipped" }).waitFor();
    await sweep.measure(page, "cu-turn-skipped", trollTurn);
  } else await sweep.missing(page, "cu-turn-skipped", "a skipped Regeneration left no turn card");
  await escapeAll(page);
  const rolled = await alertCard(page, `Death save for ${troll()}`);
  if (rolled) {
    // The skipped Regeneration's card has just left the column.
    await pressSettled();
    await rolled.getByRole("button", { name: "Roll", exact: true }).click();
    await rolled.getByRole("status").getByText(/^Rolled \d+/).waitFor();
    await rolled.getByRole("button", { name: "Done", exact: true }).waitFor();
    await sweep.measure(page, "cu-death-save-rolled", rolled);
  } else await sweep.missing(page, "cu-death-save-rolled", "the troll's death save card went once Regeneration was skipped");
  await escapeAll(page);

  // Back on its feet below its maximum, after more Fire, its next turn's Regeneration says so, with the note and its help.
  await ops.send({ t: "actor.hp", target: { tokenId: run.ids.troll }, change: { kind: "heal", amount: 40 } });
  await ops.send({ t: "actor.hp", target: { tokenId: run.ids.troll }, change: { kind: "damage", amount: 5, types: ["fire"] } });
  await turnTo(run.fight.thorn);
  await turnTo(run.fight.troll);
  const alive = await alertCard(page, `Regeneration for ${troll()}`);
  if (alive) {
    await alive.getByText(`${troll()} regenerates 15 HP.`, { exact: true }).waitFor();
    await alive.getByText("Recorded Fire damage may stop Regeneration.", { exact: true }).waitFor();
    await sweep.measure(page, "cu-regeneration-alive", alive);
  } else await sweep.missing(page, "cu-regeneration-alive", "the troll's turn below its maximum showed no Regeneration card");
  await escapeAll(page);
}

/** The troll's turn record as the DM's copy holds it. */
function trollRecord() {
  const t = dmSocket.state?.tokens[run.ids.troll];
  return t && "inline" in t.actor ? t.actor.inline.turnRecord : undefined;
}

/** What shows of an element: its box cut by every ancestor that clips, as the column's scroll box cuts the cards past its room. */
async function shownBox(el: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return el.evaluate((node) => {
    type Box = { l: number; r: number; t: number; b: number };
    type El = { getBoundingClientRect(): { left: number; right: number; top: number; bottom: number }; parentElement: El | null };
    const style = (n: El) => (globalThis as unknown as { getComputedStyle(n: El): { overflowX: string; overflowY: string } }).getComputedStyle(n);
    const rect = (n: El): Box => {
      const r = n.getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom };
    };
    let b = rect(node as unknown as El);
    for (let n = (node as unknown as El).parentElement; n; n = n.parentElement) {
      const s = style(n);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = rect(n);
      b = { l: Math.max(b.l, c.l), r: Math.min(b.r, c.r), t: Math.max(b.t, c.t), b: Math.min(b.b, c.b) };
    }
    return b.r - b.l > 0.5 && b.b - b.t > 0.5 ? { x: b.l, y: b.t, width: b.r - b.l, height: b.b - b.t } : null;
  });
}

/**
 * The dragon's turn card with its token bar open (4.2): where the bar,
 * docked, compact or spanning, stands across the alerts column, the card
 * folds to its row where it would not stack above the bar, and leaves the
 * column where even its row would meet it. Either way nothing of it shows
 * under the bar. Under another card the bar stacks below that card, and
 * the column stops above the bar, cutting the turn card. Alone, the bar
 * keeps its place and the card gives way.
 */
async function turnBesideBar(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  const card = page.locator('[data-alert="turn"]').filter({ visible: true });
  // Where the column stands across, read before the bar opens, since the card may leave it.
  const lane = (await card.count()) > 0 ? await card.first().boundingBox() : null;
  if (!lane || !(await canvasAt(page, { x: DRAGON_AT.x + 1, y: DRAGON_AT.y + 1 }))) return;
  const bar = await selectToken(page, redDragon(), { x: DRAGON_AT.x + 1, y: DRAGON_AT.y + 1 });
  if (!bar) return;
  // The card's form follows the bar's box once both are drawn.
  await page.waitForTimeout(400);
  const barBox = await bar.boundingBox();
  // Left out of the column, the card is not drawn at all. Cut by the column's room, it is drawn but may show nothing.
  const drawn = page.locator('[data-alert="turn"]');
  const kept = (await drawn.count()) > 0;
  const shows = kept ? await shownBox(drawn.first()) : null;
  const folded = kept && (await drawn.first().getAttribute("data-turn-folded")) !== null;
  const across = barBox !== null && barBox.x < lane.x + lane.width && barBox.x + barBox.width > lane.x;
  console.log(`${sweep.at}: the dragon's bar ${await bar.getAttribute("data-bar-mode")} at ${JSON.stringify(barBox)}, across ${across}, the turn card ${kept ? `${folded ? "folded" : "open"}, showing ${JSON.stringify(shows)}` : "left out"}`);
  if (across && barBox) {
    if (!kept) sweep.seen.add("cu-turn-hidden-bar");
    else {
      assert.ok(folded, `${sweep.at}: the turn card stands open across a docked bar`);
      if (shows) {
        const meets = shows.y < barBox.y + barBox.height && shows.y + shows.height > barBox.y;
        assert.ok(!meets, `${sweep.at}: what shows of the folded turn card, ${shows.y}-${shows.y + shows.height}, meets the bar at ${barBox.y}-${barBox.y + barBox.height}`);
        await sweep.measure(page, "cu-turn-fold-bar", drawn.first());
      } else sweep.seen.add("cu-turn-fold-bar");
    }
  }
  await closeBar(bar);
}

/** The combat screens at one size: Pat's on his page opened again, then the DM's, in their own fight, which ends with them. */
async function combatScreens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  try {
    await combatStart();
    pat.setDefaultTimeout(10_000);
    await openAt(pat, size, scale);
    await patCombatScreens(sweep, pat);
    await pat.goto("about:blank");
    await openAt(page, size, scale);
    await dmCombatScreens(sweep, page);
    // The DM's page stays open, since its socket is the room's copy every wait below reads.
    await openAt(pat, size, scale);
    await slotScreens(sweep, pat);
    await pat.goto("about:blank");
  } finally {
    await combatEnd();
  }
}

/** Thorn's classes for the slot screens: two die sizes, a Fighter whose subclass casts, an Other class, and a Wizard, adding up to his level of 7. */
const THORN_CLASSES = [
  { id: "fighter", level: 3, third: true },
  { id: "other", level: 2, die: 10 },
  { id: "wizard", level: 2 },
];

/**
 * Spell slots and Hit Point Dice (docs/design/design-v1-slots.md 3, 13), on
 * Pat's page in the combat screens' fight, Thorn back on his feet: the
 * turn card's folded slot row open, the bar's Uses drawer with Restore a
 * slot…, his page's quick band with its slots menu, its full slot rows, the Classes sheet with a Fighter and
 * an Other row and then its lowering line, Rest while the fight stops it,
 * and, the fight over, the Short Rest card with two die sizes, a typed
 * field and a landed roll.
 */
async function slotScreens(sweep: Sweep, page: Page): Promise<void> {
  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "heal", amount: 20 } });
  await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 7, classes: THORN_CLASSES } });
  await waitFor("Thorn's classes", () => (dmSocket.state?.characters[run.ids.thornChar]?.classes ? true : null));
  if (dmSocket.state?.encounter) await turnTo(run.fight.thorn);
  let turn = await alertCard(page, "Thorn's turn", { optional: true });
  if (turn && (await turn.getAttribute("data-turn-folded")) !== null) {
    await turn.getByRole("button", { name: "Show Thorn's turn" }).click();
    turn = await alertCard(page, "Thorn's turn");
  }
  if (turn) {
    await turn.getByRole("button", { name: "Use a slot…" }).click();
    await turn.getByRole("group", { name: "Use a slot" }).waitFor();
    await sweep.measure(page, "slots-turn-open", turn);
    await turn.getByRole("button", { name: "Dismiss Thorn's turn" }).click();
  } else await sweep.missing(page, "slots-turn-open", "Thorn's turn showed Pat no turn card");
  await escapeAll(page);
  // The heal's "Thorn is back on their feet." stands over Thorn's token on the smallest screen.
  await dismissToasts(page);
  const bar = await barUses(page, "Thorn", { x: 5, y: 5 });
  if (bar) {
    const restore = bar.drawer.getByRole("button", { name: "Restore a slot…" });
    if (await visible(restore)) await restore.click();
    await sweep.measure(page, "slots-bar-drawer", bar.drawer);
    await closeBar(bar.bar);
  } else await sweep.missing(page, "slots-bar-drawer", "a tap on Thorn opened no window");

  const scope = await thornsPage(page);
  // The quick band with a caster's slots at the end of its HP line, and the button's menu.
  const band = scope.locator("[data-quick-band]");
  await sweep.measure(page, "quick-band-slots", band);
  const slotsButton = band.getByRole("button", { name: /Use a spell slot$/ });
  if (await shows(slotsButton)) {
    await slotsButton.click();
    const slotsMenu = page.locator("[data-rvtt-popover]").filter({ has: page.getByRole("menu", { name: "Use a spell slot" }) });
    await sweep.measure(page, "quick-band-slots-menu", slotsMenu);
    await page.keyboard.press("Escape");
    await slotsMenu.waitFor({ state: "detached" });
  } else await sweep.missing(page, "quick-band-slots-menu", "Thorn's band held no slots button");
  const section = resourcesSection(scope);
  await section.locator("[data-slot-rows]").first().scrollIntoViewIfNeeded();
  await sweep.measure(page, "slots-section-page", section);
  await section.getByRole("button", { name: "Edit classes" }).click();
  const classes = resourceSheet(page, "Classes");
  await classes.getByRole("checkbox", { name: "Its subclass casts spells" }).waitFor();
  await sweep.measure(page, "slots-classes", classes);
  await classes.getByRole("button", { name: "Remove Wizard" }).click();
  await classes.getByText(/^Saving lowers Thorn's level from 7 to 5/).waitFor();
  await sweep.measure(page, "slots-classes-lowering", classes);
  await classes.getByRole("button", { name: "Save", exact: true }).click();
  const lowers = classes.getByRole("group", { name: "Lower Thorn to level 5?" });
  await lowers.waitFor();
  await sweep.measure(page, "slots-classes-lowering-asks", classes);
  await lowers.getByRole("button", { name: "Keep editing", exact: true }).click();
  await classes.getByRole("button", { name: "Cancel", exact: true }).click();
  await pressSettled();
  await classes.getByRole("button", { name: "Discard", exact: true }).click();
  await classes.waitFor({ state: "detached" });

  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "damage", amount: 4 } });
  const rest = scope.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Rest"]]');
  // The combat screens' fight still runs, which stops a player's rest (D-261222-320). These are its last screens, so it ends here for the card.
  if (dmSocket.state?.encounter) {
    await rest.getByText(/^You can rest once the fight ends\./).waitFor();
    await sweep.measure(page, "fe-rest-blocked", rest);
    await ops.endFight();
  } else await sweep.missing(page, "fe-rest-blocked", "no fight ran on Thorn's page");
  await rest.getByRole("button", { name: "Short Rest…", exact: true }).click();
  const d10 = rest.locator('[data-hit-die="10"]');
  await d10.waitFor();
  await sweep.measure(page, "slots-short-rest", rest);
  await d10.getByRole("button", { name: "Type a roll for a d10 Hit Point Die" }).click();
  await d10.getByRole("textbox", { name: "HP from one d10, your roll plus Constitution" }).waitFor();
  await sweep.measure(page, "slots-short-rest-typed", rest);
  await d10.getByRole("button", { name: "Cancel", exact: true }).click();
  const d6 = rest.locator('[data-hit-die="6"]');
  await d6.getByRole("button", { name: /^Roll a d6 Hit Point Die/ }).click();
  await d6.getByText(/^Rolled \d+ [+-] \d+: \d+ HP back/).first().waitFor();
  await sweep.measure(page, "slots-short-rest-rolled", rest);
  await rest.getByRole("button", { name: "Cancel", exact: true }).click();
  // ftd: both slot parts hidden on this device, Uses and Rest each end with their Hidden on this device line (docs/design/design-v1-features.md 6).
  const setSlotParts = (shown: boolean) =>
    page.evaluate((value) => {
      const w = globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void }; dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string | null }) => unknown };
      if (value === null) w.localStorage.removeItem("rvtt.features");
      else w.localStorage.setItem("rvtt.features", value);
      w.dispatchEvent(new w.StorageEvent("storage", { key: "rvtt.features", newValue: value }));
    }, shown ? null : JSON.stringify({ v: 1, dm: {}, player: { spellSlots: false, hitDice: false } }));
  await setSlotParts(false);
  try {
    const usesLine = section.getByRole("group", { name: "Hidden on this device" });
    if (await shows(usesLine)) await sweep.measure(page, "slots-hidden-uses", section);
    else await sweep.missing(page, "slots-hidden-uses", "Uses held no Hidden on this device line with the slot parts hidden");
    const restLine = rest.getByRole("group", { name: "Hidden on this device" });
    if (await shows(restLine)) await sweep.measure(page, "slots-hidden-rest", rest);
    else await sweep.missing(page, "slots-hidden-rest", "Rest held no Hidden on this device line with Hit Point Dice hidden");
  } finally {
    await setSlotParts(true);
  }
  await closeSheets(page);
}

/** Request a roll as the needle trap's Ask to disarm opens it over its pane, closed again by Cancel. */
async function requestScreen(sweep: Sweep, page: Page, pane: Locator): Promise<void> {
  const ask = pane.getByRole("button", { name: "Ask to disarm", exact: true });
  if (!(await visible(ask))) return sweep.missing(page, "request-roll", "the needle trap's pane has no Ask to disarm");
  await ask.scrollIntoViewIfNeeded();
  await ask.click();
  const sheet = page.getByRole("dialog", { name: "Request a roll" });
  if (!(await shows(sheet))) return sweep.missing(page, "request-roll", "Ask to disarm opened no request");
  await sweep.measure(page, "request-roll", sheet);
  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await sheet.waitFor({ state: "detached" });
}

/**
 * Opens the group save page a trap card's Save and damage opens, from the
 * trap's card in the column or over the screen: the Dice sheet on a
 * phone, the Dice tab panel on a computer. `trap` is the trap's name,
 * which starts the card's name and the page's first line. Returns the
 * page's host, or why it did not open.
 */
async function openTrapSave(page: Page, trap: string): Promise<Locator | string> {
  const name = new RegExp(`^${trap} went off`);
  // The card in the column, or over the screen where the column's summary row stands in for its cards.
  const findCard = async (): Promise<Locator | null> => {
    const inColumn = page.getByRole("group", { name }).filter({ visible: true }).first();
    const summary = page.getByRole("button", { name: SUMMARY_NAME }).filter({ visible: true }).first();
    if (!(await shows(inColumn.or(summary).first()))) return null;
    if (await visible(inColumn)) return inColumn;
    await summary.click();
    const overlay = page.getByRole("dialog", { name: "Alerts" });
    if (!(await shows(overlay))) return null;
    const over = overlay.getByRole("group", { name }).first();
    return (await shows(over)) ? over : null;
  };
  let card = await findCard();
  const fold = card?.locator("button[aria-expanded=false]");
  if (card && fold && (await visible(fold))) {
    // Opened, a card on a short phone can leave the column too short for it, and the cards then move over the screen, so it is found again once it holds still or has gone. The element itself is watched: a locator would wait on for another card once it hides.
    const opened = await card.elementHandle();
    // The trap has just gone off, and its card came in over the others.
    await pressSettled();
    await fold.first().click();
    let last = "";
    let still = 0;
    await waitFor("the opened card to hold still or go", async () => {
      const box = JSON.stringify(await opened?.boundingBox().catch(() => null));
      still = box === last ? still + 1 : 0;
      last = box;
      return still >= 2 ? true : null;
    }, SHOWS_MS);
    await opened?.dispose();
    card = await findCard();
  }
  if (!card) return `no card showed for ${trap}'s springing`;
  // On a computer the card comes open, so nothing above has waited until it takes a press.
  await pressSettled();
  await card.getByRole("button", { name: "Save and damage", exact: true }).click();
  const host = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').or(page.getByRole("tabpanel", { name: /Dice/ }));
  if (!(await shows(host.getByText(new RegExp(`^From ${trap}`)).first()))) return "Save and damage opened no group save page";
  return host;
}

/**
 * The group save page a trap card's Save and damage opens (openTrapSave).
 * Discard closes it again, and the card's springing waits on for
 * settleTraps.
 */
async function groupSaveScreen(sweep: Sweep, page: Page, screen: string, trap: string): Promise<void> {
  const host = await openTrapSave(page, trap);
  if (typeof host === "string") return sweep.missing(page, screen, host);
  if (screen === "group-save-row") {
    // FL-3: measure the expanded typed override, which the closed row never exposed to the sweep.
    await host.getByRole("radiogroup", { name: "What they roll" }).getByRole("radio", { name: "No save" }).check({ force: true });
    await host.getByLabel("Damage", { exact: true }).fill("11 cold + 3 fire");
    await host.getByRole("button", { name: /'s damage, .*Change it/ }).first().click();
    await host.getByLabel(/'s damage$/).first().fill("11 cold + 3 fire");
  }
  if (screen === "group-save-row") await host.locator("[data-damage-summary]").first().waitFor();
  await sweep.measure(page, screen, host);
  if (screen === "group-save-row") {
    // FL-4: a valid long formula must fit before rolling, including at 320 px and 130%.
    const formula = Array.from({ length: 20 }, () => "1d6").join("+");
    await host.getByLabel("Damage", { exact: true }).fill(`${formula} cold + 7 fire`);
    const slip = host.getByRole("group", { name: "Outcome", exact: true }).locator("[data-damage-summary]");
    await slip.filter({ hasText: formula }).waitFor();
    await sweep.measure(page, "fl4-long-formula", slip);
    // The measure shoots only a failure. This one is for the eye, since the slip wraps its long formula (FL4-SONNET-2).
    await slip.scrollIntoViewIfNeeded();
    await shots.take(page, `alignment-${sweep.at}-fl4-long-formula-wrapped`);
  }
  await host.getByRole("button", { name: "Discard", exact: true }).first().click();
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (await visible(sheet)) {
    await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
  }
}

/** Short screens fold a new request into Roll asked until the player opens it. */
async function playerRequestCard(page: Page): Promise<Locator | null> {
  const card = page.getByRole("dialog", { name: "The DM asks for a roll" }).filter({ visible: true }).first();
  const summary = page.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
  if (!(await shows(card.or(summary).first()))) return null;
  if (!(await visible(card))) await summary.click();
  return (await shows(card)) ? card : null;
}

/** Pat's ask card, as the DM asks for Thorn's save: Thorn has no stat block, so the card's roll row holds the bonus field and the extra dice. */
async function askScreen(sweep: Sweep, page: Page): Promise<void> {
  const id = uuidv7();
  await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
  const card = await playerRequestCard(page);
  if (card) {
    await sweep.measure(page, "pat-ask", card);
    // Thorn has no stat block: his Roll waits for a bonus, then offers the one-roll menu with Secret shown off for the request.
    await card.getByLabel("Your bonus for Thorn").fill("+2");
    await rollMenuScreen(sweep, page, "dpf1-menu-request", card.getByRole("button", { name: /^Roll d20\+2 for Thorn$/ }), /^Roll options for Roll d20\+2 for Thorn$/, card, () => playerRequestCard(page));
  } else await sweep.missing(page, "pat-ask", "the DM's ask showed no card");
  await ops.send({ t: "roll.close", rollIds: [id] });
  await page.locator('[aria-label="The DM asks for a roll"]').first().waitFor({ state: "detached" });
}

/** A line for each side where a notice in an open sheet stands off the edge of the sheet's own content. One at its widest is centered in a wider sheet and has no edge to meet. */
async function noticeEdgeLines(sheet: Locator, at: string, which = "[data-rvtt-life-notice]"): Promise<string[]> {
  return sheet.evaluate((el, { at, which }) => {
    type El = { offsetWidth: number; querySelector(s: string): El | null; getBoundingClientRect(): { left: number; right: number; width: number } };
    const css = (e: El) => (globalThis as unknown as { getComputedStyle(e: El): { paddingLeft: string; paddingRight: string; maxWidth: string } }).getComputedStyle(e);
    const root = el as unknown as El;
    const body = root.querySelector("[data-pane-body]")!;
    const notice = root.querySelector(`[data-rvtt-modal-notices] ${which}`)!;
    const b = body.getBoundingClientRect();
    const n = notice.getBoundingClientRect();
    // The interface size zooms the sheet, so its paddings are brought to the page's own px.
    const zoom = n.width / notice.offsetWidth;
    const left = b.left + parseFloat(css(body).paddingLeft) * zoom;
    const right = b.right - parseFloat(css(body).paddingRight) * zoom;
    if (right - left > parseFloat(css(notice).maxWidth) * zoom + 1) return [];
    const sides = [["left", n.left, left], ["right", n.right, right]] as const;
    return sides.flatMap(([side, is, want]) => (Math.abs(is - want) > 1 ? [`${at}: the notice's ${side} edge at ${is.toFixed(1)}, the sheet's content at ${want.toFixed(1)}`] : []));
  }, { at, which });
}

/**
 * FE-10's lasting notice (fresh-eyes announce section 9): Thorn at 0 HP, the
 * notice measured unanswered, then Thorn healed whole again, which takes it
 * away, so the next size's fall is a new one and shows again.
 */
async function lifeNoticeScreen(sweep: Sweep, page: Page, size: Size): Promise<void> {
  const hp = (dmSocket.state?.characters[run.ids.thornChar]?.actor as { hp?: { cur: number } } | undefined)?.hp?.cur ?? 0;
  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "damage", amount: hp } });
  const notice = page.locator("[data-rvtt-life-notices]");
  if (await showsWithin(notice, 10_000)) await sweep.measure(page, "fe-life-notice", notice);
  else await sweep.missing(page, "fe-life-notice", "Thorn at 0 HP showed no notice");
  if (size.touch) {
    const sheet = await openPanel(page, "Characters");
    const inSheet = sheet.locator("[data-rvtt-modal-notices] [data-rvtt-life-notices]");
    if (await showsWithin(inSheet, 3_000)) {
      await sweep.measure(page, "fe-life-notice-sheet", inSheet);
      await sweep.add(page, "fe-life-notice-sheet", await noticeEdgeLines(sheet, `${sweep.at} fe-life-notice-sheet`));
    } else if (PHONE_ROOTS.has(size.name)) await sweep.missing(page, "fe-life-notice-sheet", "the open sheet held no notice");
    await closeSheets(page);
  }
  await ops.send({ t: "actor.hp", target: { characterId: run.ids.thornChar }, change: { kind: "heal", amount: hp } });
  await notice.waitFor({ state: "detached" }).catch(() => {});
  await dismissToasts(page);
}

/**
 * A player's next step (fresh-eyes arrival B6): a fight that began without
 * Thorn asks Pat to bring him in, and the notice is measured in the form
 * the window gives it, its words over its buttons or its one row. On a
 * computer another tab than Initiative is open, which holds the join
 * itself. Then the sweep's own fight again, which takes the notice away.
 */
async function nextStepScreen(sweep: Sweep, page: Page): Promise<void> {
  await escapeAll(page);
  await closeSheets(page);
  if (await visible(page.getByRole("tablist", { name: "Panels" }))) await openPanel(page, "Chat");
  await ops.endFight();
  // The boss on its own turn, so the new fight shows Pat a row that is not the last fight's.
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.ids.boss, value: 9 }] });
  await ops.send({ t: "encounter.next" });
  const notice = page.locator('[data-rvtt-next-step="join"]');
  if (await shows(notice)) {
    // The one row's Dismiss is an X, with no words of its own. Its tooltip, hidden beside it, has the word too.
    const row = (await notice.getByRole("button", { name: "Dismiss", exact: true }).textContent()) === "";
    await sweep.measure(page, row ? "fe-next-step-row" : "fe-next-step", notice);
  } else await sweep.missing(page, "fe-next-step", "a fight without Thorn asked Pat nothing");
  await restartFight();
  await notice.waitFor({ state: "detached" }).catch(() => {});
}

/**
 * The Outliner (fresh-eyes announce section 9), as `screen`: its search and
 * its tree, whose second lines name cells. The DM's holds every group with
 * its chips, and a player's the one group of what they see.
 */
async function outlinerScreen(sweep: Sweep, page: Page, screen: string): Promise<void> {
  const panel = await openPanel(page, "Outliner");
  // Only the lines near the view are drawn, and on a short sheet the chips fill the view alone.
  await panel.getByRole("tree").evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "start" })).catch(() => {});
  if (await shows(panel.getByRole("treeitem", { level: 2 }).first())) await sweep.measure(page, screen, panel);
  else await sweep.missing(page, screen, "the Outliner listed nothing on the scene");
  await closeSheets(page);
}

/** Pat's screens at one size: his ask card on a phone, his fall's notice, the Ruler, a drag's stop note, the toast of his own walk, and his Outliner. */
async function patScreens(sweep: Sweep, page: Page, size: Size): Promise<void> {
  if (PHONE_ROOTS.has(size.name)) await askScreen(sweep, page);
  await lifeNoticeScreen(sweep, page, size);
  // A player's board at a small zoom may show no name, so only its stage is required.
  await sweep.pills(page, "pat-board", { points: await trapPoints(page, false) });
  await resetThorn();
  await patCrosses();
  const own = toasts(page, /^Thorn: /);
  if (await shows(own.first())) await sweep.measure(page, "toast-player", own);
  else await sweep.missing(page, "toast-player", "no toast for Thorn's walk over the trip wire");
  await dismissToasts(page);
  await resetThorn();

  // The Ruler: its options, a walking ruler round the wall held mid-drag, let go and kept twice, its kept list and its Measure chip.
  await pickTool(page, "Ruler");
  const bar = page.getByRole("toolbar", { name: "Ruler options" });
  await bar.waitFor();
  await pickOption(page, "Ruler", "Measure", "Walking");
  await sweep.measure(page, "ruler-options", bar);
  const a = await pagePoint(page, BOUNDS, { x: 5.5, y: 5.5 });
  const b = await pagePoint(page, BOUNDS, { x: 15.5, y: 9.5 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12);
  await page.locator("[data-options-reading]").first().waitFor().catch(() => {});
  await sweep.measure(page, "ruler-live", bar);
  await sweep.pills(page, "ruler-live-pills", { needPills: true });
  await page.mouse.up();
  await sweep.measure(page, "ruler-done", bar);
  await pressOption(page, "Ruler", "Keep this ruler on the map");
  // Thorn's walks leave the Kobold's reach, so on a short phone his folded turn card can lie over the map's top: the second ruler starts on the first row below it that takes a press.
  let c = await pagePoint(page, BOUNDS, { x: 2.5, y: 2.5 });
  for (let y = 3.5; y <= 6.5 && !(await assertCanvasAt(page, c).then(() => true, () => false)); y++) c = await pagePoint(page, BOUNDS, { x: 2.5, y });
  const d = await pagePoint(page, BOUNDS, { x: 8.5, y: 11.5 });
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(c.x + ((d.x - c.x) * i) / 8, c.y + ((d.y - c.y) * i) / 8);
  await page.mouse.up();
  await pressOption(page, "Ruler", "Keep this ruler on the map");
  await sweep.measure(page, "ruler-kept-row", bar);
  await sweep.pills(page, "ruler-kept-pills", { needPills: true });
  const kept = bar.getByRole("button", { name: /^Kept/ });
  const moreButton = bar.getByRole("button", { name: "More options" });
  const opener = (await visible(kept)) ? kept.first() : (await visible(moreButton)) ? moreButton.first() : null;
  if (opener) {
    await opener.click();
    const pop = page.getByRole("dialog").filter({ visible: true }).last();
    await pop.waitFor();
    await sweep.measure(page, "ruler-kept-list", pop);
    await escapeAll(page);
  } else await sweep.missing(page, "ruler-kept-list", "neither Kept nor More options showed");
  const chip = bar.getByRole("button", { name: /^Measure:/ });
  if (await visible(chip)) {
    await chip.first().click();
    const pop = page.getByRole("dialog", { name: "Measure" });
    await pop.waitFor();
    await sweep.measure(page, "ruler-measure-chip", pop);
    await escapeAll(page);
  }
  for (const [id, drawing] of Object.entries(dmSocket.state?.drawings ?? {})) if ((drawing as { kind?: string }).kind === "ruler") await ops.send({ t: "drawing.delete", drawingId: id });

  // A drag stopped by a wall, held for its pills, then its stop note.
  await pickTool(page, "Select");
  await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 11, y: 9, elevation: 0 } });
  await setWall(true);
  const from = await pagePoint(page, BOUNDS, { x: 11.5, y: 9.5 });
  const to = await pagePoint(page, BOUNDS, { x: 15.5, y: 9.5 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  await sweep.pills(page, "drag-pills", { needPills: true });
  await page.mouse.up();
  const note = page.locator("[data-stop-note]");
  if (await shows(note.first())) {
    await sweep.measure(page, "stop-note", note.first());
    // The full note opens with a pane's header (StopNote.tsx PaneHeader), held to a map pane's place. A compact one lays its sentence in a scrolling body beside Close instead.
    if ((await note.first().locator("[data-stop-note-body]").count()) === 0) await sweep.add(page, "stop-note-header", headerLines(await headerPlaces(note.first()), `${sweep.at} stop-note`));
  } else await sweep.missing(page, "stop-note", "the walk into the wall showed no stop note");
  await escapeAll(page);
  await setWall(false);
  await resetThorn();

  // A drop onto a rise no stairs reach holds at its foot under the ledge's two-line sentence, whose header row is Close's 44 px box (lp42fix-align).
  const rise = [16, 17, 18].flatMap((x) => [8, 9, 10].map((y) => `${x},${y}`));
  await ops.send({ t: "build.height", sceneId: run.sceneId, cells: rise, height: 10 });
  await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 11, y: 9, elevation: 0 } });
  const onto = await pagePoint(page, BOUNDS, { x: 17.5, y: 9.5 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((onto.x - from.x) * i) / 12, from.y + ((onto.y - from.y) * i) / 12);
  await page.mouse.up();
  const ledgeNote = page.locator("[data-stop-note]").filter({ hasText: /^Ledge in the way\./ });
  if (await shows(ledgeNote.first())) {
    await sweep.measure(page, "stop-note-ledge", ledgeNote.first());
    if ((await ledgeNote.first().locator("[data-stop-note-body]").count()) === 0) await sweep.add(page, "stop-note-ledge-header", headerLines(await headerPlaces(ledgeNote.first()), `${sweep.at} stop-note-ledge`));
  } else await sweep.missing(page, "stop-note-ledge", "the drop onto the rise showed no ledge note");
  await escapeAll(page);
  await ops.send({ t: "build.height", sceneId: run.sceneId, cells: rise, height: 0 });
  await resetThorn();

  // Pat's strip after his own move, Undo move in Roll's place where it fits (docs/design/design-v1-bar-compact.md 3.3), on the upright phones the design measured. The row is the strip's content, measured wherever the strip draws one.
  if (PHONE_ROOTS.has(size.name)) {
    // A cell south, which no other token takes: dropped on the warhorse's cell, Thorn's release could land on the warhorse wherever the map's hit areas are drawn late, as on a slow runner, so nothing was selected, and the tap after it opened the warhorse.
    const start = await pagePoint(page, BOUNDS, { x: 5.5, y: 5.5 });
    const end = await pagePoint(page, BOUNDS, { x: 5.5, y: 6.5 });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + ((end.x - start.x) * i) / 8, start.y + ((end.y - start.y) * i) / 8);
    await page.mouse.up();
    await waitFor("Thorn a cell south", () => (dmSocket.state?.tokens[run.ids.thorn]?.y === 6 ? true : null), SHOWS_MS);
    const moved = page.getByRole("dialog", { name: "Thorn actions" });
    const strip = (await showsWithin(moved, 1_500)) ? moved : await selectToken(page, "Thorn", { x: 5, y: 6 });
    if (strip) {
      const row = strip.locator("[data-rest-row]");
      await sweep.measure(page, "rest-row-pat", row, { optional: (await row.count()) === 0 });
    } else await sweep.missing(page, "rest-row-pat", "a tap on the moved Thorn opened no window");
    await escapeAll(page);
    await resetThorn();
  }

  // Pat's other toasts (live play 18): the DM's whisper, an undo the DM's move overtook, and the DM's roll with its die.
  await toastScreen(sweep, page, "pat-toast-whisper", /hear chanting/, () => ops.send({ t: "log.whisper", to: [run.patId], text: "You hear chanting." }));
  await toastScreen(sweep, page, "pat-toast-refusal", /^Could not undo/, () => refusedUndo(page, patOps, ops));
  await toastScreen(sweep, page, "pat-toast-roll", /Perception/, () => rollFor(ops, run.ids.goblin));
  await resetThorn();
  await outlinerScreen(sweep, page, "fe-outliner-player");
  if (CHAT_AT.has(size.name)) await chatScreens(sweep, page);

  // Pat's pause screen while the DM blacks out the players' view (live play 18).
  await ops.send({ t: "view.blackout", blackout: true });
  const paused = page.getByText("The DM has paused the game.");
  if (await shows(paused)) await sweep.measure(page, "pat-blackout", page.locator("body"));
  else await sweep.missing(page, "pat-blackout", "the blackout showed no pause screen");
  await ops.send({ t: "view.blackout", blackout: false });
  await paused.waitFor({ state: "detached" });
}

/**
 * Gives a message's line the widest time a clock shows, so what its line has
 * room for never hangs on when the sweep runs: 10:38 PM leaves less than
 * 9:05 PM. The space in it is the narrow one Chrome writes. Only the text
 * node changes, which React goes on using.
 */
async function widestTime(row: Locator): Promise<Locator> {
  await row.locator("time").first().evaluate((el) => {
    const words = (el as unknown as { firstChild: { nodeValue: string | null } }).firstChild;
    words.nodeValue = "10:38\u202fPM";
  });
  return row;
}

/**
 * Chat as Pat writes in it: its head, his message with Edit at its end, the
 * edit of it, the message once edited with its earlier words open, and a
 * reply to the DM's whisper (pat-toast-whisper) over a message half written.
 */
async function chatScreens(sweep: Sweep, page: Page): Promise<void> {
  await escapeAll(page);
  await dismissToasts(page);
  const chat = await openPanelOf(page, "Chat");
  const field = chat.locator("form input");
  const form = chat.locator("form");
  const row = (words: string) => chat.locator("li[data-log-id]").filter({ hasText: words }).last();
  await sweep.measure(page, "pat-chat-head", chat.getByRole("switch", { name: "Messages only" }).locator("../.."));
  await field.fill(`I rolled a 51 at ${sweep.at}`);
  await field.press("Enter");
  const edit = row(`I rolled a 51 at ${sweep.at}`).getByRole("button", { name: /^Edit your message/ });
  if (!(await shows(edit))) return sweep.missing(page, "pat-chat-row", "Pat's message offered no Edit");
  await sweep.measure(page, "pat-chat-row", await widestTime(row(`I rolled a 51 at ${sweep.at}`)));
  // Longer than a press is ignored for as the second of a double tap.
  const pace = () => page.waitForTimeout(600);
  await pace();
  await edit.click();
  await field.fill(`I rolled a 15 at ${sweep.at}`);
  await sweep.measure(page, "pat-chat-edit", form);
  await pace();
  await field.press("Enter");
  const edited = row(`I rolled a 15 at ${sweep.at}`).getByRole("button", { name: /^Edited at/ });
  if (await shows(edited)) {
    await edited.click();
    await sweep.measure(page, "pat-chat-edited", await widestTime(row(`I rolled a 15 at ${sweep.at}`)));
  } else await sweep.missing(page, "pat-chat-edited", "the saved edit marked no line as edited");
  await field.fill("Half a message");
  await pace();
  await row("You hear chanting.").getByRole("button", { name: /^Reply to/ }).click();
  await chat.getByText("Your message to Everyone is set aside.").waitFor();
  await sweep.measure(page, "pat-chat-reply", form);
  await pace();
  await chat.getByRole("button", { name: /^End reply to/ }).click();
  await field.fill("");
  await escapeAll(page);
}

/**
 * Drawn cases for the helper itself: each shape the polish pass found
 * (docs/design/design-v1-polish.md 1), and the shape its fix gives (section 2),
 * so the helper is shown to catch the one and pass the other without the
 * app. Each case is a root of its own, named by `data-case`. The doctype
 * lays them out in standards mode, as the app is: in quirks mode a line
 * that holds only a lowered span does not grow, so its words never move.
 */
// ------------------------------------------------------------ the second icon pass (docs/design/design-v1-icons-2.md 15)

/**
 * The second icon pass's sizes (docs/design/design-v1-icons-2.md 1): the 130%
 * phones, an upright phone at 115% and 85%, and a computer at 100%, 115%
 * and 85%. Touch ones first, so the DM's touch context closes before the
 * mouse one opens.
 */
const IC2_PHONE: Size = { name: "390x844", width: 390, height: 844, touch: true };
const IC2_DESK: Size = { name: "1280x800", width: 1280, height: 800, touch: false };
const IC2_AT: { size: Size; scale: number }[] = [
  { size: { name: "320x568", width: 320, height: 568, touch: true }, scale: 1.3 },
  { size: IC2_PHONE, scale: 1.3 },
  { size: IC2_PHONE, scale: 1.15 },
  { size: IC2_PHONE, scale: 0.85 },
  { size: IC2_DESK, scale: 1 },
  { size: IC2_DESK, scale: 1.15 },
  { size: IC2_DESK, scale: 0.85 },
];
/** Wren's cell, clear of the other tokens, the traps and the walls. */
const WREN_AT = { x: 2, y: 2 };

/**
 * The pass's fight, on the sweep's room: Thorn at level 7 with a stat
 * block, so his folded Stat block reads "Level 7, PB +3" beside Take a
 * shape, and a counted Hex. Wren a druid with known forms, Exhaustion 2
 * and Poisoned, whose Stat block holds "4 shapes". The goblin hidden from players,
 * locked and its name hidden. Thorn, the goblin and Wren in a fight on
 * Thorn's turn with the turn timer on, so the round header draws its clock.
 */
async function ic2Start(): Promise<void> {
  await settleTraps();
  await ops.endFight();
  await resetThorn();
  const stats = (wis: number) => ({ abilities: { str: 16, dex: 12, con: 14, int: 10, wis, cha: 10 }, saves: ["str", "con"], skills: { athletics: "prof" }, spellAbility: "wis", rolls: [] });
  await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 7, stats: stats(12) } });
  await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.thornChar }, effect: { id: uuidv7(), key: "hexed", level: 3 } });
  await ops.send({ t: "character.create", character: { id: run.ids.wrenChar, name: "Wren", size: "medium", ownerIds: [run.patId], actor: actor({ hp: { cur: 22, max: 22, temp: 0 } }) } });
  await ops.send({ t: "character.update", characterId: run.ids.wrenChar, patch: { level: 4, knownForms: ["wolf", "brown-bear", "giant-spider", "riding-horse"], stats: stats(16) } });
  await ops.send({ t: "token.create", token: { id: run.ids.wren, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Wren", ...WREN_AT, disposition: "ally", actor: { ref: run.ids.wrenChar } } });
  await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.wrenChar }, effect: { id: uuidv7(), key: "exhaustion", level: 2 } });
  // A chip with no number, which draws its art (docs/design/design-v1-icons-2.md 4).
  await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.wrenChar }, effect: { id: uuidv7(), key: "poisoned" } });
  await ops.send({ t: "token.update", tokenId: run.ids.goblin, patch: { visibility: "dm", locked: true, nameHidden: true } });
  // The goblin's turn comes at every size for the alert lines, and must leave it hidden.
  await ops.send({ t: "room.update", settings: { turnTimerSec: 0, revealHiddenOnTurn: false } });
  Object.assign(run.fight, { thorn: uuidv7(), goblin: uuidv7(), wren: uuidv7() });
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: run.fight.thorn, tokenId: run.ids.thorn, value: 20 },
      { id: run.fight.goblin, tokenId: run.ids.goblin, value: 14 },
      { id: run.fight.wren, tokenId: run.ids.wren, value: 12 },
    ],
  });
  await waitFor("the icon pass's fight", () => dmSocket.state?.encounter?.entries.some((e) => e.id === run.fight.wren) || null);
  await turnTo(run.fight.thorn);
  await ops.send({ t: "room.update", settings: { turnTimerSec: 300 } });
}

/** A token's panel, from Details on its bar: the side panel's Token tab, or a phone's sheet. */
async function ic2TokenPanel(page: Page, name: string, heading: string, cell: { x: number; y: number }): Promise<Locator | null> {
  await closeSheets(page);
  await escapeAll(page);
  const bar = await selectToken(page, name, cell);
  if (!bar) return null;
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: sideTabName("Token") }).or(page.getByRole("region", { name: "Token", exact: true }));
  await panel.getByRole("heading", { name: heading }).first().waitFor();
  return panel.first();
}

/** Folds every open group of a panel, so each header shows its summary. */
async function foldGroups(panel: Locator): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const open = panel.locator("button[data-group-fold][aria-expanded=true]");
    if ((await open.count()) === 0) return;
    await open.first().click();
  }
}

/**
 * Every folded group's header inside its row (review IC2BUILD-ASTRA-01):
 * the chevron, the icon, the name and the summary end within the heading,
 * and the heading within the row, which never scrolls sideways. Lines
 * name each header that runs out, and `folded` counts those read.
 */
async function groupOverflowLines(root: Locator, at: string, screen: string): Promise<{ lines: string[]; folded: number }> {
  const found = await root.evaluate((el) => {
    type El = { textContent: string | null; scrollWidth: number; clientWidth: number; parentElement: El | null; children: ArrayLike<El>; querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El>; getBoundingClientRect(): { right: number; width: number } };
    const out: string[] = [];
    let folded = 0;
    for (const group of Array.from((el as unknown as El).querySelectorAll("[data-panel-group]"))) {
      const fold = group.querySelector(':scope > div > h3 > [data-group-fold][aria-expanded="false"]');
      const heading = fold?.parentElement ?? null;
      const row = heading?.parentElement ?? null;
      if (!fold || !heading || !row || heading.getBoundingClientRect().width === 0) continue;
      folded++;
      const label = (fold.querySelector("span[id]")?.textContent ?? "").trim();
      const edge = heading.getBoundingClientRect().right;
      for (const part of Array.from(fold.children)) {
        const r = part.getBoundingClientRect();
        if (r.width > 0 && r.right > edge + 0.5) out.push(`${label}: a part of its header ends ${(r.right - edge).toFixed(1)} px past its heading`);
      }
      if (edge > row.getBoundingClientRect().right + 0.5) out.push(`${label}: its heading ends past its row`);
      if (row.scrollWidth > row.clientWidth + 1) out.push(`${label}: its row scrolls sideways, ${row.scrollWidth} in ${row.clientWidth}`);
    }
    return { out, folded };
  });
  // The Dice panel's folded Saves and checks and Skills lines only preview: they draw no frame (D-261031-290), so the mark check skips them and this one says they hold none.
  const preview = "[data-roll-options] [data-group-fold]";
  const framed = await root.locator(`${preview} [data-proficiency-mark]`).count();
  const framedLines = framed > 0 ? [`${at} ${screen}: ${framed} names in a folded Saves and checks or Skills line draw a frame`] : [];
  return { lines: [...found.out.map((line) => `${at} ${screen}: ${line}`), ...framedLines, ...await proficiencyLines(root, `${at} ${screen}`, false, preview)], folded: found.folded };
}


/**
 * The names of a panel's groups that sit in no other group at one left edge,
 * within 1 px, and their chevrons and icons likewise where drawn
 * (docs/design/design-v1-panel-groups.md 11). measureAlignment measures each
 * row apart, so a group that lost its lead's space (Join requests' name sat
 * 24 px left of its folding peers') passed it. Every group is found by its
 * name's mark, since a group with no fold has no button to find it by.
 */
async function groupNameEdges(root: Locator, at: string, screen: string): Promise<string[]> {
  const found = await root.evaluate((rootEl) => {
    type El = {
      textContent: string | null;
      parentElement: El | null;
      closest(s: string): El | null;
      querySelector(s: string): El | null;
      querySelectorAll(s: string): ArrayLike<El>;
      getBoundingClientRect(): { left: number; width: number; height: number };
    };
    const top = rootEl as unknown as El;
    const groups = Array.from(top.querySelectorAll("[data-panel-group]")).filter((g) => {
      const outer = g.parentElement?.closest("[data-panel-group]") ?? null;
      return outer === null || outer === top.closest("[data-panel-group]");
    });
    const drawn = (el: El | null) => el !== null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const edges: { kind: string; label: string; left: number }[] = [];
    for (const group of groups) {
      const name = Array.from(group.querySelectorAll("[data-group-name]")).find((n) => n.closest("[data-panel-group]") === group) ?? null;
      if (!name || !drawn(name)) continue;
      const label = (name.textContent ?? "").trim();
      edges.push({ kind: "name", label, left: name.getBoundingClientRect().left });
      // The lead is the first column of the header's grid: a chevron, a reserved space or an icon.
      const head = name.parentElement?.parentElement ?? null;
      const lead = head && head.querySelector(":scope > span:first-child") !== name.parentElement ? head.querySelector(":scope > span:first-child") : null;
      const first = lead?.querySelector(":scope > *") ?? null;
      if (first && drawn(first)) edges.push({ kind: "lead", label, left: first.getBoundingClientRect().left });
      const icon = Array.from(group.querySelectorAll("[data-group-icon]")).find((n) => n.closest("[data-panel-group]") === group) ?? null;
      if (icon && drawn(icon)) edges.push({ kind: "icon", label, left: icon.getBoundingClientRect().left });
    }
    // The parts that fold in the new look (client/components/kinds/Parts.tsx Fold) have their name at the same edge, and their arrows at another.
    for (const fold of Array.from(top.querySelectorAll('button[data-kind="openLine"]'))) {
      const name = fold.querySelector("[data-words]");
      const arrow = fold.querySelector(":scope > svg:last-child");
      const label = (name?.textContent ?? "").trim();
      // One inside another's body, as Spells in a stat block, has its name on the body's edge, where the group's own name stands after its icon.
      const group = fold.closest("[data-panel-group]");
      const outer = group?.querySelector('button[data-kind="openLine"]') ?? null;
      const inside = outer !== null && outer !== fold ? ` in ${(outer.querySelector("[data-words]")?.textContent ?? "").trim()}` : "";
      if (name && drawn(name)) edges.push({ kind: `name${inside}`, label, left: name.getBoundingClientRect().left });
      if (arrow && drawn(arrow)) edges.push({ kind: "arrow", label, left: arrow.getBoundingClientRect().left });
    }
    return edges;
  });
  const out: string[] = [];
  for (const kind of new Set(found.map((e) => e.kind))) {
    const of = found.filter((e) => e.kind === kind);
    if (of.length < 2) continue;
    const least = Math.min(...of.map((e) => e.left));
    const most = Math.max(...of.map((e) => e.left));
    if (most - least > LIMIT_PX) out.push(`${at} ${screen}: group ${kind}s span ${(most - least).toFixed(1)} px (${of.map((e) => `${e.label} ${(e.left - least).toFixed(1)}`).join(", ")})`);
  }
  return out;
}

/**
 * A whole summary (Group's `wholeSummary`, docs/design/design-v1-panel-groups.md
 * 4.2) never cut while it shares its name's line: it moves under the name
 * whole instead, and is cut only where that line of its own is too short.
 * For the roots whose groups ask for it (the DM panel and This
 * device), so every summary there is held to it, and a group that lost the
 * prop fails rather than drop out of the check.
 */
async function wholeSummaryLines(root: Locator, at: string, screen: string): Promise<string[]> {
  const found = await root.evaluate((rootEl) => {
    type El = {
      textContent: string | null;
      scrollWidth: number;
      clientWidth: number;
      getAttribute(n: string): string | null;
      querySelectorAll(s: string): ArrayLike<El>;
      getBoundingClientRect(): { top: number; bottom: number; width: number };
    };
    const g = globalThis as unknown as { document: { getElementById(id: string): El | null } };
    const out: string[] = [];
    for (const button of Array.from((rootEl as unknown as El).querySelectorAll("[data-group-fold], [data-group-open]"))) {
      const nameId = button.getAttribute("aria-labelledby");
      const name = nameId ? g.document.getElementById(nameId) : (button.querySelectorAll("[data-group-name]")[0] ?? null);
      const summaryId = (button.getAttribute("aria-describedby") ?? "").split(" ")[0] ?? "";
      const summary = summaryId ? g.document.getElementById(summaryId) : null;
      if (!name || !summary || summary.getBoundingClientRect().width === 0) continue;
      const shares = summary.getBoundingClientRect().top < name.getBoundingClientRect().bottom - 0.5;
      if (shares && summary.scrollWidth > summary.clientWidth + 0.5) out.push(`${(name.textContent ?? "").trim()}: its whole summary "${summary.textContent ?? ""}" is cut beside its name`);
    }
    return out;
  });
  return found.map((line) => `${at} ${screen}: ${line}`);
}


/**
 * Each group header's name on one line, a folded summary on its name's
 * line and cut only at its 4em floor or wider, since words fewer than the
 * floor show whole in less, and, where `actionInline`, every header's
 * action on its name's line (docs/design/design-v1-icons-2.md 3.3 and 5,
 * docs/design/design-v1-design-pass.md 4.1): lines naming each header that breaks
 * a rule.
 */
async function groupHeaderLines(panel: Locator, at: string, screen: string, actionInline: boolean): Promise<string[]> {
  const found = await panel.evaluate((root) => {
    type El = {
      id: string;
      textContent: string | null;
      parentElement: El | null;
      nextElementSibling: El | null;
      getAttribute(n: string): string | null;
      querySelector(s: string): El | null;
      querySelectorAll(s: string): ArrayLike<El>;
      getBoundingClientRect(): { top: number; bottom: number; width: number };
      scrollWidth: number;
      clientWidth: number;
    };
    const g = globalThis as unknown as { document: { getElementById(id: string): El | null; createRange(): { selectNodeContents(n: El): void; getClientRects(): ArrayLike<{ top: number }> } }; getComputedStyle(e: El): { fontSize: string } };
    const lines = (el: El) => {
      const range = g.document.createRange();
      range.selectNodeContents(el);
      return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
    };
    const zoom = (el: El) => (el as unknown as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    const out: string[] = [];
    for (const group of Array.from((root as unknown as El).querySelectorAll("[data-panel-group]"))) {
      const fold = group.querySelector("[data-group-fold]");
      const nameId = fold?.getAttribute("aria-labelledby");
      const name = nameId ? g.document.getElementById(nameId) : null;
      if (!name || name.getBoundingClientRect().width === 0) continue;
      const label = name.textContent ?? "";
      if (lines(name) !== 1) out.push(`${label}: its name takes ${lines(name)} lines`);
      const summaryId = fold?.getAttribute("aria-describedby");
      const summary = summaryId ? g.document.getElementById(summaryId) : null;
      // Every group keeps the floor, one without an icon too (D-261028-84). Words fewer than the floor ("Pat") show whole in less, so the floor is what a cut summary keeps.
      if (summary) {
        const floor = 4 * parseFloat(g.getComputedStyle(summary).fontSize) * zoom(summary);
        const width = summary.getBoundingClientRect().width;
        // A line of whole parts (components/WholeParts.tsx) is cut where it hides some, with nothing left over its edge.
        const cut = summary.scrollWidth > summary.clientWidth || summary.getAttribute("data-summary-cut") !== null;
        if (cut && width < floor - 0.5) out.push(`${label}: its summary is cut at ${width.toFixed(1)} px, under its ${floor.toFixed(1)} px floor`);
      }
      // A summary wraps under its name only where the name and its floor cannot share the row (docs/design/design-v1-design-pass.md 4.1): never a token panel's.
      if (summary && summary.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 0.5) out.push(`${label}: its summary wrapped under its name`);
      const heading = fold?.parentElement;
      const action = heading?.nextElementSibling ?? null;
      if (action && heading) {
        const nameBox = name.getBoundingClientRect();
        const actionBox = action.getBoundingClientRect();
        const inline = actionBox.top < nameBox.bottom && actionBox.bottom > nameBox.top;
        out.push(`${inline ? "inline" : "wrapped"}:${label}`);
      }
    }
    return out;
  });
  const lines: string[] = [];
  for (const f of found) {
    if (f.startsWith("inline:")) continue;
    if (f.startsWith("wrapped:")) {
      if (actionInline) lines.push(`${at} ${screen}: ${f.slice("wrapped:".length)}'s action wrapped under its name`);
      continue;
    }
    lines.push(`${at} ${screen}: ${f}`);
  }
  return lines;
}

/**
 * Measures a part drawn with and without its lead, the icon before its
 * words: its height and its words' lines must match, so the icon grew
 * nothing (docs/design/design-v1-icons-2.md 15). The lead goes and comes back in
 * one task, so the page never paints without it.
 */
async function sameWithoutLead(part: Locator, lead: string, words: string): Promise<{ with: { h: number; lines: number }; without: { h: number; lines: number } } | null> {
  return part.evaluate(
    (el, sel) => {
      type El = { remove(): void; getBoundingClientRect(): { height: number }; querySelector(s: string): El | null; parentElement: El | null; nextSibling: El | null; insertBefore(a: El, b: El | null): void };
      const root = el as unknown as El;
      const g = globalThis as unknown as { document: { createRange(): { selectNodeContents(n: El): void; getClientRects(): ArrayLike<{ top: number }> } } };
      const read = () => {
        const text = root.querySelector(sel.words);
        const range = g.document.createRange();
        if (text) range.selectNodeContents(text);
        return { h: Math.round(root.getBoundingClientRect().height * 10) / 10, lines: text ? new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size : 0 };
      };
      const icon = root.querySelector(sel.lead);
      if (!icon || !icon.parentElement) return null;
      const before = read();
      const parent = icon.parentElement;
      const next = icon.nextSibling;
      icon.remove();
      const after = read();
      parent.insertBefore(icon, next);
      return { with: before, without: after };
    },
    { lead, words },
  );
}

/** The sizes a chip's box keeps (docs/design/design-v1-icons-2.md 4): 20 x 18 at 100%, at most as wide where it holds letters. */
async function chipLines(chips: Locator, at: string, screen: string): Promise<string[]> {
  const boxes = await chips.evaluateAll((els) =>
    els.map((el) => {
      const e = el as unknown as { textContent: string | null; getBoundingClientRect(): { width: number; height: number }; currentCSSZoom?: number };
      const z = e.currentCSSZoom ?? 1;
      const r = e.getBoundingClientRect();
      return { words: (e.textContent ?? "").trim(), w: r.width / z, h: r.height / z };
    }),
  );
  const out: string[] = [];
  for (const b of boxes) {
    if (Math.abs(b.h - 18) > 0.5) out.push(`${at} ${screen}: the chip "${b.words || "art"}" is ${b.h.toFixed(1)} px tall, not 18`);
    // Art, and exhaustion's letters, keep the 20 px box. A counted effect's letters and number are as wide as they were.
    if (!/\d$/.test(b.words) || /^E\d$/.test(b.words)) {
      if (Math.abs(b.w - 20) > 0.5) out.push(`${at} ${screen}: the chip "${b.words || "art"}" is ${b.w.toFixed(1)} px wide, not 20`);
    }
  }
  return out;
}

/** The side panel's tab row at a computer's size: one line, each tab 44 px, no name cut (docs/design/design-v1-icons-2.md 15). */
async function tabRowLines(page: Page, at: string): Promise<string[]> {
  const row = await page.getByRole("tablist", { name: "Panels" }).evaluate((list) => {
    type El = { scrollWidth: number; clientWidth: number; getAttribute(n: string): string | null; querySelectorAll(s: string): ArrayLike<El>; getBoundingClientRect(): { top: number; height: number }; textContent: string | null; currentCSSZoom?: number };
    const tabs = Array.from((list as unknown as El).querySelectorAll('[role="tab"]'));
    const z = tabs[0]?.currentCSSZoom ?? 1;
    const cut = Array.from((list as unknown as El).querySelectorAll('[role="tab"] span')).filter((s) => s.getAttribute("aria-hidden") !== "true" && s.scrollWidth > s.clientWidth + 0.5 && s.clientWidth > 1);
    return {
      tops: new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top))).size,
      heights: tabs.map((t) => Math.round((t.getBoundingClientRect().height / z) * 10) / 10),
      icons: tabs.filter((t) => t.getAttribute("aria-haspopup") === null).length,
      cut: cut.map((s) => s.textContent ?? ""),
    };
  });
  const out: string[] = [];
  if (row.tops !== 1) out.push(`${at} tabs: the row takes ${row.tops} lines`);
  for (const h of row.heights) if (Math.abs(h - 44) > 0.5) out.push(`${at} tabs: a tab is ${h} px tall, not 44`);
  if (row.icons < 4) out.push(`${at} tabs: the row holds ${row.icons} tabs, not 4`);
  for (const words of row.cut) out.push(`${at} tabs: "${words}" is cut`);
  return out;
}

/** The pass's screens at one size, the DM's (docs/design/design-v1-icons-2.md 15). */
async function ic2Screens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  const wide = size.width / scale >= 900;
  const at = sweep.at;
  if (wide) {
    await openSideTab(page, "Initiative");
    await sweep.add(page, "ic2-tabs", await tabRowLines(page, at));
    await sweep.measure(page, "ic2-tabs", page.getByRole("tablist", { name: "Panels" }));
  } else {
    await closeSheets(page);
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    const list = page.getByRole("region", { name: "Panels" }).getByRole("list", { name: "Panels" });
    await list.waitFor();
    // Each row of places, its icon leading (3.1), apart from the list's own labels.
    await sweep.measure(page, "ic2-panel-list", list.locator("li:has(button)"));
    // The Run the table label (panel-groups design 3) must be there. The whole list is not measured for alignment: a label after the first keeps space above it by the label rule (fu41-c), which the sweep reads as a line out of line.
    await list.getByText("Run the table", { exact: true }).waitFor();
    // Its spacing is: each label stands its gap over its first row (DPGROUPS-ASTRA-03), and all three are measured.
    const spacing = await measureSpacing(list);
    const labels = spacing.filter((f) => f.rule === "section-label").length;
    await sweep.add(page, "ic2-panel-labels", [...spacingLines(spacing, `${at} ic2-panel-labels`), ...(labels < 3 ? [`${at} ic2-panel-labels: ${labels} labels measured, a DM's list has three`] : [])]);
    await escapeAll(page);
    await closeSheets(page);
  }

  // Thorn's and Wren's panels with every group folded: one line a name, a summary cut only at its floor or wider, and on a computer the Stat block's action on its name's line.
  for (const [name, cell] of [
    ["Thorn", { x: 5, y: 5 }],
    ["Wren", WREN_AT],
  ] as const) {
    const panel = await ic2TokenPanel(page, name, name, cell);
    if (!panel) {
      await sweep.missing(page, `ic2-groups-${name}`, `a tap on ${name} opened no window`);
      continue;
    }
    await foldGroups(panel);
    await sweep.add(page, `ic2-groups-${name}`, await groupHeaderLines(panel, at, `ic2-groups-${name}`, !size.touch));
    await sweep.add(page, `ic2-groups-${name}`, (await groupOverflowLines(panel, at, `ic2-groups-${name}`)).lines);
    await sweep.add(page, `ic2-groups-${name}`, await groupNameEdges(panel, at, `ic2-groups-${name}`));
    await sweep.measure(page, `ic2-groups-${name}`, panel.locator("[data-panel-group] > div:first-child"));
    await closeSheets(page);
    await escapeAll(page);
  }

  // The goblin's header: Hidden and Locked with their icons, "Name hidden" in words, each tag whole.
  const goblin = await ic2TokenPanel(page, "Goblin", "Goblin", { x: 9, y: 3 });
  if (goblin) {
    // The tags' row stands under the kind line (features/tokens/CreatureHeader.tsx).
    const tags = goblin.locator("[data-kind-line] + div").first();
    for (const words of ["Hidden from players", "Locked", "Name hidden"]) {
      const tag = tags.getByText(words, { exact: true }).first();
      if (!(await visible(tag))) await sweep.missing(page, "ic2-goblin-tags", `no "${words}" tag`);
      else if (await tag.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth > (el as unknown as { clientWidth: number }).clientWidth + 0.5)) sweep.lines.push(`${at} ic2-goblin-tags: "${words}" is cut`);
    }
    await sweep.measure(page, "ic2-goblin-tags", tags);
    await closeSheets(page);
    await escapeAll(page);
  } else await sweep.missing(page, "ic2-goblin-tags", "a tap on the goblin opened no window");

  // The groups that draw no icon, folded as they start: the trap editor's and the Dice panel's (review IC2BUILD-ASTRA-01).
  await ic2PlainGroups(sweep, page);

  // The tracker: the round header's clock with its timer as tall as without, and the chips' boxes.
  // The header's own box stands its padding unevenly on purpose, its fill meeting the pane's top as it sticks, so its row and the clock are measured inside it.
  const tracker = await openTracker(page);
  const header = page.locator(TURN_BOX).first();
  const clock = header.getByRole("timer");
  if (await visible(clock)) {
    const both = await sameWithoutLead(header, '[role="timer"] svg', '[role="timer"]');
    // Beside Previous and Next a 390 px phone at 115% has room for the round and a clock without its timer alone. The clock then stands whole under the round, at its start.
    const [round, under] = [await header.getByText(/^Round \d+$/).first().boundingBox(), await clock.boundingBox()];
    const underRound = round && under ? under.y >= round.y + round.height - LIMIT_PX && Math.abs(under.x - round.x) <= LIMIT_PX : false;
    if (!both) sweep.lines.push(`${at} ic2-round: the clock has no timer`);
    else if (Math.abs(both.with.h - both.without.h) > 0.5 && !underRound) sweep.lines.push(`${at} ic2-round: the round header is ${both.with.h} px with the timer, ${both.without.h} without`);
    await sweep.measure(page, "ic2-round", header.locator(":scope > div").first());
    await sweep.measure(page, "ic2-clock", clock);
  } else await sweep.missing(page, "ic2-round", "the round header shows no clock");
  const rows = tracker.locator("li[data-entry-row]");
  await rows.first().waitFor();
  // The chips, not the row's AC shield or health bar.
  const chips = rows.locator('span[role="img"][title]:not([title="Armor Class"])');
  await sweep.add(page, "ic2-tracker-chips", await chipLines(chips.filter({ visible: true }), at, "ic2-tracker-chips"));
  // Each row's chips, which the pass changed, in the box that holds them.
  for (const who of ["Thorn", "Wren"]) await sweep.measure(page, `ic2-chips-${who}`, rows.filter({ has: page.getByRole("button", { name: `${who} options` }) }).locator('span[role="img"][title]:not([title="Armor Class"])').first().locator(".."));
  await closeSheets(page);
  // The party bar, where it docks atop the side panel: Wren's E2 in the 20 px box.
  if (wide) {
    const party = page.getByRole("region", { name: "Party" }).or(page.locator('section[aria-label="Party"]')).first();
    if (await visible(party)) {
      await sweep.add(page, "ic2-party-chips", await chipLines(party.locator("span[title][aria-hidden]"), at, "ic2-party-chips"));
      await sweep.measure(page, "ic2-party", party);
    } else await sweep.missing(page, "ic2-party", "no party bar");
  }
  // Rows for two of Pat's characters off this scene, which draw as off: Ash's initials and Bryn's faded portrait, dead (LOOK1-OPUS-08). The bar on a computer, the Party panel on a phone.
  const off = { ash: uuidv7(), bryn: uuidv7() };
  await ops.send({ t: "character.create", character: { id: off.ash, name: "Ash", size: "medium", ownerIds: [run.patId], actor: actor({ hp: { cur: 12, max: 20, temp: 0 } }) } });
  await ops.send({ t: "character.create", character: { id: off.bryn, name: "Bryn", size: "medium", ownerIds: [run.patId], actor: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dead" }) } });
  try {
    const party = wide ? page.getByRole("region", { name: "Party" }).or(page.locator('section[aria-label="Party"]')).first() : await openPanel(page, "Party");
    await party.getByRole("button", { name: /^Bryn: .*not on this scene$/ }).waitFor();
    const from = sweep.lines.length;
    await sweep.measure(page, "lk-party-off", party);
    // Bryn's row says Dead in words where Ash's has a 4 px health bar, so it is the taller one by design. The words sit in the row's off button, which the same-kind rule measures as one box, so it compares the two rows. That height alone is left out, up to what the words' line needs over the bar.
    const most = 10 * scale + LIMIT_PX;
    const found = sweep.lines.splice(from);
    const deadIsTaller = (line: string) => {
      const heights = /: kind-height [\d.]+ px, ul "[^"]*": li "As Ash [^"]*" ([\d.]+) px \| li "Br Bryn [^"]*" ([\d.]+) px$/.exec(line);
      const taller = heights === null ? 0 : Number(heights[2]) - Number(heights[1]);
      return taller > 0 && taller <= most;
    };
    sweep.lines.push(...found.filter((line) => !deadIsTaller(line)));
    if (!found.some(deadIsTaller)) sweep.lines.push(`${at} lk-party-off: no finding has the dead character's row up to ${most} px taller, so nothing shows the rule still has a finding to leave out`);
    await shots.take(page, `alignment-${at}-lk-party-off`);
  } finally {
    for (const id of [off.ash, off.bryn]) await ops.send({ t: "character.delete", characterId: id });
    if (!wide) await closeSheets(page);
  }

  // The alert lines' leads: time up on the goblin's turn, and an effect that ended as it did.
  await ops.send({ t: "actor.effect.add", target: { tokenId: run.ids.goblin }, effect: { id: uuidv7(), key: "frightened", duration: { mode: "turnEnd", of: { entryId: run.fight.goblin } } } });
  await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
  await turnTo(run.fight.goblin);
  await page.locator('[data-alert="timeUp"]').first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => {});
  const timeUp = await alertCard(page, "Time is up for Goblin's turn.");
  if (timeUp) await ic2Line(sweep, page, timeUp, "ic2-time-up");
  else await sweep.missing(page, "ic2-time-up", "the goblin's turn ran out and showed no line");
  await escapeAll(page);
  await turnTo(run.fight.wren);
  const ended = await alertCard(page, "Frightened ended on Goblin.");
  if (ended) await ic2Line(sweep, page, ended, "ic2-ended");
  else await sweep.missing(page, "ic2-ended", "Frightened ending showed no line");
  await escapeAll(page);
  await ops.send({ t: "room.update", settings: { turnTimerSec: 300 } });
  await turnTo(run.fight.thorn);
}

/**
 * The panels whose groups draw no icon, every group folded: the trap
 * editor on the pit, and the Dice panel with Thorn selected. Each folded
 * header stays inside its row, as it did before the icon pass gave a
 * summary its floor (review IC2BUILD-ASTRA-01).
 */
async function ic2PlainGroups(sweep: Sweep, page: Page): Promise<void> {
  const at = sweep.at;
  await closeSheets(page);
  await escapeAll(page);
  const pane = page.getByRole("dialog", { name: "Edit trap" });
  // The Trap tool opens a trap's pane from a tap on it.
  await pickTool(page, "Trap");
  const p = await pagePoint(page, BOUNDS, { x: 10.5, y: 6.5 });
  await page.mouse.click(p.x, p.y);
  if (await shows(pane)) {
    await foldGroups(pane);
    const read = await groupOverflowLines(pane, at, "ic2-plain-trap");
    if (read.folded < 5) await sweep.missing(page, "ic2-plain-trap", `read ${read.folded} folded groups, not the pane's own`);
    await sweep.add(page, "ic2-plain-trap", read.lines);
    await pane.getByRole("button", { name: "Done", exact: true }).click();
    await pane.waitFor({ state: "detached" });
  } else await sweep.missing(page, "ic2-plain-trap", "a tap on the pit opened no pane");
  await escapeAll(page);
  await pickTool(page, "Select");
  const bar = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (!bar) {
    await sweep.missing(page, "ic2-plain-dice", "a tap on Thorn opened no window");
    return;
  }
  const dice = await openDice(page);
  await dice.locator("[data-panel-group]").first().waitFor();
  await foldGroups(dice);
  const read = await groupOverflowLines(dice, at, "ic2-plain-dice");
  if (read.folded < 2) await sweep.missing(page, "ic2-plain-dice", `read ${read.folded} folded groups`);
  await sweep.add(page, "ic2-plain-dice", read.lines);
  await closeDiceSheet(page);
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * An alert line, measured, and no taller and on no more lines with its
 * lead and its close than as it was drawn before the pass: no lead, and
 * Dismiss in words, as wide as a small button with those words. The x
 * leaves the words more room than Dismiss did, and the lead takes some of
 * it back (docs/design/design-v1-icons-2.md 4).
 */
async function ic2Line(sweep: Sweep, page: Page, line: Locator, screen: string): Promise<void> {
  const both = await line.evaluate((el) => {
    type El = { remove(): void; getBoundingClientRect(): { height: number }; querySelector(s: string): El | null; parentElement: El | null; nextSibling: El | null; insertBefore(a: El, b: El | null): void; style: Record<string, string> };
    const root = el as unknown as El;
    const g = globalThis as unknown as { document: { createRange(): { selectNodeContents(n: El): void; getClientRects(): ArrayLike<{ top: number }> }; createElement(t: string): { getContext(k: string): { font: string; measureText(t: string): { width: number } } } }; getComputedStyle(e: El): { font: string; paddingLeft: string; borderLeftWidth: string } };
    const read = () => {
      const text = root.querySelector("p");
      const range = g.document.createRange();
      if (text) range.selectNodeContents(text);
      return { h: Math.round(root.getBoundingClientRect().height * 10) / 10, lines: text ? new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size : 0 };
    };
    const lead = root.querySelector(":scope > span:first-child");
    const close = root.querySelector(":scope > button");
    if (!lead || !close) return null;
    const now = read();
    // Today's Dismiss: its words in the button's own font, with its side padding and border either side, in the chrome's own px as its style is.
    const cs = g.getComputedStyle(close);
    const context = g.document.createElement("canvas").getContext("2d");
    context.font = cs.font;
    const dismiss = context.measureText("Dismiss").width + 2 * (parseFloat(cs.paddingLeft) || 12) + 2 * (parseFloat(cs.borderLeftWidth) || 0);
    const next = lead.nextSibling;
    const was = close.style.width ?? "";
    lead.remove();
    close.style.width = `${dismiss}px`;
    const before = read();
    close.style.width = was;
    root.insertBefore(lead, next);
    return { now, before };
  });
  if (!both) sweep.lines.push(`${sweep.at} ${screen}: the line has no lead or no close`);
  else if (both.now.h > both.before.h + 0.5 || both.now.lines > both.before.lines) {
    sweep.lines.push(`${sweep.at} ${screen}: ${both.now.h} px on ${both.now.lines} lines with its lead and its x, ${both.before.h} px on ${both.before.lines} as before the pass`);
  }
  await sweep.measure(page, screen, line);
}

const CASES = `
<!doctype html>
<style>
  body { margin: 0; font: 14px/1.4 sans-serif; color: #eee; background: #222; }
  * { box-sizing: border-box; }
  [data-case] { width: 330px; margin: 0 0 16px; }
  button { font: inherit; height: 44px; min-width: 44px; padding: 0 12px; border: 1px solid #888; background: #333; color: inherit; border-radius: 10px; }
  input, select { font: inherit; height: 44px; box-sizing: border-box; border: 1px solid #888; background: #111; color: inherit; }
  .chip { border-radius: 999px; }
  /* Fixed widths, so a wider fallback font cannot move a part to another line. */
  .card { background: #333; padding: 8px 10px; margin-bottom: 4px; }
  .nudge { background: #333; height: 44px; padding: 0 10px; display: flex; align-items: center; }
  .fixed { flex: none; width: 60px; overflow: hidden; white-space: nowrap; padding: 0; }
  .box { background: #333; }
  /* A name over smaller words, as client/globals.css [data-lines] sets them. */
  .over { display: flex; flex-direction: column; gap: 2px; font-weight: 600; line-height: 1.2; text-align: start; padding-block: calc((1lh - 1cap) / 2); }
  .over > span { text-box: trim-both cap alphabetic; }
  .over > :first-child { padding-bottom: calc((1lh - 1cap) / 2); }
  .over > :last-child { padding-top: calc((1lh - 1cap) / 2); }
</style>
<!-- First, so the board stays inside the window for the pill cases. -->
<div id="board" style="width: 300px; height: 160px; background: #111"></div>
<div data-case="min-width-wrap" style="display: flex; flex-wrap: wrap; gap: 8px; width: 90px">
  <button style="flex: none; width: 28px; min-width: 0; padding: 0">A</button>
  <button style="flex: none; width: 44px; min-width: 44px; padding: 0">B</button>
  <button style="flex: none; width: 60px; min-width: 60px; padding: 0">C</button>
</div>
<div data-case="kin-tall">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="height: 52px">Three</button></div>
</div>
<div data-case="kin-even">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button></div>
</div>
<div data-case="kin-icon">
  <div style="display: grid; gap: 4px"><button><svg width="16" height="16"></svg> One</button><button><svg width="16" height="16"></svg> Two</button><button style="height: 52px">Three</button></div>
</div>
<div data-case="kin-subgroup">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button><button style="height: 70px">Four<br>more</button><button style="height: 60px">Five<br>more</button></div>
</div>
<div data-case="corner-even">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; bottom: 8px">Look closer</button><button style="position: absolute; right: 8px; bottom: 8px">Reroll</button></div>
</div>
<div data-case="corner-high">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; bottom: 8px">Look closer</button><button style="position: absolute; right: 8px; bottom: 38px">Reroll</button></div>
</div>
<div data-case="corner-side-in">
  <div style="position: relative; height: 120px"><button style="position: absolute; left: 8px; top: 8px">Drawing</button><button style="position: absolute; right: 24px; bottom: 8px">Reroll</button></div>
</div>
<div data-case="kin-lines">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="height: 64px">Three<br>more</button></div>
</div>
<div data-case="kin-held-lines">
  <ul style="list-style: none; margin: 0; padding: 0; display: grid; gap: 4px"><li><button style="display: block; width: 100%; height: auto; padding: 8px 12px">Ash<br>Not on this scene</button></li><li><button style="display: block; width: 100%">Cato</button></li><li><button style="display: block; width: 100%">Wren</button></li></ul>
</div>
<div data-case="kin-held-tall">
  <ul style="list-style: none; margin: 0; padding: 0; display: grid; gap: 4px"><li><button style="display: block; width: 100%">Cato</button></li><li><button style="display: block; width: 100%; height: 64px">Wren</button></li></ul>
</div>
<div data-case="kin-padding">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button style="padding-left: 20px">Three</button></div>
</div>
<div data-case="kin-gap">
  <div style="display: grid; gap: 4px"><button>One</button><button>Two</button><button>Three</button><button style="margin-top: 6px">Four</button></div>
</div>
<div data-case="kin-gap-spacer">
  <div style="display: flex; align-items: center; gap: 4px; width: 400px"><button>One</button><button>Two</button><div style="flex: 1"></div><button>Three</button></div>
</div>
<div data-case="kin-gap-fixed">
  <div style="display: flex; align-items: center; gap: 4px; width: 400px"><button>One</button><button>Two</button><div style="flex: none; width: 40px"></div><button>Three</button></div>
</div>
<div data-case="kin-group-gap">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button data-group-start style="margin-left: 6px">Three</button><button>Four</button><button data-group-start style="margin-left: 6px">Five</button></div>
</div>
<div data-case="kin-group-gap-uneven">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button data-group-start style="margin-left: 6px">Three</button><button>Four</button><button data-group-start style="margin-left: 12px">Five</button></div>
</div>
<div data-case="kin-group-gap-unmarked">
  <div style="display: flex; gap: 2px"><button>One</button><button>Two</button><button style="margin-left: 6px">Three</button><button>Four</button></div>
</div>
<div data-case="pad-uneven">
  <div class="box" style="padding: 8px 10px 3px">Uneven room</div>
</div>
<div data-case="pad-even">
  <div class="box" style="padding: 6px 10px">Even room</div>
</div>
<div data-case="foot-uneven" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 4px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-even" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="kin-gap-lines" style="display: flex; flex-wrap: wrap; gap: 8px 24px; width: 200px"><button style="width: 80px">Party</button><button style="width: 80px">Traps</button><button style="width: 80px">Notes</button><button style="width: 80px">Log</button></div>
<div data-case="kin-gap-lines-uneven" style="display: flex; flex-wrap: wrap; gap: 8px 24px; width: 200px"><button style="width: 80px">Party</button><button style="width: 80px">Traps</button><button style="width: 80px">Notes</button><button style="width: 80px">Log</button><button style="width: 80px; margin-top: 12px">Dice</button><button style="width: 80px; margin-top: 12px">Rules</button></div>
<div data-case="foot-high" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div class="card">Fifth row</div>
    <button>Discard</button>
    <div style="position: sticky; bottom: calc(-1 * var(--pane-pad-bottom)); margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: calc(8px + var(--pane-pad-bottom)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-scrolls-uneven" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <button>First row</button>
    <button>Second row</button>
    <button>Third row</button>
    <button>Fourth row</button>
    <button>Fifth row</button>
    <div style="margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 4px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="foot-scrolls-even" style="height: 220px; overflow-y: auto; padding: 4px 12px 16px; --pane-pad-bottom: 16px">
  <div style="display: grid; gap: 12px">
    <button>First row</button>
    <button>Second row</button>
    <button>Third row</button>
    <button>Fourth row</button>
    <button>Fifth row</button>
    <div style="margin-bottom: calc(-1 * var(--pane-pad-bottom)); padding-top: 8px; padding-bottom: max(8px, calc(var(--pane-pad-bottom) - 4px)); background: #444; display: grid"><button>Apply</button></div>
  </div>
</div>
<div data-case="row-heights">
  <div style="display: flex; align-items: center; gap: 4px"><button>Tall</button><button style="height: 40px">Short</button></div>
</div>
<div data-case="row-button-tall">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button>20</button></div>
</div>
<div data-case="row-button-short">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 40px">Name</button><button>20</button></div>
</div>
<div data-case="row-button-beside">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button>20</button><button style="height: 40px">More</button></div>
</div>
<div data-case="row-button-off">
  <div style="display: flex; align-items: center; gap: 4px"><button data-row-button="" style="height: 72px">Name<br>Elf wizard</button><button style="margin-top: 6px">20</button></div>
</div>
<div data-case="row-over-even">
  <div data-row-build="over" style="position: relative; display: flex"><button data-row-button="" style="flex: 1; height: auto; padding: 4px; display: grid; align-items: center"><span>Name</span><span style="min-height: 44px; display: flex; align-items: center">20/20</span></button><div style="position: absolute; right: 8px; bottom: 5px"><button>20</button></div></div>
</div>
<div data-case="row-over-off">
  <div data-row-build="over" style="position: relative; display: flex"><button data-row-button="" style="flex: 1; height: auto; padding: 4px 4px 14px; display: grid; align-items: center"><span>Name</span><span style="min-height: 44px; display: flex; align-items: center">20/20</span></button><div style="position: absolute; right: 8px; bottom: 15px"><button>20</button></div></div>
</div>
<div data-case="row-even-heights">
  <div style="display: flex; align-items: center; gap: 4px"><button>One</button><button>Two</button></div>
</div>
<div data-case="mixed-start">
  <div style="display: flex; align-items: flex-start; gap: 8px"><span style="width: 90px">Two lines of words</span><div class="box" style="width: 40px; height: 39.2px"></div><span style="align-self: center">Mid</span></div>
</div>
<div data-case="mixed-center">
  <div style="display: flex; align-items: center; gap: 8px"><span style="width: 90px">Two lines of words</span><span>Mid</span><div class="box" style="align-self: flex-start; width: 40px; height: 39.2px"></div></div>
</div>
<div data-case="lone-short" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button style="flex: 1 1 auto">Ask to search</button><button style="flex: 1 1 auto">Ask to disarm</button><button style="width: calc(100% - 2px)">Set it off</button></div>
</div>
<div data-case="squares-25">
  <div style="display: flex; flex-wrap: wrap; gap: 4px; width: 100px"><button style="width: 44px; border-radius: 25%">A</button><button style="width: 44px; border-radius: 25%">B</button><button style="width: 44px; border-radius: 25%">C</button></div>
</div>
<div data-case="circles-50">
  <div style="display: flex; flex-wrap: wrap; gap: 4px; width: 100px"><button style="width: 44px; border-radius: 50%">A</button><button style="width: 44px; border-radius: 50%">B</button><button style="width: 44px; border-radius: 50%">C</button></div>
</div>
<div data-case="edge-far"><div>First row</div><div>Second row</div><div style="padding-left: 25px">Third row</div></div>
<div data-case="edge-near"><div>First row</div><div>Second row</div><div style="padding-left: 4px">Third row</div></div>
<div data-case="edge-apart"><div>First row</div><div style="padding-left: 10px">Second row</div><div style="padding-left: 30px">Third row</div></div>
<section data-case="edge-sheet-notice"><header style="padding-left: 8px">Sound</header><div data-rvtt-modal-notices style="padding-left: 16px"><div>A notice</div></div><div style="padding-left: 16px">The body</div></section>
<section data-case="edge-sheet-header"><header style="padding-left: 8px">Sound</header><div style="padding-left: 16px">A row</div><div style="padding-left: 16px">The body</div></section>
<div data-case="edge-notice"><div>First row</div><div>Second row</div><div class="box" style="padding: 8px 12px">A notice in its own box</div></div>
<div data-case="edge-centered"><div>First row</div><div>Second row</div><div style="text-align: center">Centered words</div><button style="width: 100%">Full width</button><div>Last row</div></div>
<div data-case="edge-grid-centered"><div>First row</div><div>Second row</div><div style="display: grid; justify-items: center"><div class="box" style="width: 80px; height: 80px"></div><span style="text-align: center">Words under it</span></div><div>Last row</div></div>
<div data-case="edge-grid-own-start"><div>First row</div><div>Second row</div><div style="display: grid; justify-items: center"><span style="justify-self: start; margin-left: 6px">Words of its own</span></div><div>Last row</div></div>
<div data-case="edge-grid-slot"><div>First row</div><div>Second row</div><div style="padding-left: 6px"><span style="display: grid; justify-items: center; width: 40px"><span class="box" style="width: 40px; height: 40px"></span></span></div><div>Last row</div></div>
<div data-case="edge-centered-drift"><div>First row</div><div>Second row</div><button style="width: 100%">Full width</button><div style="padding-left: 2px">Last row</div></div>
<div data-case="edge-end"><div>First row</div><div>Second row</div><div style="display: flex; justify-content: flex-end"><input style="width: 96px"></div><div>Last row</div></div>
<div data-case="edge-group"><div>First row</div><div>Second row</div><ul style="margin: 0; padding-left: 24px"><li>A nested item</li></ul><div>Last row</div></div>
<div data-case="edge-indent"><div>First row</div><div>Second row</div><div style="padding-left: 24px">An indented row</div><div>Last row</div></div>
<div data-case="labels-inner"><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0">One</label><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0">Two</label><label style="display: flex; gap: 8px"><input type="checkbox" style="margin: 0 0 0 6px">Three</label></div>
<div data-case="li-inner"><ul style="list-style: none; padding: 0; margin: 0"><li><span>One</span></li><li><span>Two</span></li><li><span style="margin-left: 6px">Three</span></li></ul></div>
<div data-case="mixed-rows"><div>Plain one</div><label style="display: flex"><span style="margin-left: 6px">Label two</span></label><div>Plain three</div></div>
<div data-case="chosen-frame" style="display: grid; gap: 12px"><div role="radiogroup" aria-label="Add from" data-kind-frame="" style="display: flex; border: 1px solid #889; border-radius: 10px; background: #334"><label style="flex: 1; text-align: center"><input type="radio" name="chosen-frame" style="position: absolute; opacity: 0">From a class</label><label style="flex: 1; text-align: center; background: #445"><input type="radio" name="chosen-frame" checked style="position: absolute; opacity: 0">Your own</label></div><div>Name</div><div>Spend an amount</div><div>Count</div></div>
<div data-case="chosen-frame-drift" style="display: grid; gap: 12px"><div role="radiogroup" aria-label="Add from" data-kind-frame="" style="display: flex; border: 1px solid #889; border-radius: 10px; background: #334; margin-left: 3px"><label style="flex: 1; text-align: center"><input type="radio" name="chosen-frame-drift" style="position: absolute; opacity: 0">From a class</label><label style="flex: 1; text-align: center; background: #445"><input type="radio" name="chosen-frame-drift" checked style="position: absolute; opacity: 0">Your own</label></div><div>Name</div><div>Spend an amount</div><div>Count</div></div>
<div data-case="chosen-option" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-option-drift" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 3px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-in-12" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 12px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-in-13" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="padding: 0 12px">The creature that set it off</label><label style="padding: 0 12px; margin-left: 13px; background: #445">Everyone in an area</label><label style="padding: 0 12px">No one</label></div>
<div data-case="chosen-checked" role="radiogroup" aria-label="Targets" style="display: grid; gap: 2px"><label style="position: relative; padding: 0 12px"><input type="radio" name="hits-c" style="position: absolute; inset: 0; opacity: 0; margin: 0">The creature that set it off</label><label style="position: relative; padding: 0 12px; background: #445"><input type="radio" name="hits-c" checked style="position: absolute; inset: 0; opacity: 0; margin: 0">Everyone in an area</label><label style="position: relative; padding: 0 12px"><input type="radio" name="hits-c" style="position: absolute; inset: 0; opacity: 0; margin: 0">No one</label></div>
<div data-case="chosen-current"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Hall</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><button aria-current="true" style="display: block; width: 100%; text-align: left; border: none; background: none">Open cave</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Crypt</button></div></li></ul></div>
<div data-case="chosen-current-drift"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Hall</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><button aria-current="true" style="display: block; width: calc(100% - 3px); margin-left: 3px; text-align: left; border: none; background: none">Open cave</button></div></li><li style="padding: 4px 0"><div style="padding: 4px; border-radius: 10px; border: 1px solid transparent"><button style="display: block; width: 100%; text-align: left; border: none; background: none">Crypt</button></div></li></ul></div>
<div data-case="chosen-current-controls"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid transparent"><div style="display: flex; gap: 4px"><button style="flex: 1; text-align: left; border: none; background: none">Hall</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid #8ab; background: #345"><div style="display: flex; gap: 4px"><button aria-current="true" style="flex: 1; text-align: left; border: none; background: none">Open cave</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li><li style="padding: 4px 0"><div style="display: grid; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid transparent"><div style="display: flex; gap: 4px"><button style="flex: 1; text-align: left; border: none; background: none">Crypt</button><button>More</button></div><div style="display: flex; padding-left: 12px"><button>Move players</button></div></div></li></ul></div>
<div data-case="chosen-bar-drift" style="padding-left: 8px"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0"><button>Hall</button><button>More</button></div></li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0 4px 3px; margin-left: -3px"><button aria-pressed="true">Open cave</button><button>More</button></div></li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0"><button>Crypt</button><button>More</button></div></li></ul></div>
<div data-case="chosen-bar-alone" style="padding-left: 8px"><ul style="list-style: none; margin: 0; padding: 0"><li style="padding: 4px 0">Hall</li><li style="padding: 4px 0"><div class="box" style="display: flex; gap: 4px; padding: 4px 0 4px 3px; margin-left: -3px"><button aria-pressed="true">Open cave</button><button>More</button></div></li><li style="padding: 4px 0">Crypt</li></ul></div>
<div data-case="chosen-mark"><div>Pin label</div><div>Linked page</div><div role="radiogroup" aria-label="Pin color" style="display: flex; gap: 4px; margin-left: -8px"><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-e5484d" checked style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid #eee; background: #222"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #e5484d"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-30a46c" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #30a46c"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-3e63dd" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #3e63dd"></span></span></label></div></div>
<div data-case="chosen-mark-drift"><div>Pin label</div><div>Linked page</div><div role="radiogroup" aria-label="Pin color" style="display: flex; gap: 4px; margin-left: -5px"><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-e5484d" checked style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid #eee; background: #222"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #e5484d"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-30a46c" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #30a46c"></span></span></label><label style="position: relative; display: grid; place-items: center; width: 44px; height: 44px"><input type="radio" name="chosen-mark-drift-3e63dd" style="position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0"><span aria-hidden="true" style="display: block; padding: 2px; border-radius: 50%; border: 2px solid transparent"><span style="display: block; width: 28px; height: 28px; border-radius: 50%; background: #3e63dd"></span></span></label></div></div>
<div data-case="foot-pinned" style="height: 220px; overflow-y: auto; padding: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div style="position: sticky; bottom: 0; z-index: 1; background: #444; display: flex; align-items: center; gap: 12px; min-height: 72px; padding-top: 8px; margin-top: -8px; padding-bottom: 16px; margin-bottom: -16px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div>
  </div>
</div>
<div data-case="foot-pinned-uneven" style="height: 220px; overflow-y: auto; padding: 16px">
  <div style="display: grid; gap: 12px">
    <div class="card">First row</div>
    <div class="card">Second row</div>
    <div class="card">Third row</div>
    <div class="card">Fourth row</div>
    <div style="position: sticky; bottom: 0; z-index: 1; background: #444; display: flex; align-items: center; gap: 12px; min-height: 72px; padding-top: 12px; margin-top: -8px; padding-bottom: 16px; margin-bottom: -16px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div>
  </div>
</div>
<div data-case="picture-drawn-row"><div style="display: flex; align-items: center; gap: 12px"><span aria-hidden="true" style="flex: none; width: 72px; height: 72px; border-radius: 50%; border: 2px dashed #888; box-sizing: border-box"></span><span style="flex: 1">Pick an icon</span><button>Use</button></div></div>
<div data-case="box-beside-button"><div style="display: flex; align-items: center; gap: 12px"><span style="flex: none; display: grid; place-items: center; width: 72px; height: 72px; border-radius: 10px; background: #444">AB</span><span style="flex: 1">Pick an icon</span><button>Use</button></div></div>
<div data-case="menu-check-note" role="menu" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div role="group" aria-label="Handouts" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">HANDOUTS</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Show a handout</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Hide Map</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">showing</span></div></div><div role="group" aria-label="Players' screens" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">PLAYERS' SCREENS</div><div role="menuitemcheckbox" aria-checked="false" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Black out players' screens</span></div><div role="menuitemcheckbox" aria-checked="true" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Follow me</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">only on Citadel gate</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Move players here</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">on Crypt</span></div></div><div role="group" aria-label="Time" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">TIME</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Start the clock</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Calendar</span></div></div></div>
<div data-case="menu-check-note-drift" role="menu" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div role="group" aria-label="Handouts" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">HANDOUTS</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Show a handout</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Hide Map</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">showing</span></div></div><div role="group" aria-label="Players' screens" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">PLAYERS' SCREENS</div><div role="menuitemcheckbox" aria-checked="false" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Black out players' screens</span></div><div role="menuitemcheckbox" aria-checked="true" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px 0 15px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Follow me</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">only on Citadel gate</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Move players here</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #aaa">on Crypt</span></div></div><div role="group" aria-label="Time" style="display: grid; grid-template-columns: minmax(0, 1fr)"><div aria-hidden="true" style="padding: 8px 12px 4px; font-size: 12px">TIME</div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Start the clock</span></div><div role="menuitem" style="display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px; white-space: nowrap; font-weight: 600"><span style="flex: 1 1 auto; min-width: 0; white-space: normal">Calendar</span></div></div></div>
<div data-case="cards-even"><div class="card">Card one</div><div class="card">Card two</div><div class="card">Card three</div></div>
<div data-case="cards-words-drift"><div class="card">Card one</div><div class="card">Card two</div><div class="card" style="padding: 8px 13px">Card three</div></div>
<div data-case="cards-box-drift"><div class="card">Card one</div><div class="card">Card two</div><div class="card" style="padding: 8px 7px; margin-left: 3px">Card three</div></div>
<div data-case="notice-lone"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px">A notice set in</div><div>Plain four</div></div>
<div data-case="notice-lone-drift"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px; margin-left: 3px">A notice set in</div><div>Plain four</div></div>
<div data-case="notice-inner-6"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 12px"><span style="margin-left: 6px">A notice set in</span></div><div>Plain four</div></div>
<div data-case="notice-pad-18"><div>Plain one</div><div>Plain two</div><div role="status" style="background: #333; padding: 4px 18px">A notice set in</div><div>Plain four</div></div>
<div data-case="ul-pad"><div style="padding-left: 12px">Row one</div><div style="padding-left: 12px">Row two</div><ul style="padding-left: 14px; margin: 0; list-style: none"><li>Item</li></ul></div>
<div data-case="group-pad"><div style="padding-left: 12px">Row one</div><div style="padding-left: 12px">Row two</div><div role="group" aria-label="Grouped" style="padding-left: 16px"><span>Grouped</span></div></div>
<div data-case="group-step"><div>Row one</div><div>Row two</div><div role="group" aria-label="Grouped" style="padding-left: 12px"><span>Grouped</span></div><div>Row four</div></div>
<div data-case="edge-disclosure"><div>First row</div><div>Second row</div><div><button aria-expanded="true" style="border: none; background: none; padding: 0 0 0 20px">Folded group</button></div><div>Last row</div></div>
<div data-case="edge-separator" role="menu" style="display: grid"><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">First item</div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Second item</div><div role="separator" style="height: 2px; margin: 4px 0; background: #888"></div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Third item</div></div>
<div data-case="edge-separator-bar" role="menu" style="display: grid"><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">First item</div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Second item</div><div style="height: 2px; margin: 4px 0; background: #888"></div><div role="menuitem" style="display: flex; align-items: center; min-height: 44px; padding: 0 12px">Third item</div></div>
<div data-case="shift-outer">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><span style="position: relative; top: 3px"><span>Shifted words</span></span></div>
</div>
<div data-case="shift-two">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><span style="position: relative; top: 2px"><b>Shifted two</b></span></div>
</div>
<div data-case="shift-valign">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px">Plain words <span style="vertical-align: 4px">raised</span></div>
</div>
<div data-case="nudge-none"><div class="nudge"><div style="flex: 1"><span>Nudged words</span></div></div></div>
<div data-case="nudge-down"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: 1.5px">Nudged words</span></div></div></div>
<div data-case="nudge-up"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: -1.5px">Nudged words</span></div></div></div>
<div data-case="nudge-1-4"><div class="nudge"><div style="flex: 1"><span style="position: relative; top: 1.4px">Nudged words</span></div></div></div>
<div data-case="nudge-transform"><div class="nudge"><div style="flex: 1"><span style="transform: translateY(3px)">Nudged words</span></div></div></div>
<div data-case="valign-down-3"><div class="nudge"><div style="flex: 1"><span style="vertical-align: -3px">Nudged words</span></div></div></div>
<div data-case="valign-up-1-4"><div class="nudge"><div style="flex: 1"><span style="vertical-align: 1.4px">Nudged words</span></div></div></div>
<div data-case="font-rounding">
  <div class="box" style="height: 54.96px; padding: 15px 10px; font-size: 20.8px; line-height: 24.96px"><span><span>A zoomed title</span></span></div>
</div>
<div data-case="placed-sole">
  <button style="position: relative; width: 120px"><span style="position: absolute; left: 10px; top: 2px; height: 20px">Placed</span></button>
</div>
<div data-case="placed-badge">
  <button style="position: relative; width: 120px">Words<span style="position: absolute; right: 0; top: 0; width: 10px; height: 10px; background: red"></span></button>
</div>
<div data-case="baseline-row">
  <div style="display: flex; align-items: baseline; gap: 8px"><span style="font-size: 24px">30</span><span>of 38 HP</span></div>
</div>
<div data-case="picture">
  <button style="display: flex; align-items: center; justify-content: center"><span role="img" aria-label="Armor Class 12" style="display: block; height: 30px; padding-top: 2px; line-height: 12px">12</span></button>
</div>
<div data-case="open-disclosure">
  <ul style="margin: 0; padding: 0; list-style: none"><li class="box" style="padding: 4px 8px 20px"><button aria-expanded="true" style="border: none">Ability scores</button><p style="margin: 0">Wisdom 18</p></li></ul>
</div>
<div data-case="own-line" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; gap: 8px"><input style="width: 100px"><input style="width: 100px"><div style="flex-basis: 100%">A hint under the row</div></div>
</div>
<div data-case="radio-wrap" style="width: 200px">
  <div role="radiogroup" aria-label="Zone" style="display: flex; flex-wrap: wrap; gap: 4px"><label class="box" style="padding: 12px">Squares</label><label class="box" style="padding: 12px">Trip wire</label><label class="box" style="padding: 12px">Door</label></div>
</div>
<div data-case="heading-above" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px"><h3 style="flex: 1 1 auto; margin: 0; font-size: 13px">DIFFERENT FROM D&amp;D BEYOND (1)</h3><button>Overwrite all</button></div>
</div>
<div data-case="sentence-above" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px"><p style="margin: 0">D&amp;D Beyond says 16.</p><button>Overwrite with Wisdom 16</button></div>
</div>
<div data-case="scrolled-hidden">
  <div class="box" style="height: 44px; padding: 12px 10px; line-height: 20px"><div style="height: 20px; overflow: hidden">The first line shows<br>a second line is cut<br>and a third</div></div>
</div>
<div data-case="tick-dropped">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <input type="checkbox" style="width: 22px; height: 22px; margin: 2px 0 0; flex: none">
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4">AC 12, now 15</span><span style="font-size: 13px; line-height: 1.4">Worked out from the armor. Check it against the sheet before you apply it.</span></span>
  </label>
</div>
<div data-case="tick-on-first-line">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">AC 12, now 15</span><span style="font-size: 13px; line-height: 1.4">Worked out from the armor. Check it against the sheet before you apply it.</span></span>
  </label>
</div>
<div data-case="tick-zoomed" style="zoom: 1.3; width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">A creature steps onto it</span><span style="font-size: 13px; line-height: 1.4">A trap on squares goes off at least one way.</span></span>
  </label>
</div>
<div data-case="tick-wrapped" style="width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 1lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4; padding-top: calc((max(22px, 1lh) - 1lh) / 2)">A Dexterity save at the end of each of its turns ends it</span><span style="font-size: 13px; line-height: 1.4">Rolled for each creature it holds.</span></span>
  </label>
</div>
<div data-case="choices-first-row" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 44px">Skill</span>
  <div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div>
</div>
<div data-case="choices-first-row-off" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 20px">Skill</span>
  <div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div>
</div>
<div data-case="choices-in-block" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 44px">Skill</span>
  <div style="container-type: inline-size; width: 184px"><div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div></div>
</div>
<div data-case="choices-in-block-off" style="display: flex; align-items: flex-start; gap: 8px">
  <span style="line-height: 20px">Skill</span>
  <div style="container-type: inline-size; width: 184px"><div role="radiogroup" aria-label="Skill" class="box" style="display: grid; grid-template-columns: 90px 90px; grid-auto-rows: 44px"><label style="display: flex; align-items: center; justify-content: center">Arcana</label><label style="display: flex; align-items: center; justify-content: center">Insight</label><label style="display: flex; align-items: center; justify-content: center">Stealth</label><label style="display: flex; align-items: center; justify-content: center">Survival</label></div></div>
</div>
<div data-case="tick-wrapped-middle" style="width: 250px">
  <label style="display: flex; align-items: flex-start; gap: 12px; padding: 4px 0">
    <span style="display: flex; align-items: center; height: max(22px, 2lh); font-size: 14px; line-height: 1.4; flex: none"><input type="checkbox" style="width: 22px; height: 22px; margin: 0"></span>
    <span style="display: grid; gap: 2px"><span style="line-height: 1.4">A Dexterity save at the end of each of its turns ends it</span><span style="font-size: 13px; line-height: 1.4">Rolled for each creature it holds.</span></span>
  </label>
</div>
<div data-case="name-control-wrapped" style="width: 220px">
  <div style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; column-gap: 12px">
    <svg width="48" height="48" style="display: block; margin-top: 0px"></svg>
    <div style="display: grid; gap: 4px; padding-top: 10.5px"><h3 style="margin: 0; font-size: 22px; line-height: 27px"><button style="display: inline; height: auto; margin: -8px 0; padding: 8px 22px 8px 0; border-radius: 0; background: transparent; border: none; font: inherit; text-align: left">Adult White Dragon</button></h3><span style="font-size: 13px; line-height: 20px">Monster, CR 13</span></div>
  </div>
</div>
<div data-case="name-control-middle" style="width: 220px">
  <div style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; column-gap: 12px">
    <svg width="48" height="48" style="display: block; margin-top: 3px"></svg>
    <div style="display: grid; gap: 4px; padding-top: 0px"><h3 style="margin: 0; font-size: 22px; line-height: 27px"><button style="display: inline; height: auto; margin: -8px 0; padding: 8px 22px 8px 0; border-radius: 0; background: transparent; border: none; font: inherit; text-align: left">Adult White Dragon</button></h3><span style="font-size: 13px; line-height: 20px">Monster, CR 13</span></div>
  </div>
</div>
<div data-case="zoom-narrow" style="zoom: 1.3"><div role="button" style="display: flex; align-items: center; justify-content: center; width: 10.5px; height: 60px; border-top: 40px solid #888"><span style="width: 4px; height: 6px; background: #eee"></span></div></div>
<div data-case="zoom-narrow-off" style="zoom: 1.3"><div role="button" style="display: flex; align-items: flex-start; justify-content: center; width: 10.5px; height: 60px; border-top: 40px solid #888"><span style="width: 4px; height: 6px; margin-top: 5px; background: #eee"></span></div></div>
<div data-case="name-over-line"><button style="display: flex; align-items: center; height: auto; min-height: 44px; padding-top: 6px; padding-bottom: 6px"><span class="over" data-lines=""><span>Restrained</span><span style="font-size: 13px; font-weight: 400; line-height: 1.4">Until the end of the turn</span></span></button></div>
<div data-case="name-over-line-low"><button style="display: flex; align-items: center; height: auto; min-height: 44px; padding-top: 9px; padding-bottom: 6px"><span class="over" data-lines=""><span>Restrained</span><span style="font-size: 13px; font-weight: 400; line-height: 1.4">Until the end of the turn</span></span></button></div>
<div data-case="hidden-row"><div data-bar-row="play" style="display: none"><button>Attach</button></div></div>
<div data-case="label-alone" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 0">DC</label>
    <div style="flex: 1 1 160px; min-width: 0; display: flex; justify-content: flex-end"><input style="width: 96px"></div>
  </div>
</div>
<div data-case="label-beside" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 0">DC</label>
    <div style="flex: 1 1 auto; min-width: 0; display: flex; justify-content: flex-end"><input style="width: 96px"></div>
  </div>
</div>
<div data-case="sentence-stacked" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px">
    <div style="flex: 1 1 180px; min-width: 0"><p style="margin: 0">Nothing left.</p></div>
    <button>Undo setup</button>
  </div>
</div>
<div data-case="label-stacked" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 min(110px, 40%); min-width: 0">It lasts</label>
    <div style="flex: 1 1 160px; min-width: 0; display: flex; justify-content: flex-end"><div style="min-width: 100%; max-width: 160px; display: flex; gap: 8px; align-items: center; justify-content: flex-end"><select style="flex: 1; min-width: 0; width: 100%"><option>Until the start of the next turn</option></select></div></div>
  </div>
</div>
<div data-case="label-room" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 120px; min-width: 0">Rounds</label>
    <input style="flex: none; width: 140px">
  </div>
</div>
<div data-case="label-held" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 60px; min-width: 60px">Thorn</label>
    <span style="min-width: 50px"></span>
    <input style="flex: none; width: 160px">
  </div>
</div>
<div data-case="label-not-held" style="width: 250px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 44px">
    <label style="flex: 1 1 110px; min-width: 60px">Thorn</label>
    <span></span>
    <input style="flex: none; width: 160px">
  </div>
</div>
<div data-case="remove-alone" style="width: 300px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <input style="width: 120px" value="2d10"><select style="width: 150px"><option>Poison</option></select><button aria-label="Remove this damage">x</button>
  </div>
</div>
<div data-case="remove-held" style="width: 300px">
  <div style="display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px">
    <div style="display: flex; flex-wrap: wrap; gap: 8px"><input style="width: 120px" value="2d10"><select style="width: 150px"><option>Poison</option></select></div>
    <button aria-label="Remove this damage">x</button>
  </div>
</div>
<div data-case="picture-alone" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <span style="flex: none; width: 100px; overflow: hidden; white-space: nowrap">Armor Class and hit points</span><span style="flex: 1 0 70px; min-width: 0; overflow: hidden; white-space: nowrap">Speed and senses</span><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg>
  </div>
</div>
<div data-case="picture-under-name" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <span style="flex: 1 1 190px; min-width: 0">Speed</span><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg>
  </div>
</div>
<div data-case="fu41-c-unnamed-pictures" style="width: 200px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <svg width="16" height="44" viewBox="0 0 16 44" style="flex: none; margin-right: 174px"><rect width="16" height="44" fill="#aaa"/></svg><button style="flex: none; width: 60px">On</button><button style="flex: none; width: 60px">Off</button>
  </div>
</div>
<div data-case="icon-label-alone" style="width: 300px">
  <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px">
    <svg width="16" height="16" viewBox="0 0 16 16" style="flex: none"><rect width="16" height="16" fill="#aaa"/></svg><span style="flex: 1 1 240px; min-width: 0">Light</span><button style="flex: none; width: 60px">On</button><button style="flex: none; width: 60px">Off</button>
  </div>
</div>
<div data-case="reach-over"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-high"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; align-content: start; height: 60px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-painted"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><button style="flex: none; margin: -12px 0">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-wrapped"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; width: 130px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto; display: flex; align-items: center"><span style="flex: none; width: 60px">Pat</span><button style="flex: none; width: 60px; padding: 0; margin: -12px 0; border: none; background: none">Edited</button></span><button style="flex: none; margin: -12px 0; border: none; background: none">Edit</button></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-line"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><div style="flex: none; margin: -12px 0"><div data-line="" style="display: flex; align-items: center"><button style="border: none; background: none">Edit</button></div></div></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="reach-over-line-high"><ul style="margin: 0; padding: 0; list-style: none"><li style="display: grid; gap: 2px; align-content: start; height: 60px">
  <span style="display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px"><span style="flex: 1 1 auto">Pat</span><div style="flex: none; margin: -12px 0"><div data-line="" style="display: flex; align-items: center"><button style="border: none; background: none">Edit</button></div></div></span>
  <span>I rolled a 15</span>
</li></ul></div>
<div data-case="hint-high">
  <div style="height: 44px; padding: 6px 10px; background: #333; overflow: hidden"><div style="font-size: 13px; line-height: 1.4; white-space: nowrap">Drag to measure. Tap to add a waypoint.</div></div>
</div>
<div data-case="hint-centered">
  <div style="height: 44px; padding: 6px 10px; background: #333; overflow: hidden; display: grid; align-content: center"><div style="font-size: 13px; line-height: 1.4; white-space: nowrap">Drag to measure. Tap to add a waypoint.</div></div>
</div>
<div data-case="summary-under" style="width: 214px">
  <button style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; align-content: center; column-gap: 8px; width: 214px; height: auto; min-height: 48px; padding: 14.4px 0; border: none; border-radius: 0; background: none; text-align: left">
    <span style="display: flex; align-items: center; height: 19.2px"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#aaa"/></svg></span>
    <span style="display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; min-width: 0"><span style="flex: none; width: 150px; overflow: hidden; white-space: nowrap; font-size: 16px; font-weight: 700; line-height: 1.2">Save</span><span style="flex: none; width: 40px; margin-left: auto; overflow: hidden; white-space: nowrap; text-align: right; font-size: 13px; line-height: 1.4">None</span></span>
  </button>
</div>
<div data-case="summary-under-high" style="width: 214px">
  <button style="display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; align-content: center; column-gap: 8px; width: 214px; height: auto; min-height: 48px; padding: 10px 0 18.8px; border: none; border-radius: 0; background: none; text-align: left">
    <span style="display: flex; align-items: center; height: 19.2px"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="#aaa"/></svg></span>
    <span style="display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; min-width: 0"><span style="flex: none; width: 150px; overflow: hidden; white-space: nowrap; font-size: 16px; font-weight: 700; line-height: 1.2">Save</span><span style="flex: none; width: 40px; margin-left: auto; overflow: hidden; white-space: nowrap; text-align: right; font-size: 13px; line-height: 1.4">None</span></span>
  </button>
</div>
<div data-case="value-on-baseline" style="width: 260px">
  <button style="display: flex; align-items: center; width: 260px; min-height: 64px; padding: 0; border: none; border-radius: 0; background: none; text-align: left"><span style="flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 12px"><span style="font-size: 28px; font-weight: 700; line-height: 1.2">Uses</span><span style="font-size: 14px; line-height: 1.27">None yet</span></span></button>
</div>
<div data-case="value-on-baseline-high" style="width: 260px">
  <button style="display: flex; align-items: center; width: 260px; min-height: 64px; padding: 0 0 8px; border: none; border-radius: 0; background: none; text-align: left"><span style="flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 12px"><span style="font-size: 28px; font-weight: 700; line-height: 1.2">Uses</span><span style="font-size: 14px; line-height: 1.27">None yet</span></span></button>
</div>
<div data-case="icon-over-words">
  <button style="display: flex; align-items: flex-start; column-gap: 8px; height: 44px; padding: 0 12px; border: none; box-sizing: border-box"><svg width="16" height="16" viewBox="0 0 16 16" style="flex: none; margin-top: 4px"><rect width="16" height="16" fill="#aaa"/></svg><span style="margin-top: 22px; font-size: 13px; line-height: 18px; white-space: nowrap">Attach</span></button>
</div>
<div data-case="chips-wrap" style="width: 200px">
  <div role="group" aria-label="On a fail" style="display: flex; flex-wrap: wrap; gap: 4px"><button class="chip">Poisoned</button><button class="chip">Blinded</button><button class="chip">Restrained</button></div>
</div>
<div data-case="buttons-wrap" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><button>Set it off</button></div>
</div>
<div data-case="buttons-pair" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><div data-line="" style="display: flex; flex-wrap: wrap; gap: 4px"><button>Set</button><button>Undo</button></div></div>
</div>
<div data-case="buttons-pair-one" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Ask to search</button><button>Ask to disarm</button><div data-line="" style="display: flex; flex-wrap: wrap; gap: 4px"><button>Set it off</button></div></div>
</div>
<div data-case="buttons-share" style="width: 280px">
  <div style="display: flex; flex-wrap: wrap; gap: 4px"><button style="flex: 1 1 auto">Ask to search</button><button style="flex: 1 1 auto">Ask to disarm</button><button style="flex: 1 1 auto">Set it off</button></div>
</div>
<div data-case="kind-dragging" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px">
    <span class="fixed">Carrying</span><button class="fixed">Lantern</button><button class="fixed">Put down</button><span class="fixed">Dragging</span><button class="fixed">Prisoner</button><button class="fixed">Let go</button>
  </div>
</div>
<div data-case="kind-rows" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: grid; gap: 4px">
    <div style="display: grid; grid-template-columns: 72px minmax(0, 1fr); align-items: center"><span>Carrying</span><div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Lantern</button><button>Put down</button></div></div>
    <div style="display: grid; grid-template-columns: 72px minmax(0, 1fr); align-items: center"><span>Dragging</span><div style="display: flex; flex-wrap: wrap; gap: 4px"><button>Prisoner</button><button>Let go</button></div></div>
  </div>
</div>
<div data-case="kind-carrying-only" style="width: 280px">
  <div role="group" aria-label="Attached tokens" style="display: flex; align-items: center; gap: 4px"><span>Carrying</span><button>Lantern</button></div>
</div>
<div data-case="windows">
  <div role="dialog" aria-label="Thorn actions" aria-labelledby="w1" style="border: 1px solid #888; height: 120px; overflow: hidden"><div style="padding: 4px 12px; height: 100%; overflow: auto">
    <div data-sticky-header style="display: flex; align-items: center; margin: -4px -12px 0; padding: 4px 12px 0; min-height: 48px"><strong id="w1" style="flex: 1; line-height: 1.2">Thorn</strong><button aria-label="Close">x</button></div>
  </div></div>
  <div role="dialog" aria-label="Goblin actions" aria-labelledby="w2" style="border: 1px solid #888; height: 120px; overflow: hidden; margin-top: 8px"><div style="padding: 4px 12px; height: 100%; overflow: auto">
    <div data-sticky-header style="display: flex; align-items: center; margin: -4px -12px 0; padding: 6px 12px 2px; min-height: 52px; box-sizing: border-box"><strong id="w2" style="flex: 1; line-height: 1.2">Goblin</strong><button aria-label="Close">x</button></div>
  </div></div>
  <div role="dialog" aria-label="Edit trap" aria-labelledby="w3" style="border: 1px solid #888; padding: 4px 12px; margin-top: 8px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w3" style="flex: 1; line-height: 1.2">Hidden Pit</strong><button aria-label="Close">x</button></div>
  </div>
</div>
<div data-case="windows-two-line" style="width: 220px">
  <div role="dialog" aria-label="Lizard actions" aria-labelledby="w4" style="border: 1px solid #888; padding: 4px 12px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w4" style="flex: 1; line-height: 1.2">Gigantic Armored Riding Lizard</strong><button aria-label="Close">x</button></div>
  </div>
  <div role="dialog" aria-label="Lizard actions, title set high" aria-labelledby="w5" style="border: 1px solid #888; padding: 4px 12px; margin-top: 8px">
    <div style="display: flex; align-items: center; min-height: 48px"><strong id="w5" style="flex: 1; align-self: flex-start; line-height: 1.2">Gigantic Armored Riding Lizard</strong><button aria-label="Close">x</button></div>
  </div>
</div>
<div data-case="toasts" style="position: relative; width: 390px; height: 300px">
  <div style="position: absolute; left: 82px; right: 8px; top: 0; display: flex; flex-direction: column; gap: 8px"><div data-alert="rolls" style="display: contents"><section style="height: 60px; background: #333">Trip Wire went off</section></div></div>
  <div style="position: absolute; top: 72px; left: 12px; right: 12px"><div data-toast="" style="background: #444; height: 44px">Trip Wire went off: Thorn.</div></div>
</div>
`;

/**
 * One file of the sweep: the server, the DM's and Pat's contexts, and
 * the steps `steps` registers, in order, roomTest first or after
 * helperTest. The room goes when the file ends. A file may take the 25
 * minutes the shard plan gives one (scripts/e2e-shard-plan.ts
 * generousLimit): the follow-up and settings files run their steps at
 * eight pairs and come near 15.
 */
export function alignmentFile(title: string, steps: () => void): void {
  describe(`raccoon-vtt alignment sweep: ${title}`, { timeout: 1_500_000 }, () => {
    before(async () => {
      srd = await loadMonsters();
      // Animated maps on (docs/design/design-v1-animated-maps.md 1), so the sweep measures the screens the switch shows.
      process.env.ANIMATED_MAPS = "1";
      // Room sound on too (docs/design/design-v1-music.md 1), for the Sound panel's screens.
      process.env.ROOM_SOUND = "1";
      server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
      browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
      dmContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      patContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      dm = await dmContext.newPage();
      await holdPreviews(dm);
      pat = await patContext.newPage();
      pat.on("websocket", (ws) => {
        if (ws.url().includes("/ws?room=")) patHellos.push(Date.now());
      });
      consoles.dm.attach(dm);
      consoles.pat.attach(pat);
      await dmSocket.attach(dmContext, dm);
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") {
        for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
        console.error(server?.output().split("\n").slice(-40).join("\n"));
      }
      ops?.close();
      patOps?.close();
      if (run.roomId && dmContext) {
        try {
          const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
          if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
        } catch (err) {
          console.error(`Deleting room ${run.roomId} failed`, err);
        }
      }
      await browser?.close();
      await server?.stop();
      rmSync(work, { recursive: true, force: true });
    });

    steps();
  });
}

/** pl3-0: the helper on drawn cases, which needs no room. */
export function helperTest(): void {
  test("fu41-c-optional-race. optional measurement survives roots disappearing after the visible count", async () => {
    const absent = { count: async () => 0, or() { return this; } };
    const vanished = {
      filter() { return this; }, count: async () => 1,
      evaluateAll: async (fn: (roots: never[], options: unknown) => unknown, options: unknown) => fn([], options),
      locator: () => absent, and: () => absent,
    } as unknown as Locator;
    const sweep = new Sweep("fu41-c-optional-race", false);
    const page = { locator: () => absent } as unknown as Page;
    await sweep.measure(page, "optional", vanished, { optional: true });
    assert.deepEqual(sweep.lines, []);
    await assert.rejects(() => sweep.measure(page, "required", vanished), /no roots matched/);
  });
  test("fu52-badge. a trap name with no words matches no pill, and a name matches the pills that start with it", () => {
    const box = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h });
    const node = (r: ReturnType<typeof box>) => ({ isVisible: () => true, getAbsoluteOpacity: () => 1, getClientRect: () => r });
    const pill = (words: string) => ({ ...node(box(40, 0, 60, 20)), getTag: () => ({ ...node(box(40, 0, 60, 20)), pointerDirection: () => "down" }), getText: () => ({ ...node(box(40, 0, 60, 20)), text: () => words }) });
    const stage = { container: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }) }), find: (s: string) => (s === "Circle" ? [node(box(90, 5, 20, 20))] : [pill("Spike pit"), pill("Needle")]) };
    const g = globalThis as unknown as { Konva?: unknown };
    const was = g.Konva;
    g.Konva = { stages: [stage] };
    try {
      assert.deepEqual(badgeGapsInPage([20, [""]]), [], "an empty name is no prefix of a pill");
      assert.deepEqual(badgeGapsInPage([20, ["  "]]), []);
      assert.deepEqual(badgeGapsInPage([20, ["Spike pit"]]).map((b) => b.text), ["Spike pit"]);
      assert.deepEqual(badgeGapsInPage([20, ["", "Needle"]]).map((b) => b.text), ["Needle"], "an empty name beside a real one adds nothing");
    } finally {
      g.Konva = was;
    }
  });
  test("fu41-c-font. unbundled glyphs fit their frame at 130% while clipped frames still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<div id="fallback" style="font:20px/2 monospace;color:#eee;background:#222;padding:20px;zoom:${scale}">${markedUnit("prof", "HMMMM", { style: "padding:4px" })}</div>`);
        const root = page.locator("#fallback");
        assert.deepEqual(await proficiencyLines(root, "fu41-c-font"), []);
        await root.locator("[data-proficiency-mark]").evaluate((node) => {
          (node as unknown as { style: { cssText: string } }).style.cssText += ";display:inline-block;height:2px;padding:0;text-box:normal";
        });
        assert.match((await proficiencyLines(root, "fu41-c-clipped-font")).join("\n"), /crosses its own words/);
      }
    } finally {
      await page.close();
    }
  });
  test("fu41-c-roots. missing selectors fail both measurement helpers unless explicitly optional", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent('<div id="present">Measured words</div>');
      for (const measure of [measureAlignment, measureSpacing]) {
        await assert.rejects(() => measure(page.locator("#presnet")), /no roots matched/);
        assert.deepEqual(await measure(page.locator("#presnet"), { optional: true }), []);
        assert.deepEqual(await measure(page.locator("#present")), []);
      }
    } finally {
      await page.close();
    }
  });
  test("lk1-disabled-look. an off control with bright or faded words fails, a select the browser's own sheet fades included, and a checkbox or radio whose label draws bright, hidden under it or not, while dim words, wordless controls, dim labels, a field's heading, the two marks and a readonly mark on a state inside a control pass", async () => {
    const page = await dmContext.newPage();
    const dim = PALETTES.dark.textDisabled;
    const bright = PALETTES.dark.text;
    try {
      await page.setContent(`<div id="look" style="font:14px/20px sans-serif;background:#222">
        <button disabled style="color:${dim}">Roll</button>
        <fieldset disabled style="border:0;margin:0;padding:0"><button style="color:${dim}">Half</button><input value="12" style="color:${dim}"></fieldset>
        <div role="menuitem" aria-disabled="true" style="color:${dim}">Advantage</div>
        <button disabled style="color:${bright}"><svg width="16" height="16"><rect width="16" height="16"/></svg></button>
        <label style="position:relative;color:${dim}"><input type="checkbox" disabled style="position:absolute;inset:0;opacity:0">Secret</label>
        <button disabled data-disabled-look="busy" style="color:${bright}">Send</button>
        <button disabled data-disabled-look="readonly" style="color:${bright}">Pip</button>
        <button disabled style="color:${dim}">Seraphina <span data-disabled-look="readonly" style="color:${bright}">Unconscious</span></button>
        <select disabled aria-label="Skill" style="color:${dim};opacity:1"><option>Stealth</option></select>
        <label style="color:${dim}"><input type="checkbox" disabled>Players see the DC</label>
        <label style="position:relative;color:${dim}"><input type="radio" name="dim" disabled style="position:absolute;inset:0;opacity:0">Half</label>
        <label style="color:${dim}"><input type="checkbox" disabled>Ana <span data-disabled-look="readonly" style="color:${bright}">Stable</span></label>
        <label for="lasts" style="color:${bright}">It lasts</label><input id="lasts" disabled value="1 minute" style="color:${dim}">
        <label style="color:${bright}"><input type="checkbox">Live box</label>
        <button style="color:${bright}">Live</button>
      </div>`);
      const root = page.locator("#look");
      assert.deepEqual(await disabledLookLines(root, "lk1-disabled-look"), []);
      await page.setContent(`<div id="look" style="font:14px/20px sans-serif;background:#222">
        <fieldset disabled style="border:0;margin:0;padding:0"><button style="color:${bright}">Frightened</button><input value="13" style="color:${bright}"></fieldset>
        <button disabled style="color:${dim}">Rounds <span style="color:${bright}">2</span></button>
        <div role="button" aria-disabled="true" style="color:${dim};opacity:0.35">Marked</div>
        <div style="opacity:0.5"><button disabled style="color:${dim}">Inside a fade</button></div>
        <button disabled data-disabled-look="dim" style="color:${dim}">Unknown mark</button>
        <input disabled aria-label="Bonus" placeholder="+0" style="color:${dim}">
        <button disabled style="color:${dim}">Zoom <span style="opacity:0.5">100%</span></button>
        <button disabled style="color:${dim}">Ana <span data-disabled-look="readonly" style="color:${bright}">Stable</span> <span style="color:${bright}">+3</span></button>
        <select disabled aria-label="Ability" style="color:${dim}"><option>Dexterity</option></select>
        <label style="color:${bright}"><input type="checkbox" disabled>Secret block</label>
        <label style="position:relative;color:${dim}"><input type="radio" name="bright" disabled style="position:absolute;inset:0;opacity:0"><span style="color:${bright}">Advantage</span></label>
        <div style="opacity:0.5"><label style="color:${dim}"><input type="checkbox" disabled>Faded row</label></div>
      </div>`);
      const lines = (await disabledLookLines(root, "lk1-disabled-look")).join("\n");
      for (const miss of [/"Frightened" is off but draws "Frightened" in rgb\(241, 239, 233\)/, /input "" is off but draws its words in rgb\(241, 239, 233\)/, /"Rounds 2" is off but draws "2"/, /"Marked" is off but faded to opacity 0\.35/, /"Inside a fade" is off but faded to opacity 0\.5 by its div/, /data-disabled-look="dim", which is neither busy nor readonly/, /input "Bonus" is off but draws its words in rgb\(117, 117, 117\)/, /"Zoom 100%" is off but its "100%" is faded to opacity 0\.5/, /"Ana Stable \+3" is off but draws "\+3" in rgb\(241, 239, 233\)/, /select "Ability" is off but faded to opacity 0\.7/, /label "Secret block" is off but draws "Secret block" in rgb\(241, 239, 233\)/, /label "Advantage" is off but draws "Advantage" in rgb\(241, 239, 233\)/, /label "Faded row" is off but faded to opacity 0\.5 by its div/]) assert.match(lines, miss);
      assert.doesNotMatch(lines, /Stable"|Unconscious/, "words inside a readonly mark pass");
      assert.equal(lines.split("\n").length, 13, lines);
    } finally {
      await page.close();
    }
  });
  test("fl5-d. radio card groups keep their outer edge, while moved groups, card boxes and contents still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        // RadioCards paints every card's border. ViewMenu paints only the chosen label, with the native radio hidden over it.
        for (const quiet of [false, true]) {
          await page.setContent(`<style>
            * { box-sizing: border-box }
            #cards { width: 260px; font: 14px/20px sans-serif; zoom: ${scale} }
            [role="radiogroup"] { display: grid; gap: 4px }
            label { position: relative; display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 8px; border: 1px solid ${quiet ? "transparent" : "#777"} }
            label.chosen { background: #333; border-color: #777 }
            input { width: 20px; height: 20px; margin: 0; flex: none; ${quiet ? "position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0" : ""} }
          </style><div id="cards">
            <div>Players see</div><div>Choose a view</div>
            <div role="radiogroup" aria-label="Players see">
              <label class="chosen"><input type="radio" name="view" checked><span>Explore</span></label>
              <label><input type="radio" name="view"><span>Guide</span></label>
              <label><input type="radio" name="view"><span>Show all</span></label>
            </div>
          </div>`);
          const root = page.locator("#cards");
          const group = root.getByRole("radiogroup");
          const card = group.locator("label").first();
          const lines = async () => alignmentLines(await measureAlignment(root), `fl5-d ${scale} ${quiet ? "quiet" : "bordered"}`);
          assert.deepEqual(await lines(), [], "card padding must not move the group's outer edge");
          for (const target of [group, card]) {
            for (const shift of [-3, 3]) {
              await target.evaluate((el, x) => { (el as unknown as { style: { transform: string } }).style.transform = `translateX(${x}px)`; }, shift);
              assert.ok((await lines()).some((line) => line.includes(": edge ")), `a card or group moved ${shift}px must fail`);
            }
            await target.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
          }
          for (const padding of [5, 11]) {
            await card.evaluate((el, px) => { (el as unknown as { style: { paddingLeft: string } }).style.paddingLeft = `${px}px`; }, padding);
            assert.ok((await lines()).some((line) => line.includes(": edge ")), `card content moved to ${padding}px padding must fail`);
          }
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fl5-c. grouped and ungrouped menu rows share an edge, and shifted groups or rows still fail", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<style>
          * { box-sizing: border-box }
          [role="menu"], [role="group"] { display: grid; grid-template-columns: minmax(0, 1fr) }
          [role="menu"] { width: 200px; font: 14px/20px sans-serif; zoom: ${scale} }
          [role^="menuitem"] { display: flex; align-items: center; min-height: 44px; padding: 0 12px; border: 1px solid transparent }
          [aria-checked="true"] { background: #333; border-color: #777 }
          .heading { padding: 8px 13px 4px }
        </style><div role="menu">
          <div role="menuitemcheckbox"><span>Two panels</span></div>
          <div role="group" aria-label="Prepare">
            <div class="heading">Prepare</div>
            <div role="menuitemradio"><span>Monsters</span></div>
            <div role="menuitemradio" aria-checked="true"><span>Encounters</span></div>
          </div>
          <div role="menuitem"><span>Menu</span></div>
        </div>`);
        const menu = page.getByRole("menu");
        const group = menu.getByRole("group");
        const lines = async () => alignmentLines(await measureAlignment(menu), `fl5-c ${scale}`);
        assert.deepEqual(await lines(), [], "a transparent group must preserve its rows' content edges");
        for (const shift of [-3, 3]) {
          await group.evaluate((el, x) => { (el as unknown as { style: { transform: string } }).style.transform = `translateX(${x}px)`; }, shift);
          assert.ok((await lines()).some((line) => line.includes(": edge ")), `a group moved ${shift}px must fail`);
        }
        await group.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
        for (const padding of [9, 15]) {
          await group.getByRole("menuitemradio").first().evaluate((el, px) => { (el as unknown as { style: { paddingLeft: string } }).style.paddingLeft = `${px}px`; }, padding);
          assert.ok((await lines()).some((line) => line.includes(": edge ")), `a grouped row with ${padding}px padding must fail`);
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fu43a-1. the centering check measures what a display: contents element holds, as a passed save's Saved line sits in one", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of [1, 1.3]) {
        // The wrapper draws no box, so the words and the button inside it belong to the painted card around it.
        await page.setContent(`<style>
          * { box-sizing: border-box }
          #card { width: 240px; height: 80px; padding: 0 12px; display: flex; flex-direction: column; justify-content: center; background: #333; font: 14px/20px sans-serif; color: #eee; zoom: ${scale} }
          .wrap { display: contents }
          #saved { display: block; height: 20px }
        </style><div id="card"><div class="wrap"><span id="saved">Saved</span></div></div>`);
        const card = page.locator("#card");
        const lines = async () => alignmentLines(await measureAlignment(card), `fu43a-1 ${scale}`);
        assert.deepEqual(await lines(), [], "the words in the wrapper sit in the middle of the card");
        for (const shift of [-12, 12]) {
          await page.locator("#saved").evaluate((el, y) => { (el as unknown as { style: { transform: string } }).style.transform = `translateY(${y}px)`; }, shift);
          assert.ok((await lines()).some((line) => line.includes(": center ")), `words in a display: contents wrapper moved ${shift}px must fail`);
        }
      }
    } finally {
      await page.close();
    }
  });

  test("fl5-a. the menu word check catches a word squeezed below the menu's width, but accepts word boundaries and an oversized word", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent('<div role="menu" style="width: 200px; font: 20px monospace"><div role="menuitem" style="width: 65px; overflow-wrap: anywhere">Monsters</div></div>');
      const menu = page.getByRole("menu");
      assert.ok((await menuWordLines(menu, "fl5-broken")).some((line) => line.includes('"Monsters"')));
      await page.getByRole("menuitem").evaluate((el) => {
        const item = el as unknown as { textContent: string; style: { overflowWrap: string; width: string } };
        item.textContent = "Two panels";
        item.style.overflowWrap = "break-word";
        item.style.width = "95px";
      });
      assert.deepEqual(await menuWordLines(menu, "fl5-whole"), []);
      await page.getByRole("menuitem").evaluate((el) => { (el as unknown as { textContent: string }).textContent = "Encounters"; });
      assert.ok((await menuWordLines(menu, "fl5-squeezed")).some((line) => line.includes('"Encounters"')));
      await page.getByRole("menuitem").evaluate((el) => { (el as unknown as { textContent: string }).textContent = "W".repeat(80); });
      assert.deepEqual(await menuWordLines(menu, "fl5-oversized"), []);
      assert.ok((await menuWordLines(page.locator(".missing"), "fl5-missing")).length > 0);
    } finally {
      await page.close();
    }
  });

  test("pl3-0. the helper on drawn cases: each shape the polish pass found is caught, and the shape its fix gives passes", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setViewportSize({ width: 390, height: 1600 });
      await page.setContent(CASES);
      const lines = async (name: string) => alignmentLines(await measureAlignment(page.locator(`[data-case="${name}"]`)), name);
      const caught = async (name: string, check: string) => {
        const found = await lines(name);
        assert.ok(found.some((l) => l.startsWith(`${name}: ${check} `)), `${name}: no ${check} line in ${JSON.stringify(found)}`);
      };
      const passes = async (name: string) => assert.deepEqual(await lines(name), [], `${name} should pass`);
      // FU39-C, FU33-O6: B and C cannot share 90 px once their minimum widths count.
      for (const zoom of [1, 1.3]) {
        await page.locator('[data-case="min-width-wrap"]').evaluate((el, z) => {
          (el as unknown as { style: { zoom: string } }).style.zoom = String(z);
        }, zoom);
        assert.deepEqual((await lines("min-width-wrap")).filter((line) => line.startsWith("min-width-wrap: wrap-orphan ")), [], `minimum widths at ${zoom * 100}%`);
      }
      // The box with help stands in a band as tall as itself or the label's first line, whichever is taller, and the label stands down to share its middle (components/Checkbox.tsx, a band of max(22px, 1lh)).
      await caught("tick-dropped", "row");
      await passes("tick-on-first-line");
      // A label wrapped onto two lines over its help is met at its first line, so a box there passes and a box centered on both lines is caught.
      await passes("tick-wrapped");
      await caught("tick-wrapped-middle", "row");
      // A name beside a ring of choices on two rows and more stands by the first of them.
      await passes("choices-first-row");
      await caught("choices-first-row-off", "row");
      await passes("choices-in-block");
      await caught("choices-in-block-off", "row");
      // A name on two lines that a press renames is read as its words: a picture meets its first line, and one between the two is caught.
      await passes("name-control-wrapped");
      await caught("name-control-middle", "row");
      await caught("label-alone", "wrap-label");
      await passes("label-beside");
      // A FieldRow's label stacked over a field that fills the line is a heading over it. A label above a field that leaves its words room beside it is alone.
      await passes("label-stacked");
      // A sentence alone in a box of its own heads what follows as one that stands there itself does.
      await passes("sentence-stacked");
      await caught("label-room", "wrap-label");
      // The empty part between them holds its room for a number to come, so the field has none on that line. One that holds none leaves the name alone.
      await passes("label-held");
      await caught("label-not-held", "wrap-label");
      await caught("remove-alone", "wrap-orphan");
      await passes("remove-held");
      // A picture is neither a name nor a control (FU40AC-OPUS-4): one wrapped alone under words is an orphan, and an icon beside a name keeps the name's label check over two buttons.
      await caught("picture-alone", "wrap-orphan");
      await passes("picture-under-name");
      // The picture's margin wraps the controls, but the picture itself fits beside them. It supplies no name.
      for (const zoom of [1, 1.3]) {
        const pictures = page.locator('[data-case="fu41-c-unnamed-pictures"]');
        await pictures.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, zoom);
        const buttons = await pictures.locator("button").all();
        const picture = (await pictures.locator("svg").boundingBox())!;
        assert.ok((await buttons[0]!.boundingBox())!.y > picture.y, "fu41-c: controls really wrapped below the unnamed picture");
        assert.deepEqual((await lines("fu41-c-unnamed-pictures")).filter((line) => line.includes(": wrap-label ")), []);
      }
      await caught("icon-label-alone", "wrap-label");
      // A message's name line holds a quiet Edit whose reach lies over the lines beside it, on a line of its own where both do not fit.
      await passes("reach-over");
      await caught("reach-over-high", "center");
      await caught("reach-over-painted", "center");
      await passes("reach-over-wrapped");
      // The same reach given by a box around a line that holds the control alone.
      await passes("reach-over-line");
      await caught("reach-over-line-high", "center");
      await caught("hint-high", "center");
      await passes("hint-centered");
      // A group header whose short summary wrapped under its name at the row's end, beside the name across but on a line of its own: one block of two lines, centered as one (DPFIX-MEASURE). Set high, it is caught.
      await passes("summary-under");
      await caught("summary-under-high", "center");
      // A shut part's name and its smaller value share a baseline, so the two are centered as one. Set high, they are caught.
      await passes("value-on-baseline");
      await caught("value-on-baseline-high", "center");
      // FU40-C: cross the 8 px gap transition one CSS pixel at a time, keeping DP34's displaced-icon control.
      for (const zoom of [1, 1.3]) for (let width = 204; width <= 232; width++) {
        const root = page.locator('[data-case="summary-under"]');
        await root.evaluate((el, at) => {
          type El = { style: { width: string; zoom: string }; querySelector(s: string): El };
          const node = el as unknown as El;
          node.style.width = `${at.width}px`;
          node.style.zoom = String(at.zoom);
          node.querySelector("button").style.width = `${at.width}px`;
        }, { width, zoom });
        assert.deepEqual(await lines("summary-under"), [], `fu40-c summary at ${width}px, ${zoom * 100}%`);
        const icon = root.locator("svg");
        try {
          await icon.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = "translateY(4px)"; });
          const found = await lines("summary-under");
          assert.ok(found.some((line) => line.startsWith("summary-under: center ") || line.startsWith("summary-under: row ")), `fu40-c displaced icon at ${width}px, ${zoom * 100}%: ${JSON.stringify(found)}`);
        } finally {
          await icon.evaluate((el) => { (el as unknown as { style: { transform: string } }).style.transform = ""; });
        }
      }
      // An icon beside its words but wholly above their line, the two centered only as one block: no wrap put them on lines of their own, so each is caught (DP34-OPUS-4).
      await caught("icon-over-words", "center");
      await passes("chips-wrap");
      await caught("buttons-wrap", "wrap-orphan");
      // Two buttons kept together on the last line are a line of two. One in such a part is alone still.
      await passes("buttons-pair");
      await caught("buttons-pair-one", "wrap-orphan");
      await passes("buttons-share");
      // A lone part counts as filling its line only when it does, within the limit.
      await caught("lone-short", "wrap-orphan");
      // Kin: a taller one is caught, among plain ones, beside ones with an icon, and within a smaller group of two-line kin. Kin of other lines are not compared.
      await caught("kin-tall", "kind-height");
      await passes("kin-even");
      await caught("kin-icon", "kind-height");
      await caught("kin-subgroup", "kind-height");
      await passes("kin-lines");
      // ALIGN-CORNER-SLOTS: parts pinned to a corner keep one inset. A Reroll raised 30 px above Look closer, or set in from its side, is caught.
      await passes("corner-even");
      await caught("corner-high", "corner");
      await caught("corner-side-in", "corner");
      // List items that each hold one button are kin by what the button holds: a row with a line more is not compared, and a taller row of the same lines is caught.
      await passes("kin-held-lines");
      await caught("kin-held-tall", "kind-height");
      await caught("kin-padding", "kind-padding");
      await caught("kin-gap", "kind-gap");
      // An empty box that grows, as the top bar's gap before its right-hand controls (docs/design/design-v1-qol.md 4, The top bar's order), parts the controls either side of it. One of a fixed width does not.
      await passes("kin-gap-spacer");
      await caught("kin-gap-fixed", "kind-gap");
      // A row that wraps with its lines closer than its parts holds each to its own kind.
      await passes("kin-gap-lines");
      await caught("kin-gap-lines-uneven", "kind-gap");
      // A group's wider gap, marked by data-group-start as the side panel's tabs are, is held only to the other groups' gaps (docs/design/design-v1-panel-size.md 9). Unmarked, it is caught.
      await passes("kin-group-gap");
      await caught("kin-group-gap-uneven", "kind-gap");
      await caught("kin-group-gap-unmarked", "kind-gap");
      await caught("pad-uneven", "pad");
      await passes("pad-even");
      // A pane's sticky foot, stuck over the rows that scroll under it, is judged without the pane's inset it takes back, and stands in no row with those rows (review LP17-HP-1).
      await caught("foot-uneven", "pad");
      await passes("foot-even");
      await caught("foot-high", "pad");
      await caught("foot-scrolls-uneven", "pad");
      await passes("foot-scrolls-even");
      await caught("row-heights", "row-height");
      // A list's row is as tall as its words, and the boxes beside it keep to its middle and to one height.
      await passes("row-button-tall");
      await caught("row-button-short", "row-height");
      await caught("row-button-beside", "row-height");
      await caught("row-button-off", "row");
      // Where the name stands over the rest, the value on the last line is set in the row's middle with the words.
      await passes("row-over-even");
      await caught("row-over-off", "center");
      await passes("row-even-heights");
      // A mixed row is judged by the alignment most of its parts take.
      await caught("mixed-start", "row");
      await passes("mixed-center");
      // Chrome 158 writes a computed flex-start as flow-start, and older Chrome writes flex-start. A row set either way is judged as before, and a keyword the helper does not know is an error: it once read as no vote and the row went unjudged.
      const spellStartAs = (word: string | null) => page.evaluate((to) => {
        type Style = Record<string, unknown> & { getPropertyValue(name: string): string };
        type Win = { getComputedStyle(el: unknown, pseudo?: string): Style; realComputedStyle?: Win["getComputedStyle"] };
        const win = globalThis as unknown as Win;
        const real = (win.realComputedStyle ??= win.getComputedStyle);
        win.getComputedStyle = to === null ? real : (el, pseudo) => {
          const style = real.call(win, el, pseudo);
          const spelled = (value: unknown) => (typeof value === "string" ? value.replace(/fl(?:ex|ow)-start/g, to) : value);
          return new Proxy(style, {
            get(target, key) {
              if (key === "getPropertyValue") return (name: string) => (name === "align-items" || name === "align-self" ? spelled(target.getPropertyValue(name)) : target.getPropertyValue(name));
              const value = Reflect.get(target, key, target);
              return key === "alignItems" || key === "alignSelf" ? spelled(value) : typeof value === "function" ? value.bind(target) : value;
            },
          });
        };
      }, word);
      try {
        await spellStartAs("flow-start");
        await caught("mixed-start", "row");
        await passes("mixed-center");
        await spellStartAs("sideways-start");
        await assert.rejects(measureAlignment(page.locator('[data-case="mixed-start"]')), /"sideways-start" is a keyword it does not know/);
      } finally {
        await spellStartAs(null);
      }
      // A part rounded only a quarter is no chip, so a row of them is no set of choices. Circles are.
      await caught("squares-25", "wrap-orphan");
      await passes("circles-50");
      // Edges: drift caught at any size, three rows apart pass, a painted notice lines up by its box, centered words and a full-width button are no edge but a start-set row beside them still is, and a nested list's inset passes where a plain row's does not.
      await caught("edge-far", "edge");
      await caught("edge-near", "edge");
      await passes("edge-apart");
      await passes("edge-notice");
      // A sheet's header beside its lasting notices is the frame's, and beside plain rows it is a row like them.
      await passes("edge-sheet-notice");
      await caught("edge-sheet-header", "edge");
      await passes("edge-centered");
      await caught("edge-centered-drift", "edge");
      // A grid that centers its parts across the row, as a QR code over its caption, is no edge either. A part set at the start by itself, and a slot inside a row, still are.
      await passes("edge-grid-centered");
      await caught("edge-grid-own-start", "edge");
      await caught("edge-grid-slot", "edge");
      await passes("edge-end");
      // At 130% a box's zoom is read as the browser reports it. Its drawn size over its whole-pixel offset size reads a 10.5 px box as 10 or 11, which moves a 40 px border's inside by 2.4 px and a 20 px line's box by half a pixel.
      await passes("tick-zoomed");
      await passes("zoom-narrow");
      // A name over smaller words, trimmed to their letters, stands in the middle by those letters at every size, and 3 px more over it are caught.
      for (const zoom of [1, 1.3, 2]) {
        for (const name of ["name-over-line", "name-over-line-low"]) {
          await page.locator(`[data-case="${name}"]`).evaluate((el, z) => {
            (el as unknown as { style: { zoom: string } }).style.zoom = String(z);
          }, zoom);
        }
        await passes("name-over-line");
        await caught("name-over-line-low", "center");
      }
      await caught("zoom-narrow-off", "center");
      await passes("edge-group");
      await caught("edge-indent", "edge");
      await passes("edge-disclosure");
      // A menu's separator runs its whole width by design, and from 160% its line is tall enough to read as a row. A painted bar that is no separator still holds the edge.
      await passes("edge-separator");
      await caught("edge-separator-bar", "edge");
      // A label, list item or group that draws nothing starts where what it holds starts, so drift inside it is an edge.
      await caught("labels-inner", "edge");
      await caught("li-inner", "edge");
      await caught("mixed-rows", "edge");
      // An option meets its kin by its words, so a chosen option's fill places nothing: moved by 3, 12 or 13 px, its words have drifted, even where its fill lands on its kin's words.
      await passes("chosen-option");
      // A choice in one frame meets the rows by its frame, whichever option is chosen.
      await passes("chosen-frame");
      await caught("chosen-frame-drift", "edge");
      await passes("chosen-checked");
      await caught("chosen-option-drift", "edge");
      await caught("chosen-in-12", "edge");
      await caught("chosen-in-13", "edge");
      // D-261106-217: the scenes list's frame around the row of the scene on screen, drawn inside the row around the control marked aria-current, places nothing either, and the words in it still hold the edge.
      await passes("chosen-current");
      await caught("chosen-current-drift", "edge");
      // A frame may hold the row's other controls too, and the same place in an unchosen row draws nothing, so it still places nothing. A painted bar whose first button is pressed keeps its own edge where its kin paint too, or hold no control: moved 3 px around words that line up, it is caught.
      await passes("chosen-current-controls");
      await caught("chosen-bar-drift", "edge");
      await caught("chosen-bar-alone", "edge");
      // pe1: a chosen swatch's ring stands out of its disk as a focus ring does, so a flush row starts at its disks (docs/design/design-v1-polish-pass.md 3.8). Moved, the disks are caught.
      await passes("chosen-mark");
      await caught("chosen-mark-drift", "edge");
      // pe1: a dialog's pinned foot reaches up into the gap above as far as it reaches down into the body's padding (components/Dialog.tsx PINNED_FOOT), and its own room is judged without either.
      await passes("foot-pinned");
      await caught("foot-pinned-uneven", "pad");
      // pe1: a picture drawn in CSS and hidden from screen readers keeps its own height beside a button, as an svg does. A box with words beside one is still held to its height.
      await passes("picture-drawn-row");
      await caught("box-beside-button", "row-height");
      // A check item in a menu is one box to the eye, as a menu item is, so a group holding Follow me with its note beside its words keeps the edge its words set (the DM menu). Moved, it is caught.
      await passes("menu-check-note");
      await caught("menu-check-note-drift", "edge");
      // Painted rows stacked together share their fills' edge and their words' edge.
      await passes("cards-even");
      await caught("cards-words-drift", "edge");
      await caught("cards-box-drift", "edge");
      // A lone notice may start at its fill, its words set in. Its fill moved, it has drifted. On the edge by its fill, its words start at its padding: set in 6 px further by a margin, they have drifted, where a wider padding is the notice's own.
      await passes("notice-lone");
      await caught("notice-lone-drift", "edge");
      await caught("notice-inner-6", "edge");
      await passes("notice-pad-18");
      // A nested list or group set in by less than an indent step has drifted. Set in by a step, it is a column of its own.
      await caught("ul-pad", "edge");
      await caught("group-pad", "edge");
      await passes("group-step");
      // Words moved on purpose, on an outer span or by a vertical alignment, are never snapped back to their line. A font's rounding is.
      await caught("shift-outer", "center");
      await caught("shift-two", "center");
      await caught("shift-valign", "center");
      await passes("font-rounding");
      // Moved by a known length, words keep the whole move and lose only the font's rounding: 1.5 px down or up reads 1.5. An inline box does not take a transform.
      await passes("nudge-none");
      await caught("nudge-down", "center");
      await caught("nudge-up", "center");
      await caught("nudge-1-4", "center");
      await passes("nudge-transform");
      // A vertical alignment by a length moves the words' box in its line and grows the line, which its block centers: lowered 3 px, the words move 1.5 px, and raised 1.4 px, 0.7 px. Only the font's rounding is put right.
      await caught("valign-down-3", "center");
      await passes("valign-up-1-4");
      // A control's only content placed absolutely is measured. A badge beside content in the flow is not.
      await caught("placed-sole", "center");
      await passes("placed-badge");
      // The other exceptions, each passing.
      await passes("baseline-row");
      await passes("picture");
      await passes("open-disclosure");
      await passes("own-line");
      await passes("radio-wrap");
      await passes("heading-above");
      await passes("sentence-above");
      await passes("scrolled-hidden");
      await passes("windows");
      const holder = (name: string) => page.locator(`[data-case="${name}"]`).getByRole("group", { name: "Attached tokens" });
      assert.equal((await leadLines(holder("kind-dragging"), ["Carrying", "Dragging"], "kind-dragging")).length, 1, "Dragging ending a line is caught");
      assert.deepEqual(await leadLines(holder("kind-rows"), ["Carrying", "Dragging"], "kind-rows"), [], "each kind on a row of its own passes");
      const headers = headerLines(await headerPlaces(page.locator('[data-case="windows"] [role="dialog"]')), "windows");
      assert.equal(headers.length, 1, `only the window whose header pads 4 above and 0 below stands apart: ${JSON.stringify(headers)}`);
      assert.match(headers[0]!, /"Thorn actions" has its Close 5 px/);
      // A long name's title on two lines is read by its lines together, so centered on Close it passes, and set at its row's top it is caught.
      const wrapped = headerLines(await headerPlaces(page.locator('[data-case="windows-two-line"] [role="dialog"]')), "windows-two-line");
      assert.equal(wrapped.length, 1, `only the two-line title set at its row's top stands apart: ${JSON.stringify(wrapped)}`);
      assert.match(wrapped[0]!, /"Lizard actions, title set high" has its Close 7 px and its title's middle/);
      // A target that is not there is a line, never a pass.
      const drawn = new Sweep("drawn", false);
      await drawn.measure(page, "renamed", page.locator('[data-bar-row="plays"]'));
      assert.match(drawn.lines.join("\n"), /^drawn renamed: never showed/, "a renamed attribute fails the sweep");
      await drawn.measure(page, "hidden", page.locator('[data-case="hidden-row"] [data-bar-row="play"]'));
      await drawn.measure(page, "hidden-optional", page.locator('[data-case="hidden-row"] [data-bar-row="play"]'), { optional: true });
      assert.ok(drawn.lines.includes("drawn hidden: never showed (what matched it is hidden)"), `a hidden play row fails the sweep: ${JSON.stringify(drawn.lines)}`);
      assert.ok(!drawn.lines.some((l) => l.startsWith("drawn hidden-optional")), "a hidden optional root is a screen that did not show");
      assert.ok(!drawn.seen.has("hidden") && !drawn.seen.has("hidden-optional"), "a hidden root is never counted as seen");
      assert.deepEqual((await pillLines(page, "no-konva", { needPills: true })).lines, ["no-konva: no Konva stage on the page"]);
      assert.deepEqual(await leadLines(holder("kind-carrying-only"), ["Carrying", "Dragging"], "kind-carrying-only"), ['kind-carrying-only: "Dragging" is not in the group']);
      assert.deepEqual(await leadLines(page.locator('[data-case="none"]').getByRole("group"), ["Carrying"], "no-group"), ["no-group: no group of linked tokens to read"]);

      // Pills on a real Konva stage: a pill in view pointing at its point passes, one past the board's edge, one whose pointer is off its point and one that is not drawn are each caught.
      await page.addScriptTag({ path: path.join(ROOT, "node_modules/konva/konva.min.js") });
      const board = await page.locator("#board").boundingBox();
      assert.ok(board, "the drawn board");
      const at = (x: number, y: number) => ({ x: board.x + x, y: board.y + y });
      const draw = (pills: { x: number; y: number; text: string }[]) =>
        page.evaluate((list) => {
          type K = { stages: { destroy(): void }[]; Stage: new (o: object) => { add(l: unknown): void }; Layer: new () => { add(n: unknown): void; draw(): void }; Label: new (o: object) => { add(n: unknown): void }; Tag: new (o: object) => unknown; Text: new (o: object) => unknown };
          const konva = (globalThis as unknown as { Konva: K }).Konva;
          for (const old of [...konva.stages]) old.destroy();
          const stage = new konva.Stage({ container: "board", width: 300, height: 160 });
          const layer = new konva.Layer();
          stage.add(layer);
          for (const p of list) {
            const label = new konva.Label({ x: p.x, y: p.y });
            label.add(new konva.Tag({ fill: "#333", pointerDirection: "down", pointerWidth: 10, pointerHeight: 6, cornerRadius: 6 }));
            label.add(new konva.Text({ text: p.text, fontSize: 12, padding: 4, fill: "#fff" }));
            layer.add(label);
          }
          layer.draw();
        }, pills);
      await draw([{ x: 150, y: 80, text: "Centered" }]);
      const centered = await pillLines(page, "konva", { points: [{ words: "Centered", at: at(150, 80), required: true }], needPills: true });
      assert.deepEqual(centered, { lines: [], matched: ["Centered"] }, "a pill in view on its point passes");
      await draw([{ x: 280, y: 80, text: "A long name near the edge" }]);
      assert.match((await pillLines(page, "konva", { needPills: true })).lines.join("\n"), /^konva: pill "A long name near the edge" runs [\d.]+ px past the board's visible part$/);
      await draw([{ x: 150, y: 80, text: "Centered" }]);
      assert.deepEqual((await pillLines(page, "konva", { points: [{ words: "Centered", at: at(155, 80) }] })).lines, ['konva: pill "Centered" points 5 px off its point']);
      assert.deepEqual((await pillLines(page, "konva", { points: [{ words: "Absent", at: at(150, 80), required: true }] })).lines, ['konva: no pointed pill reads "Absent"']);
      await draw([]);
      assert.deepEqual((await pillLines(page, "konva", { needPills: true })).lines, ["konva: no board pill drawn"]);

      const lanes = await toastLaneLines(page, "toasts");
      assert.equal(lanes.length, 1, `the toast spanning the map under the card is caught: ${JSON.stringify(lanes)}`);
      await page.locator('[data-case="toasts"] [data-toast]').evaluate((el) => {
        (el.parentElement as unknown as { style: { left: string; right: string } }).style.left = "82px";
        (el.parentElement as unknown as { style: { left: string; right: string } }).style.right = "8px";
      });
      assert.deepEqual(await toastLaneLines(page, "toasts"), [], "a toast that takes the card's edges passes");
    } finally {
      await page.close();
    }
  });

  /*
   * sp-0: the spacing helper (e2e/helpers/spacing.ts) on drawn cases, each
   * a page of its own that scrolls, so a root inside it is held against
   * the whole page. Each rule's shape as the audit found it fails, the
   * shape its fix leaves passes, and each exemption passes
   * (docs/design/design-v1-spacing-pass.md 6).
   */
  test("sp-0. the spacing helper on drawn cases: names over cards, a field's label, section labels and their rows, settings sections and headings fail as the audit found them and pass as fixed, the exemptions pass, and a root with no scroller is measured alone, at 100% and 130%", async () => {
    const page = await dmContext.newPage();
    const switchRow = (name: string) =>
      `<div role="switch" aria-checked="false" class="row"><span class="words"><span class="name">${name}</span><span class="help">A line about ${name}.</span></span><span class="track"></span></div>`;
    const cards = (style = "") => `<div class="cards" data-card-group style="${style}"><label class="card"><input type="radio" name="c">Phone size</label><label class="card"><input type="radio" name="c">Full size</label></div>`;
    const label = (words: string, tag = "h3") => `<${tag} class="label" data-section-label>${words}</${tag}>`;
    const foldRow = (words: string, summary = "") =>
      `<div class="foldrow" data-section-label><h3><button aria-expanded="true">${words}</button></h3>${summary ? `<span class="summary">${summary}</span>` : ""}</div>`;
    try {
      for (const scale of [1, 1.3]) {
        await page.setContent(`<style>
          * { box-sizing: border-box }
          body { margin: 0; font: 14px/1.4 sans-serif; color: #eee; background: #111 }
          .page, .flat { width: 300px; zoom: ${scale}; margin-bottom: 24px }
          .page { max-height: 3000px; overflow-y: auto }
          section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 16px 0; border-top: 1px solid #444 }
          section.tight { gap: 4px }
          .label { margin: 0; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.2 }
          .row { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 8px 0 }
          .words { flex: 1; min-width: 0; display: grid; gap: 2px }
          .name { font-size: 16px; font-weight: 600; line-height: 1.2 }
          .help { margin: 0; font-size: 13px; line-height: 1.4 }
          .track { width: 44px; height: 24px; border: 1px solid #888; border-radius: 12px }
          fieldset { margin: 0; padding: 0; border: none; min-width: 0 }
          fieldset.grid { display: grid; gap: 4px }
          legend { padding: 0; font-size: 16px; font-weight: 600; line-height: 1.2 }
          .column { display: grid; min-width: 0 }
          .cards { display: grid; gap: 4px; min-width: 0 }
          .card { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 4px 8px; border: 1px solid #777; border-radius: 6px }
          .foldrow { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px }
          .foldrow h3 { flex: 1 1 auto; min-width: 0; margin: 0; display: flex }
          .foldrow button { flex: 1; display: flex; align-items: center; min-height: 44px; padding: 0; background: none; border: none; color: inherit; font: 700 13px/1.2 sans-serif; letter-spacing: 0.06em; text-transform: uppercase; text-align: left }
          .summary { font-size: 13px; line-height: 1.4 }
          .notelabel { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px }
          .three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px }
          .three button { min-height: 44px }
          h4.plain { margin: 0; font-size: 14px; font-weight: 600 }
          h3.plain-h3 { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.2 }
          p { margin: 0 }
        </style>
        <div class="page" id="cards-bare"><fieldset class="grid"><legend>Map images</legend>${cards()}</fieldset></div>
        <div class="page" id="cards-bare-help"><fieldset class="grid"><legend>Turn timer</legend><div class="cards"><p class="help">How long a turn lasts.</p>${cards()}</div></fieldset></div>
        <div class="page" id="cards-fixed"><fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></div>
        <div class="page" id="cards-fixed-help"><fieldset><legend>Turn timer</legend><div class="column"><p class="help" style="margin-top: 4px">How long a turn lasts.</p>${cards("margin-top: 8px")}</div></fieldset></div>
        <div class="page" id="cards-radiogroup"><div class="column"><span class="name" id="rg-near">Players see</span><div role="radiogroup" aria-labelledby="rg-near" class="cards" data-card-group style="margin-top: 4px"><label class="card"><input type="radio" name="r">Explore</label></div></div></div>
        <div class="page" id="cards-radiogroup-fixed"><div class="column"><span class="name" id="rg-far">Players see</span><div role="radiogroup" aria-labelledby="rg-far" class="cards" data-card-group style="margin-top: 8px"><label class="card"><input type="radio" name="r2">Explore</label></div></div></div>

        <div class="page" id="field-far"><form style="display: grid; gap: 12px"><label for="code-far">Code from the DM's screen</label><input id="code-far"><button type="button">Connect</button></form></div>
        <div class="page" id="field-near"><form style="display: grid; gap: 4px"><label for="code-near">Code from the DM's screen</label><input id="code-near"></form></div>

        <div class="page" id="label-help"><section>${label("Interface size")}<p class="help">The bars, panels and the names on tokens.</p></section></div>
        <div class="page" id="label-switch"><section>${label("Battery")}${switchRow("Low power")}</section></div>
        <div class="page" id="label-tight"><section class="tight">${label("Farther away")}<p class="help">Rows farther off.</p></section></div>
        <div class="page" id="grid-label-far"><div class="column" role="group"><h4 class="label" data-section-label style="padding-bottom: 8px">Saves for 3</h4><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="grid-label-near"><div class="column" role="group"><h4 class="label" data-section-label style="padding-bottom: 4px">Saves for 3</h4><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="note-label-far"><div class="column"><div class="notelabel" data-section-label style="padding-bottom: 8px"><h4 class="label">Saves</h4><span class="summary">Each creature rolls its own, with its own bonus and advantage</span></div><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="note-label-near"><div class="column"><div class="notelabel" data-section-label style="padding-bottom: 4px"><h4 class="label">Saves</h4><span class="summary">Each creature rolls its own, with its own bonus and advantage</span></div><div class="three"><button>Str</button><button>Dex</button><button>Con</button></div></div></div>
        <div class="page" id="fold-label-far"><section>${foldRow("Fog and party vision", "Fog on, party vision on, three light sources")}<div class="column">${switchRow("Fog")}</div></section></div>
        <div class="page" id="fold-label-near"><section class="tight">${foldRow("Fog and party vision", "Fog on, party vision on, three light sources")}<div class="column">${switchRow("Fog")}</div></section></div>

        <div class="page" id="settings-bare"><section>${label("Battery")}${switchRow("Low power")}</section><section id="bare">${label("Map detail")}<fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></section><section>${label("Sounds")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-padded"><section>${label("Battery")}${switchRow("Low power")}</section><section id="padded">${label("Map detail")}<div style="padding: 8px 0"><fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></div></section><section>${label("Sounds")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-mixed"><section>${foldRow("Fog and party vision")}<div class="column">${switchRow("Fog")}${switchRow("Party vision")}</div></section><section>${label("Players", "h4")}${switchRow("Players move")}</section><section>${label("Battery", "h4")}${switchRow("Low power")}</section></div>
        <div class="page" id="settings-padding"><section>${label("Battery", "h4")}${switchRow("Low power")}</section><div class="column" style="padding-top: 16px; border-top: 1px solid #444"><h4 class="label" data-section-label style="padding-bottom: 8px">Saves</h4>${switchRow("Roll for all")}</div><section>${label("Sounds", "h4")}${switchRow("Turn sound")}</section></div>
        <div class="page" id="settings-folds"><section>${foldRow("Fog")}<div class="column">${switchRow("Fog")}</div></section><section>${foldRow("Map detail")}<fieldset><legend>Map images</legend><div class="column">${cards("margin-top: 8px")}</div></fieldset></section><section>${foldRow("Sounds")}${switchRow("Turn sound")}</section></div>

        ${[8, 4].map((gap) => `<ul class="page" id="fu41-c-panel-list-${gap}" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:${gap}px;list-style:none;padding:0">
          <li style="grid-column:1 / -1">${label("In play")}</li><li><button>Dice</button></li><li><button>Journal</button></li>
          <li style="grid-column:1 / -1;padding-top:8px">${label("Prepare")}</li><li><button>Characters</button></li><li><button>Scenes</button></li>
        </ul>`).join("")}
        <ul class="page" id="fu41-c-empty-panel-group" style="display:grid;gap:8px;list-style:none;padding:0"><li>${label("Empty section")}</li><li>${label("Next section")}</li><li><button>Dice</button></li></ul>
        <div class="page" id="heads-off"><div class="column" style="gap: 4px"><h4 class="plain">Changes</h4><p>What changed in the rules.</p></div><div class="column" style="gap: 8px"><h4 class="plain">Credits</h4><p>Who made the art.</p></div></div>
        <div class="page" id="heads-ruled"><div class="column" style="gap: 4px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Monster, CR 17.</p></div><div class="column" style="gap: 8px"><h3 class="plain-h3" style="padding-bottom: 2px; border-bottom: 1px solid #444">Adult Red Dragon</h3><p>Huge Dragon (Chromatic), Chaotic Evil</p></div></div>
        <div class="page" id="heads-plain-h3"><div class="column" style="gap: 4px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Monster, CR 17.</p></div><div class="column" style="gap: 8px"><h3 class="plain-h3">Adult Red Dragon</h3><p>Huge Dragon (Chromatic), Chaotic Evil</p></div></div>
        <div class="page" id="heads-even"><div class="column" style="gap: 4px"><h4 class="plain">Changes</h4><p>What changed in the rules.</p></div><div class="column" style="gap: 4px"><h4 class="plain">Credits</h4><p>Who made the art.</p></div></div>

        <div class="page" id="exempt">
          <section>${label("Sight")}<div data-setting-row class="row" style="flex-wrap: wrap; gap: 8px 12px"><div class="words" style="flex: 1 1 100%"><span class="name">Sight</span><span class="help">Who sees what.</span></div><div role="radiogroup" aria-label="Sight" style="display: flex; gap: 4px"><label><input type="radio" name="s">Party</label><label><input type="radio" name="s">Each</label></div></div></section>
          <div role="menu" style="display: grid"><div role="group" aria-labelledby="menu-draw" style="display: grid"><div id="menu-draw" aria-hidden="true" class="label" style="padding: 8px 12px 4px">Draw</div><button role="menuitem" class="row">Pen</button><button role="menuitem" class="row">Line</button></div></div>
          <div role="group" aria-labelledby="measure-shape" style="display: grid; gap: 4px"><div id="measure-shape" class="label" style="padding-top: 4px">Shape</div><div style="display: flex; gap: 4px"><button>Circle</button><button>Cone</button></div></div>
          <div role="group" aria-label="Crypts" style="display: grid"><span class="label" style="padding: 4px 0">Crypts</span><label for="copy-crypt" class="row" style="padding: 4px 0"><input type="checkbox" id="copy-crypt">Crypt</label></div>
          <div style="display: grid; gap: 12px"><label for="objects" class="row"><input type="checkbox" id="objects">Objects block sight</label></div>
          <div class="column"><h4 class="label" style="padding-block: 8px; border-top: 1px solid #444">1st level</h4><div class="row">Magic missile</div></div>
          <div class="column" style="gap: 12px"><h4 class="label" style="padding-block: 8px">2nd level</h4><div class="row">Hold person</div></div>
          <fieldset><legend>Dice</legend><div class="column"><div class="three" data-card-group style="margin-top: 8px"><label style="position: relative; display: grid; justify-items: center; padding: 8px 4px; border: 1px solid #777"><input type="radio" name="d" style="position: absolute; inset: 0; opacity: 0">Ruby</label></div></div></fieldset>
          <div data-panel-group style="display: grid; border-top: 1px solid #444"><div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px"><h3 style="margin: 0; display: flex; flex: 1 1 auto"><button aria-expanded="true" style="flex: 1; min-height: 48px">Combat</button></h3></div><div class="column" style="padding-top: 4px">${switchRow("Hidden")}</div></div>
          <div data-panel-group style="display: grid; border-top: 1px solid #444"><div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px"><h3 style="margin: 0; display: flex; flex: 1 1 auto"><span style="display: grid; align-content: center; min-height: 48px">Stat block</span></h3><button style="min-height: 44px">Attach a stat block</button></div><div class="column" style="padding-top: 12px"><p>Its stat block.</p></div></div>
          <div class="column" style="gap: 4px"><h3 style="margin: 0; font-size: 16px"><button aria-expanded="true" style="padding: 0; border: none; background: none; color: inherit; font: inherit">Notes</button></h3><p>Its notes.</p></div>
          <div class="column" style="gap: 12px"><h3 style="margin: 0; font-size: 16px"><button aria-expanded="true" style="padding: 0; border: none; background: none; color: inherit; font: inherit">Position</button></h3><p>Where it stands.</p></div>
        </div>

        <div class="flat" id="alone"><section id="alone-root">${label("Show a handout")}<p class="help">Pick an image.</p></section><fieldset class="grid"><legend>Show to</legend>${cards()}</fieldset></div>
        <div class="page" id="inside"><section id="inside-root">${label("Show a handout")}<p class="help">Pick an image.</p></section><fieldset class="grid"><legend>Show to</legend>${cards()}</fieldset></div>`);

        await page.locator("body").evaluate((body) => {
          (body as unknown as { insertAdjacentHTML(where: string, html: string): void }).insertAdjacentHTML("beforeend", `
            <div class="page" id="fu41-c-no-name"><div data-card-group aria-label="Unnamed choices"><button>A choice</button></div></div>
            <div class="page" id="fu41-c-hidden-name"><span id="fu41-hidden" hidden>Hidden choices</span><div data-card-group aria-labelledby="fu41-hidden"><button>A choice</button></div></div>
            <div class="page" id="fu41-c-empty-cards"><span id="fu41-empty-name">Empty choices</span><div data-card-group aria-labelledby="fu41-empty-name"></div></div>
            <div class="page" id="fu41-c-no-content"><h4 data-section-label>Stranded label</h4></div>
            <div class="page" id="hp-line"><div data-hp-line style="display:flex"><span><h4 data-section-label>Hit Points</h4></span><span>21 / 27</span></div></div>
            <div class="page" id="hp-under"><div data-bar-scroll><div data-hp-rows>Damage</div><div><div data-section-label><h4>Hit Points</h4><span data-dead-or-back>Mark dead</span></div></div></div></div>
            <div class="page" id="hp-over"><div data-bar-scroll><div style="display:grid;gap:4px"><div data-section-label><h4>Hit Points</h4><span data-dead-or-back>Mark dead</span></div><div data-hp-rows>Damage</div></div></div></div>
            <div class="page" id="fu41-c-missing-field"><div style="display:grid;grid-template-columns:1fr"><label for="fu41-absent">Missing field</label></div></div>
            <div class="page" id="fu41-c-hidden-field"><div style="display:grid;grid-template-columns:1fr"><label for="fu41-hidden-field">Hidden field</label><input id="fu41-hidden-field" hidden></div></div>
            <div class="page" id="fu41-c-beside-label"><div style="display:flex;align-items:start"><h4 data-section-label>Beside content</h4><p>Wrong direction</p></div></div>
            <div class="page" id="fu41-c-hidden-structures"><div hidden><div data-card-group>No name</div><h4 data-section-label>No content</h4></div><h4 data-section-label hidden>Closed section</h4><div data-section-label><h4><button aria-expanded="false">Folded section</button></h4></div><div hidden>Kept content</div></div>
            <div class="page" id="cards-titled"><h4>Joining</h4><fieldset><legend style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">How new players join</legend><div data-card-group><button>A choice</button></div></fieldset></div>
            <div class="page" id="fu41-c-heading-link"><div class="column" style="gap:4px"><h4 class="plain">Usual heading</h4><p>Usual content.</p></div><div class="column" style="gap:12px"><h4 class="plain"><a href="#credits">Linked heading</a></h4><p>Displaced content.</p></div></div>
            <div class="page" id="fu41-c-heading-column"><div class="column" style="gap:4px"><h4 class="plain">Usual heading</h4><p>Usual content.</p></div><div class="column" style="gap:12px;position:relative"><h4 class="plain">Displaced heading</h4><p>Displaced content.</p><div style="position:absolute;left:220px;top:0"><button>Other column</button></div></div></div>
          `);
        });
        const at = `sp-0 ${scale}`;
        const found = (selector: string) => measureSpacing(page.locator(selector));
        const lines = async (selector: string) => spacingLines(await found(selector), `${at} ${selector}`);
        /** A measured pair by its rule and words, so a case that passes is shown to have been measured. */
        const pair = (findings: SpacingFinding[], rule: SpacingFinding["rule"], name: string, over?: string) => {
          const hit = findings.find((f) => f.rule === rule && f.name.toLowerCase() === name.toLowerCase() && (over === undefined || f.over === over));
          assert.ok(hit, `${at}: no ${rule} pair for "${name}" in ${JSON.stringify(findings)}`);
          return hit;
        };
        const fails = async (selector: string, pattern: RegExp) => {
          const got = await lines(selector);
          assert.ok(got.some((l) => pattern.test(l)), `${at} ${selector} must fail with ${pattern}: ${JSON.stringify(got)}`);
          return got;
        };
        const passes = async (selector: string) => assert.deepEqual(await lines(selector), [], `${at} ${selector} must pass`);

        for (const [id, reason] of [["no-name", "no name found"], ["hidden-name", "its name is hidden"], ["empty-cards", "no shown card"], ["no-content", "no shown content follows"], ["missing-field", "no field found"], ["hidden-field", "its field is hidden"], ["beside-label", "the next shown box is not below it"]]) {
          await fails(`#fu41-c-${id}`, new RegExp(`skipped .*: ${reason}$`));
        }
        // Hidden marked structures have no layout gap. Visible structures with hidden names still fail.
        await passes("#fu41-c-hidden-structures");
        // "Hit Points" beside its numbers heads nothing below. Over its entry it is a label like any other, and under it, it names nothing.
        await passes("#hp-line");
        await fails("#hp-under", /skipped .*: no shown content follows$/);
        await fails("#hp-over", /section label "Hit Points.*" sits 4 px/);
        await fails("#fu41-c-heading-link", /h4 "Linked heading" sits 12 px/);
        await fails("#fu41-c-heading-column", /h4 "Displaced heading" sits 12 px/);

        // Rule 1: a legend is not a grid item, so a fieldset's gap leaves its cards and help on it. Margins under it pass, with a help and without.
        assert.deepEqual(await lines("#cards-bare"), [`${at} #cards-bare: "Map images" sits 0 px over its first card, wants 8`]);
        await fails("#cards-bare-help", /"Turn timer" sits 0 px over its help, wants 4$/);
        await fails("#cards-bare-help", /"Turn timer"'s help sits 4 px over its first card, wants 8$/);
        await passes("#cards-fixed");
        assert.equal(pair(await found("#cards-fixed"), "card-name", "Map images").gap, 8);
        await passes("#cards-fixed-help");
        const helped = await found("#cards-fixed-help");
        assert.deepEqual([pair(helped, "card-name", "Turn timer", "its help").gap, helped.find((f) => f.help)?.gap], [4, 8]);
        // The radio group form, named by aria-labelledby, as Players see.
        await fails("#cards-radiogroup", /"Players see" sits 4 px over its first card, wants 8$/);
        await passes("#cards-radiogroup-fixed");
        pair(await found("#cards-radiogroup-fixed"), "card-name", "Players see");
        // A legend that is only said, under a title that is drawn, has no distance to its cards.
        assert.ok(!(await found("#cards-titled")).some((f) => f.rule === "card-name"));
        await passes("#cards-titled");
        // Rule 1: a field's label first in its one-column grid, as the pairing page's code.
        await fails("#field-far", /label "Code from the DM's screen" sits 12 px over its field, wants 4$/);
        await passes("#field-near");
        pair(await found("#field-near"), "field-label", "Code from the DM's screen");

        await fails("#fu41-c-empty-panel-group", /skipped section-label "Empty section": no shown content follows/);
        await passes("#fu41-c-panel-list-8");
        const panelLabels = await found("#fu41-c-panel-list-8");
        assert.equal(pair(panelLabels, "section-label", "In play").gap, 8);
        assert.equal(pair(panelLabels, "section-label", "Prepare").gap, 8);
        await fails("#fu41-c-panel-list-4", /section label "In play" sits 4 px/);
        await fails("#fu41-c-panel-list-4", /section label "Prepare" sits 4 px/);

        // Rule 2 counts layout boxes: a label 8 over a help and over a switch's row passes, though the switch's words stand 16 under it.
        await passes("#label-help");
        await passes("#label-switch");
        assert.equal(pair(await found("#label-switch"), "section-label", "Battery").gap, 8);
        await fails("#label-tight", /section label "Farther away" sits 4 px over "Rows farther off\.", wants 8$/);
        // Three label rows, each passing at 8 and failing at 4: a grid label's own padding, a note wrapped under its h4, a fold's summary wrapped under its name.
        for (const [shape, words] of [["grid-label", "Saves for 3"], ["note-label", "Saves"], ["fold-label", "Fog and party vision"]] as const) {
          await passes(`#${shape}-far`);
          pair(await found(`#${shape}-far`), "section-label", words);
          await fails(`#${shape}-near`, new RegExp(`section label "${words}" sits 4 px over`));
        }
        const rows = await page.locator("#note-label-far .notelabel, #fold-label-far .foldrow").evaluateAll((els) =>
          els.map((el) => (el as unknown as { getBoundingClientRect(): { height: number } }).getBoundingClientRect().height),
        );
        assert.ok(rows[0]! > 30 * scale && rows[1]! > 50 * scale, `the note and the summary wrap to a line of their own: ${rows.join(", ")}`);

        // Rule 3: a bare choice among switch rows stands its label 8 nearer than the rest, through the scroller from the bare section alone.
        await fails("#bare", /section label "Map detail" stands [\d.]+ px over "Map images", where 2 other settings sections stand [\d.]+$/);
        const bare = pair(await found("#bare"), "settings", "Map detail");
        assert.ok(bare.want - bare.gap > 6, `the bare choice stands about a row's padding nearer: ${JSON.stringify(bare)}`);
        await passes("#padded");
        // A fold's row and a lone label over switch rows in one scroller pass, each held to labels of its own kind (VisionSettings.tsx's Fog and party vision).
        await passes("#settings-mixed");
        const mixed = await found("#settings-mixed");
        for (const words of ["Fog and party vision", "Players", "Battery"]) pair(mixed, "settings", words);
        // A label whose own padding carries the gap stands its words where the others do: rule 3 reads from the heading's words, not its box.
        await passes("#settings-padding");
        const padded = await found("#settings-padding");
        for (const words of ["Battery", "Saves", "Sounds"]) pair(padded, "settings", words);
        await fails("#settings-folds", /section label "Map detail" stands [\d.]+ px over "Map images", where 2 other settings sections stand/);
        // Measured once, however many roots in the scroller match.
        const once = await lines("#settings-bare section");
        assert.deepEqual(once.map((l) => l.replace(/^.*?: /, "")), (await lines("#bare")).map((l) => l.replace(/^.*?: /, "")), "a scroller is measured once per call");

        // Rule 4: two h4s of one look, 4 and 8 over their text.
        await fails("#heads-off", /h4 "Credits" sits 8 px over "Who made the art\.", where 1 other h4 of its look sits 4$/);
        // A ruled heading is a look of its own (D-261030-525): a stat block's ruled title 8 over its line beside a creature header's plain one 4 over its line passes, and two plain ones at 4 and 8 still fail.
        await passes("#heads-ruled");
        assert.equal((await found("#heads-ruled")).filter((f) => f.rule === "headings").length, 2, "both titles are measured");
        await fails("#heads-plain-h3", /h3 "Adult Red Dragon" sits 8 px over "Huge Dragon \(Chromatic\), Chaotic Evil", where 1 other h3 of its look sits 4$/);
        await passes("#heads-even");
        pair(await found("#heads-even"), "headings", "Credits");

        // The exemptions: a SettingRow's name, a menu's group headings, the measure tool's titles, Copy settings' folders, checkbox rows, the spell level h4s, a tile's own label, a group's header with its fold or its action, and headings that hold their disclosure.
        await passes("#exempt");
        const exempt = await found("#exempt");
        pair(exempt, "section-label", "Sight");
        pair(exempt, "card-name", "Dice");
        for (const words of ["Draw", "Shape", "Crypts", "Crypt", "Objects block sight", "1st level", "2nd level", "Ruby", "Combat", "Stat block", "Notes", "Position"]) {
          assert.ok(!exempt.some((f) => f.name === words), `${at}: "${words}" is exempt, and measured: ${JSON.stringify(exempt)}`);
        }

        // A root with no scroller is measured alone. Inside one, the whole scroller is.
        await passes("#alone-root");
        assert.ok(!(await found("#alone-root")).some((f) => f.name === "Show to"), "a root with no scroller reads only itself");
        await fails("#alone", /"Show to" sits 0 px over its first card, wants 8$/);
        await fails("#inside-root", /"Show to" sits 0 px over its first card, wants 8$/);
      }
    } finally {
      await page.close();
    }
  });
}

/** pl3-a: the room, which each file builds first. */
export function roomTest(): void {
  test("pl3-a. a room built by ops: Pat playing Thorn in a fight on his turn, four traps that fill every pane section, the attach set, and walls with a door", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    run.dmLink = link;
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext) });
    run.patId = await join(patContext, "Pat", "#30a46c");
    patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(patContext) });

    const { ids } = run;
    const tok = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { bounds: BOUNDS, fogEnabled: false } });
    await ops.send({ t: "character.create", character: { id: ids.thornChar, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor({ passivePerception: 16 }) } });
    await ops.send(tok(ids.thorn, { kind: "pc", name: "Thorn", x: 5, y: 5, disposition: "ally", actor: { ref: ids.thornChar } }));
    await ops.send(tok(ids.horse, { kind: "npc", name: "Warhorse", size: "large", x: 6, y: 5, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor({ speeds: { walk: 60 } }) } }));
    await ops.send(tok(ids.torch, { kind: "object", name: "Torch", size: "tiny", x: 4.5, y: 6, disposition: "neutral", actor: { inline: actor({ hp: { cur: 1, max: 1, temp: 0 } }) } }));
    await ops.send(tok(ids.kobold, { kind: "monster", name: "Kobold", size: "small", x: 4, y: 4, disposition: "hostile", actor: { inline: actor({ hp: { cur: 5, max: 5, temp: 0 } }) } }));
    await ops.send({ t: "actor.effect.add", target: { tokenId: ids.kobold }, effect: { id: uuidv7(), key: "grappled" } });
    await ops.send(tok(ids.cart, { kind: "object", name: "Cart", size: "large", x: 3, y: 7, disposition: "neutral", actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 0 } }) } }));
    await ops.send(tok(ids.goblin, { kind: "monster", name: "Goblin", x: 9, y: 3, disposition: "hostile", actor: { inline: actor() } }));
    await ops.send(tok(ids.lantern, { kind: "object", name: "Lantern", size: "tiny", x: 9.5, y: 3.5, disposition: "neutral", actor: { inline: actor({ hp: { cur: 1, max: 1, temp: 0 } }) } }));
    await ops.send(tok(ids.prisoner, { kind: "npc", name: "Prisoner", x: 10, y: 3, disposition: "neutral", actor: { inline: actor({ hp: { cur: 4, max: 4, temp: 0 } }) } }));
    await ops.send({ t: "actor.effect.add", target: { tokenId: ids.prisoner }, effect: { id: uuidv7(), key: "grappled" } });
    await ops.send({ t: "token.attach", tokenId: ids.lantern, to: ids.goblin, kind: "carry", x: 9.5, y: 3.5, elevation: 0 });
    await ops.send({ t: "token.attach", tokenId: ids.prisoner, to: ids.goblin, kind: "drag", x: 10, y: 3, elevation: 0 });
    await ops.send(tok(ids.boss, { kind: "monster", name: "Goblin Boss of the Sunless Citadel", x: 15, y: 11, disposition: "hostile", actor: { inline: actor() } }));
    await ops.send(tok(ids.mule, { kind: "npc", name: "Pack mule", x: 8, y: 8, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor() } }));

    // Walls and a door at x 13, for the door trap and the walk the wall stops.
    const edges: { key: string; feature: unknown }[] = [];
    for (let y = 8; y <= 12; y++) if (y !== 10) edges.push({ key: `13,${y},w`, feature: { kind: "wall" } });
    edges.push({ key: "13,10,w", feature: { kind: "door", state: "closed", secret: false, discovered: false } });
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges });

    // The Hidden Pit as the Trap tool starts it from its preset: a 10-foot pit under ground at 0.
    const pit = trapPreset("hidden-pit", "1-4");
    assert.ok(pit, "the Hidden Pit preset");
    await ops.send({ t: "trap.create", trap: { id: run.traps.pit, sceneId: run.sceneId, name: pit.name, zone: { cells: [{ x: 10, y: 6, w: 2, h: 2 }] }, rig: { ...pit.rig, hits: "trigger", pit: { floor: -(pit.pitDepth ?? 10) } } } });
    await ops.send({
      t: "trap.create",
      trap: {
        id: run.traps.needle,
        sceneId: run.sceneId,
        name: "Poisoned Needle Gauntlet of the Sunless Citadel",
        found: true,
        zone: {
          cells: [
            { x: 14, y: 2, w: 3, h: 1 },
            { x: 16, y: 3, w: 1, h: 2 },
          ],
        },
        rig: {
          on: ["enter", "leave", "turnStart", "turnEnd"],
          who: "party",
          minSize: "small",
          floor: true,
          resets: "nextTurn",
          usesLeft: NEEDLE_USES,
          stops: false,
          foundOnSpring: true,
          hits: { area: { shape: "cone", size: 15, origin: { x: 14, y: 2, z: 0 }, yaw: 90, includeOrigin: false } },
          save: { ability: "con", dc: 15, onPass: "none" },
          damage: [
            { formula: "2d10", type: "poison" },
            { formula: "1d6+2", type: "piercing" },
            { formula: "1d4", type: "necrotic" },
          ],
          conditions: ["poisoned", "blinded", "restrained"],
          lasts: { mode: "rounds", rounds: 3 },
          message: "A spray of needles hisses out of the wall and a sickly green mist rolls over the floor!",
          sound: "hiss",
          actions: [{ door: { edge: "13,10,w" }, state: "locked" }, { show: { tokenId: ids.boss } }],
          find: [
            { ability: "wis", skill: "perception", dc: 10, what: "the tiny holes along the wall's mortar" },
            { ability: "int", skill: "investigation", dc: 15, what: "the pressure plate" },
          ],
          notice: true,
          disarm: { text: "Wedging an iron spike under the plate, or plugging every hole with wax", check: { ability: "dex", skill: "sleight-of-hand", dc: 15 } },
          note: "The needles are coated with purple worm poison diluted by age. A creature that fails by 5 or more also drops whatever it holds.",
        },
      },
    });
    await ops.send({
      t: "trap.create",
      trap: {
        id: run.traps.door,
        sceneId: run.sceneId,
        name: "Scything Door",
        zone: { door: { edge: "13,10,w" } },
        rig: { on: [], who: "any", floor: false, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", save: { ability: "dex", dc: 13, onPass: "half" }, damage: [{ formula: "2d8", type: "slashing" }], actions: [], find: [{ ability: "int", skill: "investigation", dc: 13 }], notice: false },
      },
    });
    await ops.send({
      t: "trap.create",
      trap: {
        id: run.traps.wire,
        sceneId: run.sceneId,
        name: "Trip Wire",
        found: true,
        zone: { wire: { a: [14, 7], b: [18, 7] } },
        rig: { on: [], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", conditions: ["prone"], message: "You trip over a wire.", sound: "click", actions: [], find: [{ ability: "wis", skill: "perception", dc: 12 }], notice: false },
      },
    });
    await restartFight();
    await waitFor("the four traps on the DM's copy", () => Object.keys(dmSocket.state?.traps ?? {}).length === 4 || null);
  });
}

const FL7 = { monster: uuidv7(), token: uuidv7(), companion: uuidv7(), block: uuidv7(), dragon: uuidv7() };
const FL7_MONSTER_AT = { x: 1, y: 2 };
const FL7_COMPANION_AT = { x: 2, y: 2 };
const FL7_DRAGON_AT = { x: 1, y: 8 };
const FL7_STATS = {
  abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 14, cha: 10 },
  saves: ["dex", "con"],
  skills: { athletics: "prof", "animal-handling": "prof", "sleight-of-hand": "expert", perception: "expert" },
  jack: true,
  adjust: { allSaves: 1 },
  defenses: {},
  rolls: [],
};
const FL7_BLOCK = {
  size: "medium", type: "Humanoid", alignment: "Neutral", ac: 12, initiative: 0,
  hp: { average: 30, formula: "4d8 + 12" }, speed: "30 ft.",
  abilities: { str: { score: 10, save: 2 }, dex: { score: 10, save: 0 }, con: { score: 10, save: 2 }, int: { score: 10, save: 0 }, wis: { score: 10, save: 0 }, cha: { score: 10, save: 0 } },
  skills: "Animal Handling +2, Sleight of Hand +4, Perception +0",
  vulnerabilities: "", resistances: "", immunities: "", gear: "", senses: "", passivePerception: 10, languages: "Common", cr: "1", xp: 200,
  traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [],
};
/** Panel.tsx GROUP_ROW and Roller.tsx LAST_LINE_PX, in CSS px before the interface size. */
const FL7_GROUP_ROW = 48;
const FL7_LAST_LINE = 44;

/**
 * A screen with marks: `aligned` (the root unless given) measured by the
 * sweep, each mark the border it should be and adding no height, and at
 * least one mark in sight unless `optional`, as a folded line whose marked
 * parts are past its cut is.
 */
async function proficiencyScreen(sweep: Sweep, page: Page, screen: string, root: Locator, aligned: Locator = root, optional = false): Promise<void> {
  await root.locator('[data-proficiency-level="prof"], [data-proficiency-level="expert"]').first().waitFor({ state: "attached" });
  await root.first().evaluate(async (node) => {
    await (node as unknown as { ownerDocument: { fonts: { ready: Promise<unknown> } } }).ownerDocument.fonts.ready;
  });
  await sweep.measure(page, `fl7-${screen}`, aligned);
  await sweep.add(page, `fl7-${screen}`, await proficiencyLines(root, `${sweep.at} fl7-${screen}`, !optional));
  await sweep.add(page, `fl7-${screen}`, await proficiencyHeightLines(root, `${sweep.at} fl7-${screen}`, !optional));
}

/**
 * A text surface that is not a roll (D-261030-539): `root` is measured by
 * the sweep and holds no frame, no tint and no unseen proficiency picture,
 * and no line that lists proficiencies, which FL-15 took out (D-261030-588).
 */
async function noMarks(sweep: Sweep, page: Page, screen: string, root: Locator, aligned: Locator = root): Promise<void> {
  await root.first().waitFor();
  await sweep.measure(page, `fl13-${screen}`, aligned);
  assert.equal(await root.locator("[data-proficiency-mark], [data-proficiency-label], [data-proficiency-marker]").count(), 0, `fl13: ${sweep.at} ${screen} holds a proficiency mark`);
  assert.equal(await root.locator("p").filter({ hasText: /^\s*(Proficiencies|Expertise)\b/ }).count(), 0, `fl15: ${sweep.at} ${screen} lists proficiencies in a line`);
}

/**
 * FL-15 (D-261030-588): the first six-ability grid in `root` outlines the
 * boxes of `want`, such as ["DEX", "WIS"], and no others, and every
 * outline in `root` is the one saveOutlineLines checks, by its style and
 * by its pixels.
 */
async function saveOutlines(sweep: Sweep, page: Page, screen: string, root: Locator, want: readonly string[]): Promise<void> {
  const grid = root.locator("[data-ability-grid]").first();
  await grid.waitFor();
  // A rolling grid's boxes carry the abbreviation in a data-marked span, a text grid's in a dt (docs/design/design-v1-stat-block-rolls.md 3.1).
  const outlined = (await grid.locator(":scope > [data-save-proficient] :is(dt, [data-ability-abbr])").allTextContents()).map((t) => t.trim().toUpperCase());
  assert.deepEqual(outlined, want, `fl15: ${sweep.at} ${screen} outlines the boxes of its proficient saves`);
  await sweep.add(page, `fl15-${screen}`, await saveOutlineLines(page, root, `${sweep.at} fl15-${screen}`, want.length > 0));
}

/**
 * A roll as components/ProficiencyMark.tsx draws it in text, for the helper
 * checks: a unit framing a marked name and its `tail` (a bonus, a comma).
 * `style` adds to the unit's style, `title` replaces the label's tooltip.
 */
function markedUnit(level: "prof" | "expert", words: string, spoil: { tail?: string; style?: string; title?: string } = {}): string {
  const word = level === "expert" ? "Expertise" : "Proficient";
  const lines = `text-box:trim-both cap alphabetic;padding:0.05em 0 0.214em;border-radius:3px;box-shadow:0 0 0 1px currentColor;box-decoration-break:clone${level === "expert" ? ";background-color:color-mix(in srgb, currentColor 16%, transparent)" : ""}`;
  return `<span data-proficiency-mark="${level}" data-proficiency-form="unit" style="${lines};${spoil.style ?? ""}">${markedLabel(level, words, spoil.title ?? word)}${spoil.tail ?? ""}</span>`;
}

/**
 * The app's own Inter for the helper checks' pages, which are not the app's
 * and so do not load it: a frame's padding is set to clear Inter's marks,
 * and the system's sans-serif differs on each platform.
 */
const INTER_FACE = `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${readFileSync(path.join(ROOT, "public", INTER_FILES.roman)).toString("base64")}) format("woff2");font-weight:100 900}</style>`;

/** A marked name with no mark of its own, as a unit or a button around it draws it. */
function markedLabel(level: "prof" | "expert", words: string, title = level === "expert" ? "Expertise" : "Proficient"): string {
  const word = level === "expert" ? "Expertise" : "Proficient";
  return `<span data-proficiency-label data-proficiency-level="${level}" title="${title}">${words}<span data-proficiency-marker="${level}" role="img" aria-label="${word}"></span></span>`;
}

/** The test name `words` names in `root` carries `level`: its tooltip and its picture's name say it, and neither has neither. */
async function proficiencyLevel(root: Locator, words: RegExp, level: "none" | "prof" | "expert"): Promise<void> {
  const label = root.locator("[data-proficiency-label]").filter({ hasText: words }).first();
  await label.waitFor();
  await waitFor(`fl7: ${words} resolves to ${level}`, async () => (await label.getAttribute("data-proficiency-level")) === level || null);
  const word = level === "prof" ? "Proficient" : level === "expert" ? "Expertise" : null;
  assert.equal(await label.getAttribute("title"), word, `fl7: ${words} has its tooltip`);
  assert.equal(await label.getByRole("img").count(), word ? 1 : 0, `fl7: ${words} names its level for a screen reader`);
  if (word) assert.equal(await label.getByRole("img").getAttribute("aria-label"), word);
}

/** The number of columns a grid lays out. */
async function gridColumns(grid: Locator): Promise<number> {
  return grid.evaluate((node) => (node as unknown as { ownerDocument: { defaultView: { getComputedStyle(n: unknown): { gridTemplateColumns: string } } } }).ownerDocument.defaultView.getComputedStyle(node).gridTemplateColumns.split(" ").length);
}

/** A box's height in CSS px before the interface size. */
async function heightOf(node: Locator): Promise<number> {
  return node.evaluate((el) => {
    const e = el as unknown as { currentCSSZoom?: number; getBoundingClientRect(): { height: number } };
    return e.getBoundingClientRect().height / (e.currentCSSZoom ?? 1);
  });
}

async function unfoldProficiencyOptions(host: Locator): Promise<Locator> {
  const options = host.locator("[data-roll-options]");
  // The options load after the panel. Folded lines can already hold some of the same names.
  for (const name of ["Saves and checks", "Skills"]) {
    await foldLine(options, name).waitFor();
    await openGroup(options, name);
  }
  return options;
}

/**
 * The Dice panel's options for one creature, open and folded: every save
 * and skill button carries its level, the saves stay three across, a
 * folded group says a few of its rolls in plain words, and for the PC the
 * sticky line keeps its 44 px with the result's label marked.
 */
async function proficiencyOptions(sweep: Sweep, page: Page, host: Locator, kind: "pc" | "monster" | "companion", shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  const options = await unfoldProficiencyOptions(host);
  await proficiencyLevel(options, /^Animal Handling$/, "prof");
  await proficiencyLevel(options, /^Sleight of Hand$/, "expert");
  await proficiencyLevel(options, /^Perception$/, kind === "pc" ? "expert" : "none");
  await proficiencyLevel(options, /^STR$/, kind === "pc" ? "none" : "prof");
  await proficiencyLevel(options, /^DEX$/, kind === "pc" ? "prof" : "none");
  assert.equal(await options.locator("[data-proficiency-label]").count(), 24, "fl7: six saves and eighteen skills, no plain check");
  const saves = options.getByRole("group", { name: "Saves", exact: true }).locator(":scope > div").last();
  assert.equal(await gridColumns(saves), 3, `fl7: ${sweep.at} the saves stay three across`);
  const dexterity = options.getByRole("button", { name: /^DEX [^,]*, Dexterity save/ }).first();
  assert.match((await dexterity.getAttribute("aria-label")) ?? "", kind === "pc" ? /^DEX [^,]*, Dexterity save, proficient/ : /^DEX [^,]*, Dexterity save(?!, proficient)/, "fl7: the button's name says its level");
  await proficiencyScreen(sweep, page, `${kind}-dice`, options);
  if (kind !== "companion") {
    await options.getByRole("button", { name: "Saves and checks", exact: true }).evaluate((node) => (node as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "start" }));
    await shot(page, `${kind}-options-open`);
  }
  for (const [name, screen] of [["Saves and checks", "saves"], ["Skills", "skills"]] as const) {
    const fold = foldLine(options, name);
    await fold.click();
    assert.equal(await fold.getAttribute("aria-expanded"), "false", `fl7: ${name} folds`);
    assert.notEqual(await foldValue(fold), "", `fl7: folded ${name} says what it holds`);
    // The levels show once it is open: its line names a few rolls and draws nothing on them.
    assert.equal(await fold.locator("[data-proficiency-label], [data-proficiency-mark]").count(), 0, `fl18: ${sweep.at} folded ${name} marks a name`);
    await sweep.measure(page, `fl18-${kind}-${screen}-folded`, fold);
    if (kind !== "companion") {
      await fold.scrollIntoViewIfNeeded();
      await shot(page, `${kind}-${screen}-folded`);
    }
    await fold.click();
  }
  if (kind === "pc") {
    const skill = options.getByRole("button", { name: /^Sleight of Hand [^,]*, Sleight of Hand check, expertise/ }).first();
    await skill.click();
    const last = host.locator("[data-dice-last]");
    await proficiencyLevel(last, /^Sleight of Hand check$/, "expert");
    const line = last.locator(":scope > div").first();
    assert.ok(Math.abs((await heightOf(line)) - FL7_LAST_LINE) <= 1, `fl7: ${sweep.at} the sticky line keeps ${FL7_LAST_LINE} px`);
    await proficiencyScreen(sweep, page, "sticky-result", last);
    await shot(page, "pc-sticky-result");
  }
}

async function proficiencyToken(sweep: Sweep, page: Page, name: string, at: { x: number; y: number }, screen: string, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  // Expanding the previous bar pans the map. Closing it keeps that pan, which can leave the next token under the header.
  await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
  const bar = await selectToken(page, name, at);
  assert.ok(bar, `fl7: ${name}'s token bar opens`);
  await expandBar(bar);
  const more = bar.getByRole("button", { name: "More stats", exact: true });
  if (await visible(more)) await more.click();
  await noMarks(sweep, page, `${screen}-summary`, bar.locator("[data-saves]"));
  if (screen === "dragon") {
    await sweep.measure(page, "fl7-dragon-bar", bar);
    if (sweep.at.endsWith("390x844-1")) {
      const tops = await bar.locator("[data-saves] [data-saves-part] > span").evaluateAll((labels) => labels.map((el) => Math.round((el as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
      assert.equal(tops.length, 7, "fl7: the dragon bar holds the heading and six saves");
      // A line, not a stop, so one run lists every surface out of place.
      if (Math.max(...tops) - Math.min(...tops) > 2) await sweep.add(page, "fl7-dragon-bar", [`${sweep.at} fl7-dragon-bar: the dragon's heading and saves wrap at 390x844: ${JSON.stringify(tops)}`]);
    }
    await shot(page, "dragon-bar");
  }
  const panel = await openPanel(page, "Token");
  await openStatBlock(panel);
  const grid = panel.locator("[data-ability-grid]").first();
  await grid.waitFor();
  assert.equal(await gridColumns(grid), 3, `fl7: ${sweep.at} the ability grid stays three across`);
  await noMarks(sweep, page, `${screen}-block`, panel);
  // FL-15 (D-261030-588): the block outlines its proficient saves' boxes, and its Skills line, as printed, shows the rest.
  await saveOutlines(sweep, page, `${screen}-block`, panel, screen === "dragon" ? ["DEX", "WIS"] : ["STR", "CON"]);
  if (screen === "dragon") {
    await panel.locator("p").filter({ hasText: /^Skills Perception \+11, Stealth \+5$/ }).waitFor();
    await panel.locator("[data-ability-grid]").first().scrollIntoViewIfNeeded();
    await shot(page, "dragon-block");
  }
}

/** Requests, answers and chips: a question for one creature marks its test, and an answer's line keeps its words. */
async function proficiencyRequests(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(pat);
  await escapeAll(pat);
  await closeSheets(page);
  await escapeAll(page);
  const id = uuidv7();
  await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "wis", skill: "perception" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
  try {
    const card = await playerRequestCard(pat);
    assert.ok(card, "fl7: the player's request is reachable from its card or summary");
    await card.getByText("The DM asks for a Wisdom (Perception) check, DC 14.", { exact: true }).waitFor();
    await proficiencyLevel(card, /^Wisdom \(Perception\)$/, "expert");
    await proficiencyScreen(sweep, pat, "player-request", card);
    await shot(pat, "player-request");
    const title = /^Roll request: WIS \(Perception\) check/;
    let dmCard = await alertCard(page, title);
    assert.ok(dmCard, "fl7: the DM request is reachable from its card or summary");
    const toggle = dmCard.locator("button[aria-expanded]").first();
    assert.match((await toggle.textContent()) ?? "", /^WIS \(Perception\) check, DC 14/, "fl7: the desk's title keeps its words");
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      const opened = await dmCard.elementHandle();
      await toggle.click();
      let last = "";
      let still = 0;
      await waitFor("fl7: the expanded DM request holds still or moves into Alerts", async () => {
        const box = JSON.stringify(await opened?.boundingBox().catch(() => null));
        still = box === last ? still + 1 : 0;
        last = box;
        return still >= 2 ? true : null;
      }, SHOWS_MS);
      await opened?.dispose();
      dmCard = await alertCard(page, title);
      assert.ok(dmCard, "fl7: the expanded DM request stays reachable");
    }
    await proficiencyLevel(dmCard, /^WIS \(Perception\)$/, "expert");
    // The rows under the title keep a 2 px offset from before FL-7 (the name and its line beside Roll and the marks), so the sweep measures the title FL-7 marks.
    await proficiencyScreen(sweep, page, "dm-request", dmCard, toggle);
    // Thorn still waits: the DM's Roll for him, its menu over the card, marks and all.
    await rollMenuScreen(sweep, page, "dpf1-menu-dm-request", dmCard.getByRole("button", { name: /^Roll .+ for Thorn/ }).first(), /^Roll options for Roll .+ for Thorn/, dmCard, () => alertCard(page, title));
    await patOps.send({ t: "roll.dice", tag: uuidv7(), rollId: id, target: { characterId: run.ids.thornChar } });
    await waitFor("fl7: the player's rolled answer", () => dmSocket.state?.rolls[id]?.targets[0]?.dice);
    await dmCard.getByText(/^rolled \d+ \(/).waitFor();
    await sweep.measure(page, "fl7-dm-answer", toggle);
    await shot(page, "dm-request-answered");
    const fold = card.getByRole("button", { name: "Done, fold it into a chip", exact: true });
    if (await visible(fold)) await fold.click();
    const chip = pat.getByRole("button", { name: /^WIS \(Perception\), expertise check: rolled/ }).filter({ visible: true }).first();
    await chip.waitFor();
    await proficiencyLevel(chip, /^WIS \(Perception\)$/, "expert");
    await proficiencyScreen(sweep, pat, "player-chip", chip);
    await shot(pat, "player-chip");
  } finally {
    await ops.send({ t: "roll.close", rollIds: [id] });
  }
  const choiceId = uuidv7();
  await ops.send({ t: "roll.ask", request: { id: choiceId, test: { kind: "check", choices: [{ ability: "wis", skill: "perception" }, { ability: "wis", skill: "animal-handling" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
  try {
    const card = await playerRequestCard(pat);
    assert.ok(card, "fl7: the player's choices are reachable from their card or summary");
    await proficiencyLevel(card, /^Wisdom \(Perception\)$/, "expert");
    await proficiencyLevel(card, /^Wisdom \(Animal Handling\)$/, "prof");
    await card.getByRole("radio", { name: /^Wisdom \(Perception\) [+−-]\d+, expertise$/ }).waitFor();
    await proficiencyScreen(sweep, pat, "player-choices", card);
    await shot(pat, "player-choices");
  } finally {
    await ops.send({ t: "roll.close", rollIds: [choiceId] });
  }
}

/** A toast, Recent rolls and the Log keep their words, a toast of several rolls its one line, and mark the label they name. */
async function proficiencyResults(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await openPanel(page, "Token");
  const roll = { formula: "1d20+8", label: "Perception check", creature: { characterId: run.ids.thornChar } };
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [roll] });
  // A natural 20 or 1 adds its verdict after the words, for a screen reader.
  const toast = page.locator("[data-toast]").filter({ hasText: /for Thorn, Perception check\./ }).filter({ visible: true }).last();
  await noMarks(sweep, page, "toast", toast);
  await shot(page, "toast-one-roll");
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [roll, roll] });
  const several = page.locator("[data-toast]").filter({ hasText: /rolled 2 Perception checks\./ }).filter({ visible: true }).last();
  assert.match((await several.textContent()) ?? "", /^[^\n]*rolled 2 Perception checks\.( Natural (20|1)\.)?$/, "fl7: the toast's words, no line per roll");
  const lines = await several.evaluate((node) => {
    const range = (node as unknown as { ownerDocument: { createRange(): { selectNodeContents(n: unknown): void; getClientRects(): ArrayLike<{ top: number; width: number }> } } }).ownerDocument.createRange();
    range.selectNodeContents(node);
    return new Set(Array.from(range.getClientRects()).filter((r) => r.width > 1).map((r) => Math.round(r.top))).size;
  });
  if (lines === 1) assert.ok(Math.abs((await heightOf(several)) - 44) <= 1, `fl7: ${sweep.at} a toast of several rolls stays one 44 px row`);
  await noMarks(sweep, page, "toast-several", several);
  await shot(page, "toast-several-rolls");
  const dice = await openDice(page);
  const recent = dice.locator("[data-dice-recent]");
  const recentFold = foldLine(recent, "Recent rolls");
  await recentFold.waitFor();
  if ((await recentFold.getAttribute("aria-expanded")) !== "true") await recentFold.click();
  await proficiencyLevel(recent, /^Perception check$/, "expert");
  await proficiencyScreen(sweep, page, "recent", recent);
  await recent.scrollIntoViewIfNeeded();
  await shot(page, "recent-rolls");
  await recentFold.click();
  const row = await heightOf(recentFold);
  assert.ok(Math.abs(row - FL7_GROUP_ROW) <= 1, `fl7: ${sweep.at} folded Recent rolls keeps its ${FL7_GROUP_ROW} px row: ${row.toFixed(1)}`);
  await sweep.measure(page, "fl7-recent-folded", recent);
  await shot(page, "recent-rolls-folded");
  const log = await openPanel(page, "Chat");
  // The Log's own controls are measured by fe-source.e2e.ts src-10, so the sweep measures the lines that name the roll.
  const rolled = log.locator("li").filter({ hasText: /Perception check/ });
  await rolled.first().waitFor();
  await noMarks(sweep, page, "log", log, rolled);
  await shot(page, "log");
  // The toasts stand over the map, where the group save's taps go next. A toast that will not close fails here, not at the test's timeout.
  await dismissToasts(page);
  assert.equal(await page.locator("[data-toast]").filter({ visible: true }).count(), 0, `fl7: ${sweep.at} toasts still over the map`);
}

async function proficiencyGroup(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  const bar = await selectToken(page, "FL7 Monster", FL7_MONSTER_AT);
  assert.ok(bar, "fl7: group selection starts at the monster");
  await multiSelect(bar);
  await tapCell(page, BOUNDS, FL7_COMPANION_AT);
  const group = page.locator('[role="dialog"][data-bar-mode]').filter({ hasText: /2 selected/ }).first();
  await group.waitFor();
  await (await barControl(group, "Roll")).click();
  const host = await openDice(page);
  await host.getByRole("button", { name: "Set up a group save…", exact: true }).click();
  await host.getByRole("combobox", { name: "Ability", exact: true }).selectOption("str");
  // Each row's name carries its creature's Strength save: the page names the save once for all of them (D-261029-415).
  await proficiencyLevel(host, /^FL7 Monster$/, "prof");
  await proficiencyLevel(host, /^FL7 Companion$/, "prof");
  await proficiencyScreen(sweep, page, "group-setup", host);
  await host.locator("[data-proficiency-label]").filter({ hasText: /^FL7 Monster$/ }).first().scrollIntoViewIfNeeded();
  await shot(page, "group-save");
  const rolled = () => (dmSocket.state?.log ?? []).filter((entry) => entry.data?.type === "dice" && entry.data.rolls.some((roll) => roll.tokenId === FL7.token)).length;
  const before = rolled();
  const start = host.getByRole("button", { name: /^Roll \d+ saves?( and ask \d+ players?)?$|^Ask \d+ players?$/ }).first();
  // The monster rolls on the server, so the page's Roll has a menu, with the batch help.
  await rollMenuScreen(sweep, page, "dpf1-menu-group-page", start, /^Roll options for Roll \d+ saves?/, host);
  await start.click();
  await waitFor("fl7: the group's server result lands", () => rolled() > before || null);
  await proficiencyScreen(sweep, page, "group-results", host);
  await shot(page, "group-save-rolled");
  await discardSave(host);
  const requests = Object.keys(dmSocket.state?.rolls ?? {});
  if (requests.length) await ops.send({ t: "roll.close", rollIds: requests });
  await closeSheets(page);
  const none = page.getByRole("button", { name: "Deselect all" }).first();
  if (await visible(none)) await none.click();
  const done = page.getByRole("button", { name: "Done", exact: true }).first();
  if (await visible(done)) await done.click();
}

async function proficiencyEncounter(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  const concentration = uuidv7();
  await ops.send({ t: "actor.effect.add", target: { tokenId: FL7.token }, effect: { id: concentration, key: "concentrating", spell: "Hex" } });
  await ops.send({ t: "actor.hp", target: { tokenId: FL7.token }, change: { kind: "damage", amount: 1 } });
  const card = await alertCard(page, "Concentration save for FL7 Monster");
  assert.ok(card, "fl7: concentration card is reachable");
  await proficiencyLevel(card, /^Concentration save$/, "prof");
  await proficiencyScreen(sweep, page, "concentration", card);
  await shot(page, "concentration");
  await rollMenuScreen(sweep, page, "dpf1-menu-concentration", card.getByRole("button", { name: /^Roll [+−-]\d+/ }).first(), /^Roll options for Concentration save for FL7 Monster$/, card, () => alertCard(page, "Concentration save for FL7 Monster"));
  await card.getByRole("button", { name: "Passed", exact: true }).click();
  await ops.send({ t: "actor.effect.remove", target: { tokenId: FL7.token }, effectId: concentration });
  await escapeAll(page);
  await ops.send({ t: "encounter.end" });
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: FL7.token, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
  await ops.send({ t: "encounter.next" });
  const effectId = uuidv7();
  await ops.send({ t: "actor.effect.add", target: { tokenId: FL7.token }, effect: { id: effectId, key: "frightened", save: { ability: "str", dc: 14 } } });
  await ops.send({ t: "encounter.next" });
  const waiting = page.locator('[data-alert-id^="saveEnds:"]').first();
  await waiting.waitFor({ state: "attached" });
  const title = await waiting.getAttribute("aria-label");
  assert.ok(title, "fl7: save-ends card names its save");
  const ends = await alertCard(page, title);
  assert.ok(ends, "fl7: save-ends card is reachable");
  // The save carries the mark, never its DC (FL7-R1-13).
  await proficiencyLevel(ends, /^Strength save$/, "prof");
  await proficiencyScreen(sweep, page, "save-ends", ends);
  await shot(page, "save-ends");
  await rollMenuScreen(sweep, page, "dpf1-menu-save-ends", ends.getByRole("button", { name: /^Roll [+−-]\d+/ }).first(), /^Roll options for Strength save.* for FL7 Monster$/, ends, () => alertCard(page, title));
  await ops.send({ t: "actor.effect.remove", target: { tokenId: FL7.token }, effectId });
  await ops.send({ t: "actor.hp", target: { tokenId: FL7.token }, change: { kind: "heal", amount: 1 } });
  await restartFight();
}

/**
 * The FL-7 rework's sizes (D-261030-437, 438 and 527): the alignment sizes, each
 * at 100% and 130%. The app has one theme, a dark one (globals.css), so
 * there is no second scheme to run. The phones are shot.
 */
const FL7_SIZES = ["1440x900", "390x844", "320x568"];

/** FL-7 has its own matrix so every surface it marks is measured, and shot on a phone. */
export function proficiencyTests(): void {
  test("fl12-helper. taking marks off finds one that adds height or cuts words, and puts it back", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of SCALES) {
        await page.setContent(`<div id="root" style="width:180px;font:14px/20px sans-serif;zoom:${scale}">
          ${markedUnit("prof", "Save", { tail: " +5" })}
          ${markedUnit("expert", "Skill", { tail: " +7" })}
        </div><div id="cut" style="font:14px/20px sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;zoom:${scale}">${markedUnit("prof", "Perception", { style: "padding-inline:2px" })}</div><div id="empty"></div>`);
        const root = page.locator("#root");
        assert.deepEqual(await proficiencyHeightLines(root, "fl12-height"), [], "a frame on the line adds no row");
        // A mark that takes room, as a padded inline-block would, adds height. Taking it off must find that.
        await root.locator("[data-proficiency-mark]").first().evaluate((node) => {
          (node as unknown as { style: { cssText: string } }).style.cssText += ";display:inline-block;padding:6px";
        });
        assert.match((await proficiencyHeightLines(root, "fl12-height")).join("\n"), /change its height/, "a mark that adds height fails");
        assert.match(await root.locator("[data-proficiency-mark]").first().evaluate((node) => (node as unknown as { style: { cssText: string } }).style.cssText), /padding: 6px/, "the mark is put back after the check");
        // A box just wide enough for the words alone cuts them with "…" once a padding not taken back widens them.
        const cut = page.locator("#cut");
        const bare = await cut.locator("[data-proficiency-label]").evaluate((node) => {
          const label = node as unknown as { firstChild: unknown; ownerDocument: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): { width: number } } } };
          const range = label.ownerDocument.createRange();
          range.selectNodeContents(label.firstChild);
          return range.getBoundingClientRect().width;
        });
        await cut.evaluate((node, width) => {
          (node as unknown as { style: { width: string } }).style.width = `${width + 1}px`;
        }, bare / scale);
        assert.match((await proficiencyHeightLines(cut, "fl12-height")).join("\n"), /cut its words/, "a mark that pushes words past an ellipsis fails");
        assert.match((await proficiencyHeightLines(page.locator("#empty"), "fl12-height")).join("\n"), /no visible/, "empty coverage cannot pass");
      }
    } finally {
      await page.close();
    }
  });
  test("fl12-helper. the frame check rejects a wrong or colored line, a missing name or frame, one cut or crowding a character, its words or a neighbor, but not one out of view", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent(`${INTER_FACE}<div style="font:14px/1.4 Inter;color:#eee;background:#222;padding:8px">
        <p id="good">Rolls: ${markedUnit("prof", "Perception", { tail: " +5," })} and ${markedUnit("expert", "Sleight of Hand")} today</p>
        <div id="frame" style="width:120px;height:24px;overflow:hidden;display:flex;align-items:center;line-height:1.2"><span data-proficiency-mark="expert" data-proficiency-form="frame" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 4px;border-radius:6px;box-shadow:inset 0 0 0 1px currentColor;outline:1px solid currentColor;outline-offset:-3px">${markedLabel("expert", "Sleight of Hand check")}</span></div>
        <button id="box" data-proficiency-mark="expert" data-proficiency-form="box" style="color:#eee;background:#333;border:1px solid #777;border-color:currentColor;box-shadow:inset 0 0 0 2px #333, inset 0 0 0 3px currentColor;padding:0 12px;min-height:44px">${markedLabel("expert", "Stealth")} +4</button>
        <p id="tinted">${markedUnit("prof", "Perception", { style: "background-color:color-mix(in srgb, currentColor 16%, transparent)" })}</p>
        <p id="untinted">${markedUnit("expert", "Perception", { style: "background-color:transparent" })}</p>
        <p id="untrimmed">${markedUnit("prof", "Perception", { style: "text-box:normal" })}</p>
        <p id="colored">${markedUnit("prof", "Perception", { style: "box-shadow:inset 0 0 0 1px red" })}</p>
        <p id="unnamed">${markedUnit("prof", "Perception", { title: "" })}</p>
        <p id="bare">${markedLabel("prof", "Perception")}</p>
        <div id="clipped" style="width:200px;height:15px;overflow:hidden;line-height:15px">${markedUnit("prof", "Perception")}</div>
        <div id="tall-cut" style="height:120px;overflow:hidden"><div style="height:100px;padding-left:2px;overflow:hidden;line-height:20px"><div style="height:88px"></div>${markedUnit("prof", "Perception")}</div></div>
        <div id="clip-margin" style="width:200px;height:15px;overflow:clip;overflow-clip-margin:3px;line-height:15px">${markedUnit("prof", "Perception")}</div>
        <div id="scrolled" style="width:200px;height:28px;padding-left:1px;overflow:auto;line-height:14px"><br>${markedUnit("prof", "Perception")}<br>&nbsp;</div>
        <div id="first-line" style="width:200px;height:80px;padding-left:1px;overflow:auto;line-height:10px">${markedUnit("prof", "Perception")}${"<br>".repeat(12)}&nbsp;</div>
        <div id="scrolled-within" style="width:201px;height:27.3px;overflow:hidden"><div style="width:200px;height:28px;padding-left:1px;overflow:auto;line-height:14px"><br>${markedUnit("prof", "Perception")}<br>&nbsp;</div></div>
        <div id="nested" style="width:100px;overflow:hidden;line-height:20px"><div style="width:200px;overflow-x:auto;overflow-y:hidden"><div style="box-sizing:border-box;width:400px;white-space:nowrap;padding-left:285px">${markedUnit("prof", "DEX", { tail: " +5" })}</div></div></div>
        <div id="ellipsis" style="width:60px;padding-left:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${markedUnit("prof", "Perception check")}</div>
        <div id="clip-scrolled" style="width:200px;height:30px;padding-left:2px;overflow:auto;line-height:20px"><div style="height:20px"></div><div style="overflow:clip;overflow-clip-margin:2px;white-space:nowrap">${markedUnit("prof", "Perception")}</div><div style="height:60px"></div></div>
        <div id="clip-scrolled-across" style="width:100px;padding-block:3px;overflow-x:auto;overflow-y:hidden;white-space:nowrap;line-height:20px"><span style="display:inline-block;margin-left:60px;margin-right:200px;overflow:clip;overflow-clip-margin:2px">${markedUnit("prof", "Perception")}</span></div>
        <div id="ellipsis-scrolled" style="width:100px;height:30px;overflow:auto"><div style="width:60px;padding-left:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${markedUnit("prof", "Perception check")}</div><div style="height:60px"></div></div>
        <div id="dropped" style="height:30px;overflow:hidden"><div style="width:100px;height:20px;overflow:hidden;display:flex;flex-wrap:wrap;line-height:20px"><span style="flex:none;width:100px;height:20px"></span><span>${markedUnit("expert", "Perception")}</span></div></div>
        <p id="comma">${markedUnit("expert", "Perception")}, Stealth</p>
        <div id="covered" style="padding:0 2px"><div style="position:sticky;top:0;margin-bottom:-20px;background:#222">Apply</div>${markedUnit("prof", "Perception")}</div>
        <p id="neighbors">${markedUnit("prof", "DEX", { tail: " +5" })}${markedUnit("prof", "CON", { tail: " +2" })}</p>
        <p id="tight">${markedUnit("prof", "Perception", { style: "padding:0;margin:0" })}</p>
        <p id="ascender">${markedUnit("prof", "Hff", { style: "padding-top:0" })}</p>
        <p id="ascender-zoomed" style="zoom:1.3">${markedUnit("prof", "Hff", { style: "padding-top:0" })}</p>
        <p id="zoomed-sizes" style="zoom:1.3;line-height:2">${[14, 16, 18].map((px) => `<span style="font-size:${px}px">${markedUnit("prof", "Wisdom (Perception)")} ${markedUnit("prof", "Sleight of Hand")}</span>`).join("<br>")}</p>
        <p id="lines">${markedUnit("expert", "Perception")} and
          ${markedUnit("prof", "Stealth")}</p>
      </div>`);
      await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);
      const lines = async (id: string) => (await proficiencyLines(page.locator(`#${id}`), "fl12-helper")).join("\n");
      assert.equal(await lines("good"), "", "proficient and expertise units, a comma inside one");
      assert.equal(await lines("frame"), "", "a frame from inside, as the sticky result draws one");
      assert.equal(await lines("box"), "", "a button's double border");
      assert.match(await lines("tinted"), /does not draw proficient's line/, "a tint is expertise's alone");
      assert.match(await lines("untinted"), /does not draw expertise's line and tint/);
      assert.match(await lines("untrimmed"), /does not draw proficient's line/, "an untrimmed box frames the line's whole box");
      assert.match(await lines("colored"), /does not draw proficient's line in its words' color/);
      assert.match(await lines("unnamed"), /not named Proficient/);
      assert.match(await lines("bare"), /no box draws its mark/);
      assert.match(await lines("clipped"), /border runs .* past the div that clips it/, "a line box too short for the frame cuts it");
      // A box too tall to judge alone still narrows what the boxes around it can show (FL12-OPUS-8).
      assert.match(await lines("tall-cut"), /border runs .* past the div that clips it/, "a tall box that cuts a frame cuts it for every box around it");
      assert.equal(await lines("clip-margin"), "", "a box that clips 3 px out from itself shows the frame whole, as a folded group's summary does");
      assert.equal(await lines("scrolled"), "", "a scroller shows the rest of a frame by scrolling");
      assert.equal(await lines("scrolled-within"), "", "a box a fraction of a pixel short of its scroller cuts nothing scrolling shows, as a sheet around a pane at 85% is");
      assert.match(await lines("first-line"), /border runs .* past the div that clips it/, "no scrolling shows what is cut before a scroller's start (FL12-OPUS-4)");
      // Scrolled to its end, the scroller shows the roll's start through the narrower box around it, which cuts the rest for good: no scrolling brings it further in (FL12-SOL-02).
      await page.locator("#nested > div").evaluate((node) => {
        (node as unknown as { scrollLeft: number }).scrollLeft = 200;
      });
      assert.match(await lines("nested"), /border runs .* past the div that clips it/, "a box around a scroller cuts what no scrolling brings inside it");
      assert.equal(await lines("ellipsis"), "", "a frame cut with its words by \"…\"");
      assert.equal(await lines("ellipsis-scrolled"), "", "what \"…\" cuts is not seen by a scroller around it either");
      assert.equal(await lines("clip-scrolled"), "", "a box that clips a line scrolls with it, so a scroller still shows the rest of its frame");
      assert.equal(await lines("clip-scrolled-across"), "", "and so does one scrolled across");
      // FL-7's foot check failed here: a part the sticky result drops onto its unseen second line is out of view, not cut by the boxes further out.
      assert.equal(await lines("dropped"), "", "a roll a box clips out of view whole has no border to cut");
      assert.match(await lines("comma"), /border is .* px from a character outside it/, "a comma right after a frame crowds it");
      assert.equal(await lines("covered"), "", "a sticky foot over a frame covers it rather than crowds it");
      assert.match(await lines("neighbors"), /border is .* px from/, "two frames side by side touch");
      assert.match(await lines("tight"), /border crosses its own words/, "a frame with no room inside it runs over its words");
      // Inter's f stands 0.47 px over its capitals at its 14 px optical size, and level with them at 32: the outline is measured at the size the page draws.
      assert.match(await lines("ascender"), /border crosses its own words/, "a frame at the capitals' height crosses an f");
      assert.match(await lines("ascender-zoomed"), /border crosses its own words/, "and at 130%, where Chrome keeps the optical size of the unzoomed 14 px");
      // At 130% a line is laid out at the zoomed size, its descent rounded there: 5 px at 16 px, not 4 px times 1.3. Parentheses and descenders clear their frames by a fraction of a pixel, so the baseline must be the line's own.
      assert.equal(await lines("zoomed-sizes"), "", "parentheses and descenders clear their frames at 130% and 14, 16 and 18 px");
      assert.equal(await lines("lines"), "", "an expertise frame beside a space and a proficient one keep clear");
      // Linux's canvas gives a glyph's bounds in whole pixels rounded out (Inter's H 11 px tall at 14 px). The check measures outlines, so a frame that clears them still passes there.
      await page.evaluate(() => {
        type Metrics = Record<"width" | "fontBoundingBoxAscent" | "fontBoundingBoxDescent" | "actualBoundingBoxAscent" | "actualBoundingBoxDescent" | "actualBoundingBoxLeft" | "actualBoundingBoxRight", number>;
        const proto = (globalThis as unknown as { CanvasRenderingContext2D: { prototype: { measureText(text: string): Metrics } } }).CanvasRenderingContext2D.prototype;
        const measure = proto.measureText;
        proto.measureText = function (text: string) {
          const m = measure.call(this, text);
          const out = (v: number) => Math.ceil(v - 1e-6);
          return { ...m, width: m.width, fontBoundingBoxAscent: m.fontBoundingBoxAscent, fontBoundingBoxDescent: m.fontBoundingBoxDescent, actualBoundingBoxAscent: out(m.actualBoundingBoxAscent), actualBoundingBoxDescent: out(m.actualBoundingBoxDescent), actualBoundingBoxLeft: out(m.actualBoundingBoxLeft), actualBoundingBoxRight: out(m.actualBoundingBoxRight) };
        };
      });
      assert.equal(await lines("good"), "", "whole-pixel canvas bounds do not cross a frame its glyphs' outlines clear");
      assert.match(await lines("tight"), /border crosses its own words/, "and a frame with no room still crosses them");
    } finally {
      await page.close();
    }
  });
  test("fl15-helper. the outline check finds an outline that is missing, unspoken, outside, thick, in the accent's color, beside a bold save, or moving the words", async () => {
    const page = await dmContext.newPage();
    try {
      // A grid drawn as AbilityGrid.tsx draws it: STR and CON plain, and DEX as each case draws it.
      const box = (key: string, style: string, opts: { spoken?: boolean; marked?: boolean; bold?: boolean } = {}) =>
        `<div ${opts.marked ? "data-save-proficient" : ""} style="padding:4px 8px;border-radius:6px;background:#2a2a32;line-height:1.2;${style}"><dt style="font-size:11px;font-weight:700;color:#a7a5ad">${key}</dt><dd style="margin:0;white-space:nowrap"><strong style="font-size:16px">10</strong> <span style="color:#a7a5ad">+0</span></dd><dd style="margin:0;font-size:13px;white-space:nowrap${opts.bold ? ";font-weight:700" : ""}"><span style="color:#a7a5ad">Save </span>+4${opts.spoken ? '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">, proficient</span>' : ""}</dd></div>`;
      const grid = (id: string, dex: string) => `<div id="${id}" style="width:330px;margin:0 0 24px"><dl data-ability-grid style="margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px">${box("STR", "")}${dex}${box("CON", "")}</dl></div>`;
      const OUTLINE = "box-shadow:inset 0 0 0 1px currentColor";
      const cases: [string, string][] = [
        ["good", box("DEX", OUTLINE, { spoken: true, marked: true })],
        ["missing", box("DEX", "", { spoken: true, marked: true })],
        ["unspoken", box("DEX", OUTLINE, { marked: true })],
        ["outside", box("DEX", "box-shadow:0 0 0 1px currentColor", { spoken: true, marked: true })],
        ["thick", box("DEX", "box-shadow:inset 0 0 0 2px currentColor", { spoken: true, marked: true })],
        ["accent", box("DEX", "box-shadow:inset 0 0 0 1px #f7df00", { spoken: true, marked: true })],
        ["bold", box("DEX", OUTLINE, { spoken: true, marked: true, bold: true })],
        ["border", box("DEX", "border:1px solid currentColor", { spoken: true, marked: true })],
      ];
      for (const scale of SCALES) {
        // The viewport tag keeps a phone context's page at 1 CSS px to 1 px of the shot, as the app's own does.
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${INTER_FACE}<div style="background:#1f1f25;color:#f1efe9;font-family:Inter;padding:24px;zoom:${scale}">${cases.map(([id, dex]) => grid(id, dex)).join("")}</div>`);
        const lines = async (id: string) => (await saveOutlineLines(page, page.locator(`#${id}`), id)).join("\n");
        assert.equal(await lines("good"), "", `fl15: a 1 px inside line in the text's color passes at ${scale}`);
        assert.match(await lines("missing"), /hears its save as proficient, but it has no outline/);
        assert.match(await lines("unspoken"), /does not hear its save as proficient/);
        assert.match(await lines("outside"), /not a 1 px line inside the box/);
        assert.match(await lines("outside"), /device pixels outside the box/, "the pixels find a line drawn outside the box");
        assert.match(await lines("thick"), /line is .* px wide/, "the pixels find a line too wide");
        assert.match(await lines("accent"), /not a 1 px line inside the box in its text's color/);
        assert.match(await lines("bold"), /its save is set in weight 700/);
        assert.match(await lines("border"), /words stand 1\.\d\d px from where a plain box's do/, "a border moves the words in");
        assert.match(await lines("none-here"), /no outlined ability box/, "a check that finds nothing to check fails");
      }
      // sbr: the same grid while it rolls (docs/design/design-v1-stat-block-rolls.md 3.1), its boxes buttons whose three lines carry data attributes and whose spoken words are the label.
      const rolling = (key: string, style: string, opts: { label: string; marked?: boolean; bold?: boolean }) =>
        `<button type="button" aria-label="${opts.label}" ${opts.marked ? "data-save-proficient" : ""} style="display:block;width:100%;text-align:left;font:inherit;color:inherit;border:0;padding:4px 8px;border-radius:6px;background:#2a2a32;line-height:1.2;${style}"><span data-ability-abbr style="display:block;font-size:11px;font-weight:700;color:#a7a5ad">${key}</span><span data-ability-score style="display:block;white-space:nowrap"><strong style="font-size:16px">10</strong> <span style="color:#a7a5ad">+0</span></span><span data-ability-save style="display:block;font-size:13px;white-space:nowrap${opts.bold ? ";font-weight:700" : ""}"><span style="color:#a7a5ad">Save </span>+4</span></button>`;
      const rollingGrid = (id: string, dex: string) => `<div id="${id}" style="width:330px;margin:0 0 24px"><div data-ability-grid role="group" aria-label="Abilities" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px">${rolling("STR", "", { label: "Strength 10, +0, save +0" })}${dex}${rolling("CON", "", { label: "Constitution 10, +0, save +0" })}</div></div>`;
      const SAID = "Dexterity 10, +0, save +4, proficient";
      const UNSAID = "Dexterity 10, +0, save +4";
      const rollingCases: [string, string][] = [
        ["r-good", rolling("DEX", OUTLINE, { label: SAID, marked: true })],
        ["r-missing", rolling("DEX", "", { label: SAID, marked: true })],
        ["r-unspoken", rolling("DEX", OUTLINE, { label: UNSAID, marked: true })],
        ["r-unmarked", rolling("DEX", OUTLINE, { label: SAID })],
        ["r-outside", rolling("DEX", "box-shadow:0 0 0 1px currentColor", { label: SAID, marked: true })],
        ["r-accent", rolling("DEX", "box-shadow:inset 0 0 0 1px #f7df00", { label: SAID, marked: true })],
        ["r-bold", rolling("DEX", OUTLINE, { label: SAID, marked: true, bold: true })],
        ["r-border", rolling("DEX", "border:1px solid currentColor", { label: SAID, marked: true })],
      ];
      for (const scale of SCALES) {
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${INTER_FACE}<div style="background:#1f1f25;color:#f1efe9;font-family:Inter;padding:24px;zoom:${scale}">${rollingCases.map(([id, dex]) => rollingGrid(id, dex)).join("")}</div>`);
        const lines = async (id: string) => (await saveOutlineLines(page, page.locator(`#${id}`), id)).join("\n");
        assert.equal(await lines("r-good"), "", `sbr: a rolling box whose label ends ", proficient" with a 1 px inside line passes at ${scale}`);
        assert.match(await lines("r-missing"), /hears its save as proficient, but it has no outline/, "sbr: a label that says proficient needs the outline");
        assert.match(await lines("r-unspoken"), /does not hear its save as proficient/, "sbr: an outline whose label lacks ', proficient' fails");
        assert.match(await lines("r-unmarked"), /data-save-proficient does not match what a screen reader hears/, "sbr: the mark follows the label");
        assert.match(await lines("r-outside"), /not a 1 px line inside the box/);
        assert.match(await lines("r-accent"), /not a 1 px line inside the box in its text's color/);
        assert.match(await lines("r-bold"), /its save is set in weight 700/);
        assert.match(await lines("r-border"), /words stand 1\.\d\d px from where a plain box's do/, "sbr: a border moves a rolling box's words in");
        assert.match(await lines("r-none"), /no outlined ability box/, "sbr: a rolling check that finds nothing to check fails");
      }
    } finally {
      await page.close();
    }
  });
  test("fl7-a. explicit PC flags, listed monster bonuses and a projected companion block", async () => {
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 5, stats: FL7_STATS } });
    await ops.send({ t: "monster.create", monster: { ...FL7_BLOCK, id: FL7.monster, name: "FL7 Monster" } });
    await ops.send({ t: "companionBlock.create", block: { ...FL7_BLOCK, id: FL7.block, characterId: run.ids.thornChar, name: "FL7 Companion" } });
    await ops.send({ t: "token.create", token: { id: FL7.token, sceneId: run.sceneId, kind: "monster", name: "FL7 Monster", size: "medium", ...FL7_MONSTER_AT, disposition: "hostile", actor: { inline: actor({ monsterId: FL7.monster }) } } });
    await ops.send({ t: "token.create", token: { id: FL7.companion, sceneId: run.sceneId, kind: "npc", name: "FL7 Companion", size: "medium", ...FL7_COMPANION_AT, disposition: "ally", companion: { of: run.ids.thornChar, turn: "shared" }, actor: { inline: actor({ blockId: FL7.block }) } } });
    await ops.send({ t: "token.create", token: { id: FL7.dragon, sceneId: run.sceneId, kind: "monster", name: "Adult White Dragon", size: "huge", ...FL7_DRAGON_AT, disposition: "hostile", actor: { inline: srdActor("adult-white-dragon") } } });
  });
  for (const name of FL7_SIZES) {
    const size = SIZES.find((s) => s.name === name)!;
    for (const scale of SCALES) {
      test(`fl7-${size.name}-${scale}. marks are borders around the rolls each surface already had, adding no rows`, async () => {
        const sweep = new Sweep(`fl7-${size.name}-${scale}`);
        const shot = async (on: Page, what: string) => {
          if (size.touch) await shots.take(on, `fl7-${size.name}-${Math.round(scale * 100)}-${on === pat ? "player" : "dm"}-${what}`);
        };
        const page = await dmPageFor(size);
        await openAt(page, size, scale);
        await openAt(pat, size, scale);
        await proficiencyToken(sweep, page, "Adult White Dragon", { x: FL7_DRAGON_AT.x + 1, y: FL7_DRAGON_AT.y + 1 }, "dragon", shot);
        await proficiencyToken(sweep, page, "FL7 Monster", FL7_MONSTER_AT, "monster", shot);
        await proficiencyOptions(sweep, page, await openDice(page), "monster", shot);
        await proficiencyToken(sweep, page, "FL7 Companion", FL7_COMPANION_AT, "companion", shot);
        await proficiencyOptions(sweep, page, await openDice(page), "companion", shot);

        const dice = await openDice(pat);
        const tabs = dice.getByRole("tablist", { name: "Roll for" });
        await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
        await proficiencyOptions(sweep, pat, dice, "pc", shot);
        await tabs.getByRole("tab", { name: "FL7 Companion", exact: true }).click();
        await proficiencyOptions(sweep, pat, dice, "companion", shot);
        await tabs.getByRole("tab", { name: "Warhorse", exact: true }).click();
        await unfoldProficiencyOptions(dice);
        assert.equal(await dice.locator('[data-roll-options] [data-proficiency-level="prof"], [data-roll-options] [data-proficiency-level="expert"]').count(), 0, "fl7: an owned creature without a stat block has no guessed marks");
        await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
        const sheet = await thornsPage(pat);
        const fold = foldLine(sheet, "Stat block");
        if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
        await sheet.locator("[data-pc-stats]").getByText(/Sleight of Hand \+\d+/).waitFor();
        // FL-15 (D-261030-588): the Skills line's bonuses show expertise, with no "(expertise)" and no line after it.
        await sheet.locator("[data-pc-stats] p").filter({ hasText: /^Skills Animal Handling \+5, Athletics \+3, Perception \+8, Sleight of Hand \+8$/ }).waitFor();
        assert.equal(await gridColumns(sheet.locator("[data-pc-stats] [data-ability-grid]")), 3, `fl7: ${sweep.at} the PC's ability grid stays three across`);
        await noMarks(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"));
        await saveOutlines(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"), ["DEX", "CON"]);
        await sheet.locator("[data-pc-stats]").scrollIntoViewIfNeeded();
        await shot(pat, "pc-sheet");
        await sheet.getByText("Jack of All Trades", { exact: true }).waitFor();

        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf", wildShape: true } } });
        await sheet.locator("[data-shape-numbers]").waitFor();
        await noMarks(sweep, pat, "wild-shape", sheet);
        // The wolf's block outlines the wolf's own saves, as printed: none. Rolls now gives the numbers the druid rolls with.
        await saveOutlines(sweep, pat, "wild-shape", sheet, []);
        await sheet.locator("[data-shape-numbers]").scrollIntoViewIfNeeded();
        await shot(pat, "wild-shape");
        await sheet.locator("p").filter({ hasText: /^Skills / }).first().scrollIntoViewIfNeeded();
        await shot(pat, "wild-shape-wolf-block");
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf" } } });
        await sheet.getByText(/^In the shape of Wolf\./).waitFor();
        await sweep.measure(pat, "fl7-polymorph", sheet);
        assert.equal(await sheet.locator("p").filter({ hasText: /^\s*(Proficiencies|Expertise)\b/ }).count(), 0, `fl15: ${sweep.at} Polymorph lists no proficiencies in a line`);
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: null } } });
        await sheet.locator("[data-pc-stats]").waitFor();

        await proficiencyRequests(sweep, page, shot);
        await proficiencyResults(sweep, page, shot);
        await proficiencyGroup(sweep, page, shot);
        await proficiencyEncounter(sweep, page, shot);
        assert.deepEqual(sweep.lines, [], `fl7: marks out of place:\n${sweep.lines.join("\n")}`);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      });
    }
  }
}

/**
 * The roll header of the panel around `root` (docs/design/design-v1-token-roll-header.md):
 * it sits at the top of the panel's host, above the stat block, so it is
 * found from the host around `root` or inside it.
 */
function blockHeaderOf(root: Locator): Locator {
  return root.locator("xpath=ancestor-or-self::*[@data-block-header-host][1]//*[@data-block-header] | .//*[@data-block-header]");
}

/** The roll header's own settings for the sweep: the dice off, so the header shows its result at once and no tray of dice lies over what is measured (F13). */
const NO_THROW = { "rvtt.rollAnimation": "off" };

/** The block of a token's panel, open: the token selected by a tap on its cell, as proficiencyToken opens it. */
async function openTokenBlock(page: Page, name: string, at: { x: number; y: number }): Promise<Locator> {
  await closeSheets(page);
  await escapeAll(page);
  await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
  const bar = await selectToken(page, name, at);
  assert.ok(bar, `sbr: ${name}'s token bar opens`);
  // Details opens the panel from the bar itself: on a 480 x 320 screen the expanded bar covers the Tools row.
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
  await openStatBlock(panel);
  return panel;
}

/**
 * What the sweep measures of an open list or options. Where the box scrolls its
 * content on a short screen (design 9), the content column is taller than the
 * box and no centering inside it is meant, so each row and the title are
 * measured on their own instead.
 */
async function blockMenuRoot(popover: Locator): Promise<Locator> {
  const scrolls = await popover.first().evaluate((el) => {
    const box = el as unknown as { scrollHeight: number; clientHeight: number; querySelectorAll(s: string): ArrayLike<{ scrollHeight: number; clientHeight: number }> };
    return box.scrollHeight > box.clientHeight + 1 || Array.from(box.querySelectorAll("*")).some((n) => n.scrollHeight > n.clientHeight + 1 && n.clientHeight > 40);
  });
  return scrolls ? popover.locator('[role="menuitem"], [data-roll-mode-title]') : popover;
}

type BlockRollsAt = {
  /** The ability whose list opens, such as "Dexterity". */
  ability: string;
  /** The row to hold for its options, such as "Dexterity save". */
  row: RegExp;
  /** Whether the list holds a row marked proficient or expert, so the marked rows' heights are read. */
  marked: boolean;
  /** A row that rolls on a tap, for the result line, or null where this viewer's taps ask or write the tracker. */
  roll: RegExp | null;
};

/**
 * The stat block rolls' screens in `root` (docs/design/design-v1-stat-block-rolls.md 9),
 * all required: the grid closed, its list open, one roll's options in the
 * same popover, and the result line after a roll. A rolling grid that is
 * not there, a list that does not open and a result that does not land are
 * lines, so a block that stopped rolling fails the sweep.
 */
async function blockRollScreens(sweep: Sweep, page: Page, screen: string, root: Locator, at: BlockRollsAt): Promise<void> {
  const where = `${sweep.at} sbr-${screen}`;
  const grid = root.locator("[data-ability-grid]").first();
  await grid.waitFor();
  await grid.scrollIntoViewIfNeeded();
  await root.first().evaluate(async (node) => {
    await (node as unknown as { ownerDocument: { fonts: { ready: Promise<unknown> } } }).ownerDocument.fonts.ready;
  });
  await sweep.measure(page, `sbr-${screen}-closed`, root);
  await sweep.add(page, `sbr-${screen}-closed`, await rollingGridLines(grid, where));
  await sweep.add(page, `sbr-${screen}-closed`, await saveOutlineLines(page, root, where, false));
  await sweep.add(page, `sbr-${screen}-closed`, await containmentLines(root, where));

  const box = grid.getByRole("button", { name: new RegExp(`^${at.ability} `) });
  const menu = page.getByRole("menu", { name: `${at.ability} rolls` });
  const popover = page.locator("[data-rvtt-popover]").filter({ has: menu });
  await box.click();
  await menu.waitFor();
  await sweep.measure(page, `sbr-${screen}-list`, await blockMenuRoot(popover));
  await sweep.add(page, `sbr-${screen}-list`, await rollRowLines(popover, `${where}-list`));
  await sweep.add(page, `sbr-${screen}-list`, await popoverScrollbarLines(popover, `${where}-list`));
  if (at.marked) await sweep.add(page, `sbr-${screen}-list`, await proficiencyHeightLines(popover, `${where}-list`, true));
  // The open box wears FL-17's ring while its list is open (useRollModeMenu.tsx markRollModeSource).
  const ring = await box.evaluate((el) => (el as unknown as { style: { boxShadow: string } }).style.boxShadow);
  if (!/0px 0px 0px 2px|0 0 0 2px/.test(ring)) await sweep.add(page, `sbr-${screen}-list`, [`${where}-list: ${at.ability}'s box wears no ring while its list is open: "${ring}"`]);

  // A key swap to the roll's options, in the same popover.
  const row = menu.getByRole("menuitem", { name: at.row });
  await row.first().focus();
  await page.keyboard.press("Shift+F10");
  const options = page.getByRole("menu", { name: new RegExp(`^Roll options for ${at.row.source.replace(/^\^/, "")}`) });
  await options.waitFor();
  const optionsPopover = page.locator("[data-rvtt-popover]").filter({ has: options });
  await sweep.measure(page, `sbr-${screen}-options`, await blockMenuRoot(optionsPopover));
  await sweep.add(page, `sbr-${screen}-options`, await rollRowLines(optionsPopover, `${where}-options`));
  await sweep.add(page, `sbr-${screen}-options`, await popoverScrollbarLines(optionsPopover, `${where}-options`));
  // Escape steps back to the list, and the second closes it on the box (5.3).
  await page.keyboard.press("Escape");
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  if (!at.roll) return;
  const before = await grid.boundingBox();
  await box.click();
  await menu.waitFor();
  // A list that slid over its box ignores a press for 350 ms after it opens (Menu.tsx, D-261101-313).
  await page.waitForTimeout(400);
  await menu.getByRole("menuitem", { name: at.roll }).first().click();
  await menu.waitFor({ state: "detached" });
  const result = blockHeaderOf(root);
  await result.first().waitFor();
  // The header stays from the panel's last roll, so it is read once it names this one.
  await result.first().locator("[data-result-label]").filter({ hasText: at.roll }).waitFor({ timeout: 15_000 });
  await sweep.measure(page, `sbr-${screen}-result`, result);
  const after = await grid.boundingBox();
  if (before && after && (Math.abs(before.height - after.height) > 0.5 || Math.abs(before.width - after.width) > 0.5)) {
    await sweep.add(page, `sbr-${screen}-result`, [`${where}-result: the grid went from ${before.width} x ${before.height} to ${after.width} x ${after.height} px after a roll`]);
  }
  // A long label's one row must not widen the grid or the block past the sheet (LP27-A-BLOCK-1), which centering alone never sees.
  await sweep.add(page, `sbr-${screen}-result`, [...(await containmentLines(root, `${where}-result`)), ...(await containmentLines(grid, `${where}-result`)), ...(await containmentLines(result.first(), `${where}-result`))]);
  // The header spans its host's column and stands inside the pane's view, at its top or stuck there.
  const place = await result.first().evaluate((el) => {
    type R = { left: number; right: number; top: number; bottom: number };
    type E = { getBoundingClientRect(): R; closest(s: string): E | null };
    const line = el as unknown as E;
    const r = line.getBoundingClientRect();
    const host = line.closest("[data-block-header-host]")?.getBoundingClientRect() ?? null;
    const pane = line.closest("[data-pane-body]")?.getBoundingClientRect() ?? null;
    return { r, host, pane };
  });
  const { r, host, pane } = place;
  if (!host || !pane || Math.abs(r.left - host.left) > 0.5 || Math.abs(r.right - host.right) > 0.5 || r.top < pane.top - 0.5 || r.bottom > pane.bottom + 0.5) {
    await sweep.add(page, `sbr-${screen}-result`, [`${where}-result: the header at ${JSON.stringify(r)} is not at its host's width ${JSON.stringify(host)} inside the pane ${JSON.stringify(pane)}`]);
  }
}

/**
 * The stat block rolls' alignment roots (docs/design/design-v1-stat-block-rolls.md 9),
 * run by proficiency.e2e.ts after the FL-7 fixtures it makes: the PC's sheet
 * in the token panel and on the character page, a monster's block, a
 * companion's and Wild Shape's creature block, at the sweep's six sizes and
 * the tablet at 100% and 130%, and the two landscape sizes at 130% alone
 * (D-261031-054). A 320 x 568 box must stay 44 px wide at 130%.
 */
export function blockRollTests(): void {
  const AT: [Size, number][] = [];
  for (const name of ["1440x900", "390x844", "360x740", "320x568", "820x1180"]) for (const scale of SCALES) AT.push([SIZES.find((s) => s.name === name)!, scale]);
  AT.push([SIZES.find((s) => s.name === "844x390")!, 1.3], [COMBAT_SMALL, 1.3]);
  for (const [size, scale] of AT) {
    test(`sbr-al-${size.name}-${scale}. the ability boxes' closed grid, list, options and result line are aligned at ${size.width} x ${size.height} at ${scale * 100}%`, async () => {
      const sweep = new Sweep(`sbr-${size.name}-${scale}`);
      try {
        const shot = (on: Page, what: string) => shots.take(on, `sbr-${size.name}-${Math.round(scale * 100)}-${what}`);
        await resetThorn();
        // A fight's turn cards would cover the Tools row on the smallest screens, and nothing here needs a fight.
        await ops.endFight();
        const page = await dmPageFor(size);
        page.setDefaultTimeout(10_000);
        await openAt(page, size, scale, NO_THROW);
        await openAt(pat, size, scale, NO_THROW);
        pat.setDefaultTimeout(10_000);
        // The page may come back with a token's bar open, which on a 480 x 320 screen covers the Tools row.
        await escapeAll(page);
        const open = page.getByRole("dialog", { name: / actions$/ }).getByRole("button", { name: "Close", exact: true });
        if (await visible(open)) await open.first().click();
        // The DM's taps for a creature a player plays ask that player, so those blocks show Initiative's options, which never ask, and roll nothing.
        const thorn = await openTokenBlock(page, "Thorn", { x: 5, y: 5 });
        await blockRollScreens(sweep, page, "pc-token", thorn.locator("[data-pc-stats]"), { ability: "Dexterity", row: /^Initiative/, marked: true, roll: null });
        const monster = await openTokenBlock(page, "FL7 Monster", FL7_MONSTER_AT);
        await blockRollScreens(sweep, page, "monster", monster, { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Dexterity save/ });
        await shot(page, "monster");
        const companion = await openTokenBlock(page, "FL7 Companion", FL7_COMPANION_AT);
        await blockRollScreens(sweep, page, "companion", companion, { ability: "Dexterity", row: /^Initiative/, marked: true, roll: null });

        const sheet = await thornsPage(pat);
        const fold = foldLine(sheet, "Stat block");
        if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
        // Sleight of Hand, the longest label, for the result line's containment.
        await blockRollScreens(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"), { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Sleight of Hand/ });
        // The longest list, Wisdom's seven rows, which scrolls inside its box on the smallest screens.
        await blockRollScreens(sweep, pat, "pc-sheet-long", sheet.locator("[data-pc-stats]"), { ability: "Wisdom", row: /^Wisdom save/, marked: true, roll: /^Perception/ });
        await shot(pat, "pc-sheet");

        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf", wildShape: true } } });
        try {
          await sheet.locator("[data-shape-numbers]").waitFor();
          await blockRollScreens(sweep, pat, "wild-shape", sheet, { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Sleight of Hand/ });
          await shot(pat, "wild-shape");
        } finally {
          await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: null } } });
          await sheet.locator("[data-pc-stats]").waitFor();
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      } catch (err) {
        await shots.take(dm, `sbr-fail-${size.name}-dm`).catch(() => undefined);
        await shots.take(pat, `sbr-fail-${size.name}-pat`).catch(() => undefined);
        throw err;
      } finally {
        sweep.tally();
      }
      assert.deepEqual(sweep.lines, [], `sbr: ${sweep.lines.length} lines out of line at ${sweep.at}:\n${sweep.lines.join("\n")}`);
    });
  }
}

/** How many steps SIZES at SCALES make, pl3-b1 to pl3-b12. The two steps after them take the next numbers. */
const SIZE_STEPS = SIZES.length * SCALES.length;

/**
 * pl3-b1 to pl3-b12 for the sizes of SIZES named, each at 100% and
 * 130%. A step's number is its place in SIZES, so it keeps its id in
 * whichever file runs it.
 */
export function sizeTests(names: readonly string[]): void {
  for (const name of names) sizeNamed(name);
  let index = 0;
  for (const size of SIZES) {
    for (const scale of SCALES) {
      index++;
      if (!names.includes(size.name)) continue;
      sweepTest(`pl3-b${index}`, size, scale);
      moreMenuTest(size, scale, atName({ size, scale }));
    }
  }
  for (const size of SIZES.filter((s) => names.includes(s.name) && DICE_AT.has(s.name))) {
    for (const scale of SCALES) shapePickerTest(size, scale);
  }
  for (const size of SIZES.filter((s) => names.includes(s.name) && ENTRY_AT.has(s.name))) {
    for (const scale of SCALES) entryTest({ size, scale });
  }
}

/**
 * The sweep at one pair, as step `id`: Pat's screens, then the DM's, and
 * the screens of each per-size set that names the size. Its lines are
 * named by the pair (atName), so a pair past 130% never reads as another.
 */
export function sweepTest(id: string, size: Size, scale: number): void {
  const at = atName({ size, scale });
  test(`${id}. at ${size.width} x ${size.height} at ${Math.round(scale * 100)}%, on ${size.touch ? "touch" : "a mouse"}: every screen of the sweep within ${LIMIT_PX} px`, async () => {
    const sweep = new Sweep(at);
    try {
      await resetThorn();
      await restartFight();
      pat.setDefaultTimeout(10_000);
      await openAt(pat, size, scale);
      await patScreens(sweep, pat, size);
      if (DICE_AT.has(size.name)) await patDiceScreens(sweep, pat);
      // Before the sounds, which leave Sound's ask standing, and the next step gives way to it.
      await nextStepScreen(sweep, pat);
      if (SOUND_AT.has(size.name)) await patSoundScreens(sweep, pat);
      await pat.goto("about:blank");
      const page = await dmPageFor(size);
      page.setDefaultTimeout(10_000);
      await openAt(page, size, scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dmScreens(sweep, page, size, scale);
      await visionScreens(sweep, page, size);
      if (VTT_EXPORT_AT.has(size.name)) await vttExportScreens(sweep, page);
      if (STAT_BLOCK_FILE_AT.has(size.name)) await statBlockFileScreens(sweep, page);
      await dungeonScreens(sweep, page, size, scale);
      if (ANIMMAP_AT.has(size.name)) await animatedMapScreens(sweep, page);
      if (SOUND_AT.has(size.name)) await soundScreens(sweep, page, size, scale);
      await previewWaitScreens(sweep, page, scale);
      if (DICE_AT.has(size.name)) await dmDiceScreens(sweep, page);
      if (COMBAT_AT.has(size.name)) await combatScreens(sweep, page, size, scale);
      await trackerRowScreen(sweep, page);
      await pillCapScreen(sweep, page);
      console.log(`${at}: measured ${[...sweep.seen].join(", ")}`);
    } finally {
      sweep.tally();
    }
    const { lines } = sweep;
    assert.equal(lines.length, 0, `${lines.length} lines out of line at ${at}:\n${lines.join("\n")}`);
  });
}

/**
 * f4-c1 to f4-c4, the sweep at the large interface sizes' pairs
 * (LARGE_AT), each with More after it and the shape picker where the
 * size's Dice pass runs, as sizeTests runs them at today's sizes.
 */
export function largeSizeTests(): void {
  for (const [i, at] of LARGE_AT.entries()) {
    assert.equal(shownScale(at), at.scale, `${atName(at)} would show another size than it chose`);
    sweepTest(`f4-c${i + 1}`, at.size, at.scale);
    moreMenuTest(at.size, at.scale, atName(at));
    if (DICE_AT.has(at.size.name)) shapePickerTest(at.size, at.scale);
    if (ENTRY_AT.has(at.size.name)) entryTest(at);
  }
}

/** A room no server holds, for the pages outside a room, so a measurement never reads a real DM link. */
const MADE_UP_ROOM = { id: "K7QH2MXA", shown: "K7QH-2MXA", name: "The tomb of the twice buried king" };

/**
 * The pages outside a room at the interface size: Home's header and each
 * of its cards, the size dialog, a new room's DM link step, and Join's
 * header and cards. Every root is a header, a card or the dialog, never
 * the page's `main`, whose header stands apart from the cards on purpose.
 *
 * They run in a context of their own, new to the server, with every answer
 * about the room made up: a line names its element by the element's words,
 * and the DM link step's words are the link. The room that step remembers
 * is the one Your rooms then lists.
 */
function entryTest(at: Pair): void {
  const { size, scale } = at;
  test(`fe20-align-${atName(at)}. at ${size.width} x ${size.height} at ${Math.round(scale * 100)}%: Home, the size dialog, the DM link step and Join within ${LIMIT_PX} px`, async () => {
    const sweep = new Sweep(`fe20-${atName(at)}`);
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: size.touch, hasTouch: size.touch });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      let signedIn = true;
      const room = `/api/rooms/${MADE_UP_ROOM.id}`;
      await page.route(/\/api\/rooms\b/, (route) => {
        const asked = new URL(route.request().url()).pathname;
        if (asked === "/api/rooms") return route.fulfill({ json: { roomId: MADE_UP_ROOM.id, dmLink: `/r/${MADE_UP_ROOM.shown}#dm=${"made-up-key-for-a-test-".padEnd(43, "0")}` } });
        if (asked === `${room}/me` && signedIn) return route.fulfill({ json: { member: { id: uuidv7(), name: "Dana the DM", color: "#30a46c", kind: "dm" }, role: "dm", roomName: MADE_UP_ROOM.name } });
        if (asked === room) return route.fulfill({ json: { roomId: MADE_UP_ROOM.id, name: MADE_UP_ROOM.name, joinMode: "ask" } });
        if (asked === `${room}/join-requests/mine`) return route.fulfill({ status: 204 });
        return route.fulfill({ status: 403, json: { error: "forbidden" } });
      });
      const header = page.locator("main header");
      const measureCard = (screen: string, heading: string) => sweep.measure(page, screen, sectionOf(page, heading));

      await page.goto(`${server.origin}/`);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(scale));
      await page.goto(`${server.origin}/`);
      await page.getByLabel("Room name").fill(MADE_UP_ROOM.name);
      await sectionOf(page, "Create a room").getByLabel("Your name").fill("Dana the DM");
      await page.getByRole("button", { name: "Create room" }).click();
      await page.getByRole("heading", { name: "Save your DM link" }).waitFor();
      await sweep.measure(page, "entry-dm-link-header", header);
      const linkCard = page.locator("main section").filter({ has: page.getByRole("button", { name: "Copy DM link" }) });
      await sweep.measure(page, "entry-dm-link", linkCard);
      await linkCard.getByText("QR code for another DM device", { exact: true }).click();
      await linkCard.getByRole("img", { name: "QR code of the DM link" }).waitFor();
      await sweep.measure(page, "entry-dm-link-code", linkCard);
      await measureCard("entry-dm-link-players", "Player link");
      await shots.take(page, `alignment-${sweep.at}-entry-dm-link`);

      await page.goto(`${server.origin}/`);
      await sectionOf(page, "Your rooms").getByText("DM, as Dana the DM").waitFor();
      await sectionOf(page, "Your rooms").getByText("Checking…").waitFor({ state: "detached" });
      await sweep.measure(page, "entry-home-header", header);
      for (const [screen, heading] of [
        ["entry-home-rooms", "Your rooms"],
        ["entry-home-join", "Join a room"],
        ["entry-home-tv", "Table display (TV)"],
        ["entry-home-create", "Create a room"],
        ["entry-home-dm", "DM sign-in"],
        ["entry-home-import", "Import a room"],
      ] as const) await measureCard(screen, heading);
      await page.getByRole("button", { name: "Import from a backup", exact: true }).click();
      await page.getByRole("button", { name: "Import room" }).waitFor();
      await measureCard("entry-home-import-open", "Import a room");

      await header.getByRole("button", { name: /^Interface size/ }).click();
      const dialog = page.getByRole("dialog", { name: "Interface size" });
      await dialog.waitFor();
      await sweep.measure(page, "entry-size-dialog", dialog);
      // Where 200% would show as this pair's own size, its line about that shows without the page changing size under the measurement.
      if (scale !== 2 && fitScale(2, size) === scale) {
        await dialog.getByRole("radio", { name: "200%", exact: true }).check({ force: true });
        await dialog.getByText(/^This screen is too small for 200%/).waitFor();
        await sweep.measure(page, "entry-size-dialog-note", dialog);
      }
      await shots.take(page, `alignment-${sweep.at}-entry-size-dialog`);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(scale));

      signedIn = false;
      await page.goto(`${server.origin}/r/${MADE_UP_ROOM.shown}`);
      await sectionOf(page, "No password?").waitFor();
      await sweep.measure(page, "entry-join-header", header);
      for (const [screen, heading] of [
        ["entry-join-dm", "Were you the DM?"],
        ["entry-join-password", "Join the game"],
        ["entry-join-ask", "No password?"],
      ] as const) await measureCard(screen, heading);
      await shots.take(page, `alignment-${sweep.at}-entry-join`);
    } finally {
      sweep.tally();
      await context.close();
    }
    assert.deepEqual(sweep.lines, [], `the pages outside a room out of line at ${sweep.at}`);
  });
}

/**
 * f4-tracker-rows: each Initiative row's state line inside its column
 * (containmentLines), with the room's order kept from players until a
 * creature's first turn, so the monsters that have not acted carry
 * "Turn not shown". At 390 x 844 at 150% its older, longer words ran under
 * the box that holds the row's initiative, which the sweep missed, as no
 * check looked inside a row's line (D-261221-004). The line and each part
 * it wraps are checked, then fe-tracker-end, the DM's End the fight under
 * the order's last row, at rest and armed, and the order is put back.
 */
async function trackerRowScreen(sweep: Sweep, page: Page): Promise<void> {
  const order = dmSocket.state?.meta.settings.playersSeeOrder ?? "all";
  await closeSheets(page);
  await escapeAll(page);
  await ops.send({ t: "room.update", settings: { playersSeeOrder: "party" } });
  try {
    await fightSeen(await restartFight());
    const tracker = await openTracker(page);
    if (!(await shows(tracker.getByText(SECRET_ROW_WORDS, { exact: true }).first()))) return sweep.missing(page, "f4-tracker-rows", "no row said its turn is not shown");
    const lines = await tracker.locator("[data-row-button]").evaluateAll((buttons) => {
      type El = { getAttribute(n: string): string | null; ownerDocument: { getElementById(id: string): { setAttribute(n: string, v: string): void } | null } };
      let marked = 0;
      for (const b of buttons as unknown as El[]) {
        // Two lines where the name stands over the rest: its states under it, and its numbers beside the value.
        for (const id of (b.getAttribute("aria-describedby") ?? "").split(" ")) {
          const line = b.ownerDocument.getElementById(id);
          if (!line) continue;
          line.setAttribute("data-e2e-state-line", "");
          marked++;
        }
      }
      return marked;
    });
    if (lines === 0) return sweep.missing(page, "f4-tracker-rows", "no row's button names its state line");
    await sweep.add(page, "f4-tracker-rows", await containmentLines(tracker.locator("[data-e2e-state-line], [data-e2e-state-line] > *").filter({ visible: true }), `${sweep.at} f4-tracker-rows`));
    const end = tracker.getByRole("button", { name: /^End the fight\??$/ });
    if (!(await shows(end))) return sweep.missing(page, "fe-tracker-end", "End the fight is not under the order");
    await end.scrollIntoViewIfNeeded();
    await sweep.measure(page, "fe-tracker-end", end.locator(".."));
    // The order has just come anew, and End takes no press for half a second after.
    await pressSettled();
    await end.click();
    await tracker.getByRole("button", { name: "End the fight?", exact: true }).waitFor();
    await sweep.measure(page, "fe-tracker-end", end.locator(".."));
  } finally {
    await ops.send({ t: "room.update", settings: { playersSeeOrder: order } });
    await closeSheets(page);
    await escapeAll(page);
  }
}

/**
 * The alerts' summary row's name, by the advice it ends in, whatever way
 * it names: a tap, or the sheet, the docked window or the pane to close or
 * hide first (pages/fold.ts alertsSummary). 820 x 1180 at 200% docks the
 * token window over trap saves waiting: "Hide the window to answer."
 */
const SUMMARY_NAME = /to answer\.$|to see them\.$|to see it\.$/;

/** The tracker row's tag for a monster players do not see yet (features/encounter/logic.ts SECRET_ROW). */
const SECRET_ROW_WORDS = "Turn not shown";

/** The room a board pill keeps from the board's sides as it slides (features/measure/pillPlace.ts EDGE_PX, which it does not export). */
const PILL_EDGE_PX = 4;
/** A trap name past the board pill's cap at every size, under the 80 a name may hold. */
const CAP_NAME = "Hidden Pit under the Collapsed Stair of the Sunless Citadel's Lowest Vault";

/**
 * f4-pill-cap: the pit renamed past the cap a board pill's text takes,
 * its pill checked against the board's visible part as drawn (pillLines),
 * then its name put back. A pill's text is capped to the board at every
 * size (D-261221-001), and this is the rendered check a geometry test
 * cannot make: a cap that placement reads and the drawing does not shows
 * here. The board names traps from a zoom (traps/rules.ts trapNameShown),
 * so where the fitted board is too small for names the wheel zooms in at
 * the pit until its name draws.
 */
async function pillCapScreen(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  // The screens before this one can come back from another scene, which opens this one closer, or with a trap's card up, which Fit the map keeps clear of.
  await settleTraps();
  await settledCardsLeave(page);
  await pressFit(page);
  const name = dmSocket.state?.traps?.[run.traps.pit]?.name ?? "Hidden Pit";
  await ops.send({ t: "trap.update", trapId: run.traps.pit, patch: { name: CAP_NAME } });
  try {
    await waitFor("the long name on the DM's copy", () => (dmSocket.state?.traps?.[run.traps.pit]?.name === CAP_NAME ? true : null));
    const pit = () => pagePoint(page, BOUNDS, { x: 11, y: 6 });
    const drawn = async () => (await pillLines(page, "probe", { points: [{ words: CAP_NAME.slice(0, 16), at: await pit() }] })).matched.length > 0;
    for (let i = 0; i < 6 && !(await drawn()); i++) {
      // The pit's top edge can stand under the turn band, which would take the wheel, so the map moves it clear first.
      await clearAt(page, { x: 11, y: 6.5 });
      const at = await pit();
      await page.mouse.move(at.x, at.y + 8);
      await page.mouse.wheel(0, -240);
    }
    await sweep.pills(page, "f4-pill-cap", { points: [{ words: CAP_NAME.slice(0, 16), at: await pit(), required: true }], needPills: true });
    // A pill slides to keep PILL_EDGE_PX from the board's sides, and a capped name keeps that room too once its cap counts the board. A name that only fits the board does not: at 320 x 568 at 130% the pit's 315 px pill stood 0.8 px from the board's right side, inside it, so pillLines read nothing.
    const room = await page.evaluate((words) => {
      type KRect = { x: number; y: number; width: number; height: number };
      type KLabel = { isVisible(): boolean; getText(): { text(): string } | undefined; getTag(): { getClientRect(o: { skipStroke: boolean }): KRect } | undefined };
      type KStage = { container(): { getBoundingClientRect(): { left: number; right: number } }; find(s: string): KLabel[] };
      const g = globalThis as unknown as { Konva?: { stages: KStage[] }; innerWidth: number };
      const stage = g.Konva?.stages[0];
      const tag = stage?.find("Label").find((l) => l.isVisible() && (l.getText()?.text() ?? "").startsWith(words))?.getTag();
      if (!stage || !tag) return null;
      const host = stage.container().getBoundingClientRect();
      const r = tag.getClientRect({ skipStroke: true });
      const round = (n: number) => Math.round(n * 10) / 10;
      return { width: round(r.width), left: round(host.left + r.x - Math.max(0, host.left)), right: round(Math.min(g.innerWidth, host.right) - (host.left + r.x + r.width)) };
    }, CAP_NAME.slice(0, 16));
    if (room) {
      console.log(`${sweep.at} f4-pill-cap: the pit's pill is ${room.width} px wide, ${room.left} and ${room.right} px in from the board's sides`);
      if (Math.min(room.left, room.right) < PILL_EDGE_PX - LIMIT_PX) await sweep.add(page, "f4-pill-cap", [`${sweep.at} f4-pill-cap: the pit's capped pill keeps ${room.left} and ${room.right} px from the board's sides, under the ${PILL_EDGE_PX} a pill keeps`]);
    }
  } finally {
    await ops.send({ t: "trap.update", trapId: run.traps.pit, patch: { name } });
  }
}

/** fl6 at one pair: the shape picker's width with and without a scrollbar, and the question before forgetting a saved room. */
function shapePickerTest(size: Size, scale: number): void {
  test(`fl6-${size.name}-${scale}. stable shape picker width and confirmation before forgetting a saved room at ${Math.round(scale * 100)}%`, async () => {
    const sweep = new Sweep(`${size.name}-${Math.round(scale * 100)}`);
    const page = await dmPageFor(size);
    page.setDefaultTimeout(10_000);
    await openAt(page, size, scale);
    await shapeScrollbarScreen(sweep, page, size, scale);
    try {
      await forgetRoomScreen(sweep, page);
      assert.deepEqual(sweep.lines, [], "FL-6 screens out of line");
    } finally {
      // Later steps observe room ops through this page's socket, which Home closes.
      await openAt(page, size, scale);
    }
  });
}

/** Exercise the real filter with classic scrollbars, including on hosts that normally draw overlay scrollbars. */
async function shapeScrollbarScreen(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  const panel = await thornsPage(page);
  const fold = foldLine(panel, "Stat block");
  if (await fold.getAttribute("aria-expanded") === "false") await fold.click();
  await panel.getByRole("button", { name: "Take a shape…", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Take a shape", exact: true });
  await picker.getByRole("button", { name: "Choose known forms…", exact: true }).waitFor();
  // Adopt the test sheet because the app's CSP rejects inline style elements.
  const classic = await page.evaluateHandle(() => {
    type Sheet = { replaceSync(css: string): void };
    const browser = globalThis as unknown as { CSSStyleSheet: new () => Sheet; document: { adoptedStyleSheets: Sheet[] } };
    const sheet = new browser.CSSStyleSheet();
    sheet.replaceSync('dialog[aria-label="Take a shape"] > section > div::-webkit-scrollbar { width: 16px; height: 16px; }');
    browser.document.adoptedStyleSheets = [...browser.document.adoptedStyleSheets, sheet];
    return sheet;
  });
  try {
    const search = picker.getByRole("searchbox", { name: "Search creatures" });
    const body = picker.locator(":scope > section > div").first();
    const metrics = () => body.evaluate((node) => {
      const el = node as unknown as { clientWidth: number; offsetWidth: number; clientHeight: number; scrollHeight: number; firstElementChild: { getBoundingClientRect(): { width: number; left: number } } };
      const content = el.firstElementChild.getBoundingClientRect();
      return { width: content.width, left: content.left, gutter: el.offsetWidth - el.clientWidth, scrolls: el.scrollHeight > el.clientHeight + 1 };
    });
    const shortList = async () => {
      await search.fill("riding horse");
      await picker.getByRole("button", { name: /^Riding Horse/ }).first().waitFor();
      await waitFor("one matching creature", async () => (await picker.getByRole("listitem").count()) === 1 || null);
    };
    await shortList();
    const short = await metrics();
    if (size.name === "1440x900" && scale === 1) assert.equal(short.scrolls, false, "the short list must not need a scrollbar on desktop");
    await sweep.measure(page, "fl6-shapes-short", picker);
    await picker.getByRole("checkbox", { name: "Beasts only" }).uncheck();
    await picker.getByRole("combobox").selectOption("");
    await search.fill("");
    await waitFor("the full creature list", async () => (await picker.getByRole("listitem").count()) > 10 || null);
    await waitFor("the long creature list scrolls", async () => (await metrics()).scrolls || null);
    const long = await metrics();
    assert.ok(long.gutter >= 15, "classic scrollbars must consume real layout space in this check");
    assert.ok(Math.abs(short.width - long.width) <= LIMIT_PX, `content width changed from ${short.width} to ${long.width}`);
    assert.ok(Math.abs(short.left - long.left) <= LIMIT_PX, "the content's left edge stays put");
    await sweep.measure(page, "fl6-shapes-long", picker);
    await shots.take(page, `alignment-${sweep.at}-fl6-shapes-long`);
    await shortList();
    assert.ok(Math.abs((await metrics()).width - short.width) <= LIMIT_PX, "clearing the long list keeps the same width too");
  } finally {
    await classic.evaluate((sheet) => {
      const doc = (globalThis as unknown as { document: { adoptedStyleSheets: unknown[] } }).document;
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((entry) => entry !== sheet);
    });
    await classic.dispose();
    await picker.getByRole("button", { name: "Close Take a shape", exact: true }).click();
    await picker.waitFor({ state: "detached" });
  }
}

/** Whether this file's run has checked what Forget and each dismissal do, which no size or scale changes. */
let forgetChecked = false;

/**
 * Forget is local only, and each dismissal leaves the saved entry and
 * sign-in intact. Checked once a file, at its first size: every later
 * size and scale measures the question's layout alone, once, and puts it
 * away with Cancel (FL6-C, suite time).
 */
async function forgetRoomScreen(sweep: Sweep, page: Page): Promise<void> {
  await page.goto(`${server.origin}/`);
  const opener = page.getByRole("button", { name: `Forget ${run.roomName}…`, exact: true });
  await opener.waitFor();
  const question = page.getByRole("dialog", { name: `Forget ${run.roomName}?`, exact: true });
  if (forgetChecked) {
    await opener.click();
    await question.waitFor();
    await sweep.measure(page, "fl6-forget-room", question);
    await shots.take(page, `alignment-${sweep.at}-fl6-forget-room`);
    await question.getByRole("button", { name: "Cancel", exact: true }).click();
    await question.waitFor({ state: "detached" });
    return;
  }
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("rvtt.rooms") ?? "[]") as { roomId: string }[]);
  const before = await saved();
  for (const dismissal of ["Cancel", "Escape"] as const) {
    await opener.focus();
    await opener.press("Enter");
    await question.waitFor();
    assert.deepEqual(await saved(), before, "opening the question changes no saved room");
    assert.match(await question.innerText(), /It only leaves this device's list\. The room itself stays\./);
    await sweep.measure(page, "fl6-forget-room", question);
    if (dismissal === "Escape") await page.keyboard.press("Escape");
    else await question.getByRole("button", { name: "Cancel", exact: true }).click();
    await question.waitFor({ state: "detached" });
    assert.deepEqual(await saved(), before, `${dismissal} keeps every saved room`);
    assert.equal(await opener.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el), true, "dismissal returns focus to Forget");
  }
  await opener.click();
  await question.waitFor();
  await shots.take(page, `alignment-${sweep.at}-fl6-forget-room`);
  await pressSettled();
  await question.getByRole("button", { name: "Forget room", exact: true }).click();
  await question.waitFor({ state: "detached" });
  await opener.waitFor({ state: "detached" });
  assert.deepEqual(await saved(), before.filter((r) => r.roomId !== run.roomId), "only the confirmed room leaves this device's list");
  await page.reload();
  await page.getByRole("heading", { name: "Join a room", exact: true }).waitFor();
  assert.equal(await opener.count(), 0, "the room stays forgotten after reload");
  const me = await page.context().request.get(`${server.origin}/api/rooms/${run.roomId}/me`);
  assert.equal(me.status(), 200, "forgetting neither deletes the server room nor signs this device out");
  forgetChecked = true;
}

/** FL5: the production SideTabs, Popover and Menu mounted together, including phone widths where Room uses the Panels sheet. */
function moreMenuTest(size: Size, scale: number, at: string): void {
  test(`fl5-b. More at ${at}: whole labels, viewport gutter and scrolling without a scrollbar`, async () => {
    await dmPageFor(size);
    const page = await dmContext.newPage();
    const sweep = new Sweep(at);
    try {
      await page.setViewportSize({ width: size.width, height: size.height });
      await moreMenuFixture(page, server.origin, scale);
      const opener = page.getByRole("tablist", { name: "Panels" }).locator('[aria-haspopup="menu"]');
      await opener.click();
      const menu = page.getByRole("menu", { name: "More panels" });
      const box = page.locator("[data-rvtt-popover]");
      await menu.waitFor();
      const edges = await menu.evaluate((el) => {
        type Element = { getBoundingClientRect(): { left: number; right: number }; getAttribute(name: string): string | null; querySelectorAll(selector: string): ArrayLike<Element> };
        const root = el as unknown as Element;
        const rect = root.getBoundingClientRect();
        return Array.from(root.querySelectorAll('[role="group"], [role^="menuitem"]')).map((part) => {
          const box = part.getBoundingClientRect();
          return { role: part.getAttribute("role"), left: box.left - rect.left, right: box.right - rect.right };
        });
      });
      assert.ok(edges.some((edge) => edge.role === "group") && edges.some((edge) => edge.role?.startsWith("menuitem")), "the menu must contain both group and item boxes");
      assert.ok(edges.every((edge) => Math.abs(edge.left) <= LIMIT_PX && Math.abs(edge.right) <= LIMIT_PX), `${at}: group and item boxes must share the menu's edges: ${JSON.stringify(edges)}`);
      await sweep.measure(page, "fl5-more-fixture", box);
      if (sweep.lines.length) console.error(sweep.lines.join("\n"));
      const wrapped = await menu.locator('[role^="menuitem"]').evaluateAll((items) => {
        type Item = { children: ArrayLike<{ textContent: string | null; getAttribute(name: string): string | null; ownerDocument: { createRange(): { selectNodeContents(node: unknown): void; getClientRects(): ArrayLike<{ top: number }> } } }> };
        return (items as unknown as Item[]).flatMap((item) => {
          const label = Array.from(item.children).find((child) => child.getAttribute("aria-hidden") !== "true" && child.textContent?.trim());
          if (!label) return ["missing label"];
          const range = label.ownerDocument.createRange();
          range.selectNodeContents(label);
          const rects = Array.from(range.getClientRects());
          return rects.some((rect) => Math.abs(rect.top - rects[0]!.top) > 1) ? [label.textContent] : [];
        });
      });
      assert.deepEqual(wrapped, [], `${at}: a normal menu label wrapped despite room for its whole row`);
      const placed = await box.boundingBox();
      assert.ok(placed && placed.x >= POPOVER_GUTTER * scale - 1 && placed.x + placed.width <= size.width - POPOVER_GUTTER * scale + 1, `${at}: the menu exceeds its viewport gutter`);
      await shots.take(page, `fl5-more-${at}`);

      // A short containing panel guarantees the scrolling path even on a tall desktop.
      await page.locator("aside").evaluate((el) => {
        (el as unknown as { style: { height: string } }).style.height = "280px";
        const win = globalThis as unknown as { dispatchEvent(event: unknown): void; Event: new (type: string) => unknown };
        win.dispatchEvent(new win.Event("resize"));
      });
      await box.getByText("Scroll for more", { exact: true }).waitFor();
      assert.deepEqual(await popoverScrollbarLines(box, at), []);
      const scrollTop = () => box.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
      const resetScroll = () => box.evaluate((el) => { (el as unknown as { scrollTop: number }).scrollTop = 0; });
      await box.hover();
      await page.mouse.wheel(0, 100);
      await waitFor(`${at}: the hidden-scrollbar menu scrolls by wheel`, async () => (await scrollTop()) > 0 || null);
      await resetScroll();
      await opener.press("ArrowDown");
      await page.keyboard.press("End");
      await waitFor(`${at}: End scrolls to the last item`, async () => (await scrollTop()) > 0 || null);
      assert.equal(await menu.locator('[role^="menuitem"]').last().evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement), true);
      assert.deepEqual(await popoverScrollbarLines(box, `${at} at the bottom`), []);
      if (size.touch) {
        // Start touch in a fresh scroller, after it paints, so the wheel and focus scrolls above cannot still be settling on the compositor.
        await page.keyboard.press("Escape");
        await opener.click();
        await box.getByText("Scroll for more", { exact: true }).waitFor();
        await box.evaluate(async () => {
          const win = globalThis as unknown as { requestAnimationFrame(callback: () => void): void };
          await new Promise<void>((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
        });
        assert.equal(await scrollTop(), 0, "the fresh menu starts at the top before touch");
        await shots.take(page, `fl5-more-${at}-before-touch`);
        const swipe = await box.evaluate((el) => {
          type Box = { getBoundingClientRect(): { left: number; top: number; width: number; height: number }; contains(node: unknown): boolean; ownerDocument: { elementFromPoint(x: number, y: number): unknown } };
          const box = el as unknown as Box;
          const rect = box.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const from = { x, y: rect.top + rect.height * 0.75 };
          const to = { x, y: rect.top + rect.height * 0.25 };
          return { from, to, inside: box.contains(box.ownerDocument.elementFromPoint(from.x, from.y)) };
        });
        assert.ok(swipe.inside, `${at}: the touch must start inside the scroller`);
        const cdp = await dmContext.newCDPSession(page);
        try {
          await touchSwipe(cdp, swipe.from, swipe.to, { steps: 12, everyMs: 30 });
          await waitFor(`${at}: the hidden-scrollbar menu scrolls by touch`, async () => (await scrollTop()) > 0 || null);
          assert.equal(await opener.getAttribute("aria-expanded"), "true", `${at}: touch scrolling must leave the menu open`);
          assert.equal(await menu.count(), 1, `${at}: touch scrolling must not activate an item`);
        } finally {
          await cdp.detach();
        }
      }

      // Ordinary words wrap onto their own lines. Only a word wider than the whole cap breaks inside itself.
      // A pointer open keeps focus on More through a swipe. Enter the menu before Home, which would otherwise choose the tab strip's first tab and close the menu.
      assert.equal(await opener.getAttribute("aria-expanded"), "true", `${at}: the menu must remain open before the label checks`);
      await opener.press("ArrowDown");
      assert.equal(await menu.evaluate((el) => {
        const menu = el as unknown as { contains(node: unknown): boolean; ownerDocument: { activeElement: unknown } };
        return menu.contains(menu.ownerDocument.activeElement);
      }), true, `${at}: Home must be sent inside the menu`);
      await page.keyboard.press("Home");
      await resetScroll();
      for (const [index, words] of ["Show every creature in the encounter before opening another panel", "W".repeat(80), "W".repeat(80)].entries()) {
        const caseName = index === 0 ? "long-phrase" : index === 1 ? "unbroken-word" : "grouped-unbroken-word";
        const item = index < 2 ? menu.getByRole("menuitemcheckbox") : menu.getByRole("group", { name: "Prepare" }).getByRole("menuitemradio").first();
        await item.evaluate((el, text) => {
          type Label = { textContent: string | null; getAttribute(name: string): string | null };
          const item = el as unknown as { children: ArrayLike<Label> };
          const label = Array.from(item.children).find((child) => child.getAttribute("aria-hidden") !== "true" && child.textContent?.trim());
          if (!label) throw new Error("FL5 checkbox label is missing");
          label.textContent = text;
        }, words);
        await page.locator("aside").evaluate((el, height) => {
          (el as unknown as { style: { height: string } }).style.height = `${height}px`;
          const win = globalThis as unknown as { dispatchEvent(event: unknown): void; Event: new (type: string) => unknown };
          win.dispatchEvent(new win.Event("resize"));
        }, 281 + index);
        const label = item.getByText(words, { exact: true });
        await label.waitFor();
        await item.scrollIntoViewIfNeeded();
        await shots.take(page, `fl5-more-${at}-${caseName}`);
        assert.deepEqual(await menuWordLines(box, `${at} ${caseName}`), []);
        const capped = await box.boundingBox();
        assert.ok(capped && capped.x >= POPOVER_GUTTER * scale - 1 && capped.x + capped.width <= size.width - POPOVER_GUTTER * scale + 1, `${at} ${caseName}: the long label exceeds the gutter`);
        const widths = await Promise.all([box, item, label].map((part) => part.evaluate((el) => {
          const part = el as unknown as { scrollWidth: number; clientWidth: number };
          return { scroll: part.scrollWidth, client: part.clientWidth };
        })));
        assert.ok(widths.every((width) => width.scroll <= width.client + 1), `${at} ${caseName}: the popover, item and label must not scroll sideways: ${JSON.stringify(widths)}`);
      }
      assert.equal(sweep.lines.length, 0, sweep.lines.join("\n"));
    } finally {
      await page.close();
    }
  });
}

/** pl3-b13: the combat controls' screens at the lane rule's smallest screen. */
export function combatSmallTest(): void {
  test(`pl3-b${SIZE_STEPS + 1}. at 480 x 320 at 130%, on touch: the combat controls' screens within ${LIMIT_PX} px`, async () => {
    const sweep = new Sweep("480x320-130");
    try {
      await resetThorn();
      await restartFight();
      const page = await dmPageFor(COMBAT_SMALL);
      page.setDefaultTimeout(10_000);
      // The DM's copy of the room first, so the combat fight replaces the sweep's own.
      await openAt(page, COMBAT_SMALL, 1.3);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await combatScreens(sweep, page, COMBAT_SMALL, 1.3);
      console.log(`480x320-130: measured ${[...sweep.seen].join(", ")}`);
    } finally {
      sweep.tally();
    }
    const { lines } = sweep;
    assert.equal(lines.length, 0, `${lines.length} lines out of line at 480x320-130:\n${lines.join("\n")}`);
  });
}

/** pl3-b14: the scrolling strip. */
export function restScrollsTest(): void {
  test(`pl3-b${SIZE_STEPS + 2}. the scrolling strip at its top and after Scroll for more, at 375 x 667 with a roll card and in 320 x 440 and 320 x 360 windows at 130%, within ${LIMIT_PX} px (docs/design/design-v1-bar-compact.md 5.4)`, async () => {
    const sweep = new Sweep("rest-scrolls");
    try {
      // No fight, whose turn band would leave these windows too short for the strip.
      await ops.endFight();
      await resetThorn();
      for (const [size, scale, card] of [
        [{ name: "375x667", width: 375, height: 667, touch: true }, 1, true],
        [{ name: "320x440", width: 320, height: 440, touch: true }, 1.3, false],
        [{ name: "320x360", width: 320, height: 360, touch: true }, 1.3, false],
      ] as const) {
        const at = atName({ size, scale });
        await openAt(pat, size, scale);
        const id = uuidv7();
        if (card) {
          await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
          await pat.getByRole("dialog", { name: "The DM asks for a roll" }).waitFor();
        }
        try {
          // The card stands over the map's middle on this phone, so Thorn stands a few rows up first, where the map takes his tap. The strip's clearing move then clears his label.
          let thornAt = { x: 5, y: 5 };
          if (card) {
            for (const y of [5, 4, 3, 2, 1, 0]) {
              const cell = { x: 5, y };
              if (!(await canvasAt(pat, cell))) continue;
              thornAt = cell;
              break;
            }
            await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: thornAt.x, y: thornAt.y, elevation: 0 } });
            await waitFor("Thorn clear of the card", () => (dmSocket.state?.tokens[run.ids.thorn]?.y === thornAt.y ? true : null));
            await pat.waitForTimeout(300);
          }
          const strip = await selectToken(pat, "Thorn", thornAt);
          if (!strip) {
            await sweep.missing(pat, `rest-scrolls ${at}`, "a tap on Thorn opened no window");
            continue;
          }
          if ((await strip.getAttribute("data-bar-state")) !== "scrolls") {
            await sweep.missing(pat, `rest-scrolls ${at}`, `the bar is ${await strip.getAttribute("data-bar-mode")} and ${await strip.getAttribute("data-bar-state")}, not a strip that scrolls`);
            continue;
          }
          await sweep.measure(pat, "rest-scrolls", strip);
          await strip.getByRole("button", { name: "Scroll for more", exact: true }).click();
          await pat.waitForTimeout(400);
          await sweep.measure(pat, "rest-scrolls", strip);
          await shots.take(pat, `alignment-rest-scrolls-${at}`);
        } finally {
          await escapeAll(pat);
          if (card) {
            await ops.send({ t: "roll.close", rollIds: [id] });
            await resetThorn();
          }
        }
      }
    } finally {
      sweep.tally();
    }
    assert.equal(sweep.lines.length, 0, `${sweep.lines.length} lines out of line in the scrolling strip:\n${sweep.lines.join("\n")}`);
  });
}

/** The icon pass and follow-up round headers need the same fight in separate rooms. */
export function iconFightTest(): void {
  test("ic2-a. the second icon pass's fight: Thorn at level 7 with a stat block and a counted Hex, Wren a druid with known forms, Exhaustion 2 and Poisoned, the goblin hidden, locked and its name hidden, and the turn timer on", async () => {
    await ic2Start();
    await waitFor("Wren on the DM's copy", () => (dmSocket.state?.tokens[run.ids.wren] ? true : null));
  });
}

/** ic2-b1 to ic2-b7: the second icon pass, in its own fight. */
export function iconPassTests(): void {
  iconFightTest();

  for (const [i, { size, scale }] of IC2_AT.entries()) {
    const at = `ic2-${size.name}-${Math.round(scale * 100)}`;
    test(`ic2-b${i + 1}. at ${size.width} x ${size.height} at ${Math.round(scale * 100)}%: the pass's icons draw no new line, row or cut, within ${LIMIT_PX} px (docs/design/design-v1-icons-2.md 15)`, async () => {
      const sweep = new Sweep(at);
      const page = await dmPageFor(size);
      page.setDefaultTimeout(10_000);
      await openAt(page, size, scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await ic2Screens(sweep, page, size, scale);
      console.log(`${at}: measured ${[...sweep.seen].join(", ")}`);
      assert.equal(sweep.lines.length, 0, `${sweep.lines.length} lines out of line at ${at}:\n${sweep.lines.join("\n")}`);
    });
  }
}

/** pl3-c, after a file's size steps: the screens that show only at some sizes, at that file's count. */
export function someSizesTest(file: SizesFile): void {
  test("pl3-c. the screens that show only at some sizes showed at as many as the polish pass found, and each trap name's pointer was read", () => {
    const short = Object.entries(SOME_SIZES)
      .filter(([screen, sizes]) => (seenAt.get(screen) ?? 0) < sizes[file])
      .map(([screen, sizes]) => `${screen}: ${seenAt.get(screen) ?? 0} of ${sizes[file]} sizes`);
    assert.deepEqual(short, [], "screens that showed at fewer sizes than the polish pass found");
  });
}

/** pl3-d: no page logged an error, in all the file's steps so far. */
export function noErrorsTest(): void {
  test("pl3-d. no page logged an error", () => {
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.pat.errors, [], "Pat's page logged errors");
  });
}

/**
 * The pairs past 130% that the follow-up and settings files add to a size
 * (D-261220-023): a 390 px phone at 150%, the size it shows, and the desk
 * at 200%. The icon and confirms files keep today's pairs (FU30_BASE).
 */
const FOLLOWUP_LARGE: Readonly<Record<string, readonly number[]>> = { "390x844": [1.5], "1440x900": [2] };
/** A size's interface sizes in the follow-up and settings files: 100% and 130%, and its pair from FOLLOWUP_LARGE. */
const followupScales = (name: string): number[] => [...SCALES, ...(FOLLOWUP_LARGE[name] ?? [])];
/** Follow-up batch 30's pairs before the large sizes: 390 x 844, 320 x 568 and 1440 x 900 at 100% and 130%, touch ones first. */
const FU30_BASE: Pair[] = ["390x844", "320x568", "1440x900"].flatMap((name) => SCALES.map((scale) => ({ size: sizeNamed(name), scale })));

/*
 * Follow-up batch 30's roots, run after the second icon pass, whose fight
 * the round header needs: the round header's words clear of its buttons
 * (ICONS2B-OPUS-06), the token window's summary lines (LP21-BAR-3) and
 * the D&D Beyond review (DDBRES-ALIGN).
 */
const FU30_AT: Pair[] = ["390x844", "320x568", "1440x900"].flatMap((name) => followupScales(name).map((scale) => ({ size: sizeNamed(name), scale })));
/** The summary's sizes: FU30_AT's, and live play 21's others, where its lines left a unit alone, touch ones first. */
const SUMMARY_AT: Pair[] = [
  ...FU30_AT.filter((at) => at.size.touch),
  ...[1, 1.3].map((scale) => ({ size: { name: "430x932", width: 430, height: 932, touch: true }, scale })),
  ...[1, 1.3].map((scale) => ({ size: { name: "1180x820", width: 1180, height: 820, touch: true }, scale })),
  ...FU30_AT.filter((at) => !at.size.touch),
  { size: IC2_DESK, scale: 1 },
];

/** fu30-a to fu30-d, in the icon pass's fight, and the app icon's places, appicon-a. */
export function fu30Tests(): void {
  test("fu40-c-admin. the current HomeHeader accepts a full action row and reports a deliberately orphaned Admin action", async () => {
    const page = await dmContext.newPage();
    try {
      await page.route("**/api/admin/storage", (route) => route.fulfill({ json: {
        volume: null, databaseBytes: 0, images: { count: 0, bytes: 0 },
        cleanup: { waiting: { count: 0, bytes: 0 }, trash: { files: 0, bytes: 0 } },
        backup: { last: null, lastGood: null, warning: null },
      } }));
      await page.route("**/api/admin/rooms", (route) => route.fulfill({ json: { rooms: [] } }));
      for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) for (const zoom of [1, 1.3]) {
        await page.setViewportSize(size);
        await page.goto(`${server.origin}/admin`);
        // Found by its actions, not its title: the fixture below renames the title, and a locator found by the old one would match nothing, so the measurement must keep the same required root.
        const header = page.locator("header").filter({ has: page.getByRole("button", { name: "Refresh", exact: true }) });
        await header.getByRole("heading", { name: "Server admin", exact: true }).waitFor();
        await page.evaluate(async () => { await (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready; });
        await header.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, zoom);
        const at = `fu40-c Admin ${size.width}px ${zoom * 100}%`;
        assert.deepEqual(alignmentLines(await measureAlignment(header), at), [], `${at}: current shared header`);
        // Keep the real shared layout, icon and actions. A short title leaves room for the actions beside it alone.
        const wrapped = await header.evaluate((el) => {
          type El = { textContent: string; style: { flex: string; width: string }; children: ArrayLike<El>; querySelector(s: string): El; currentCSSZoom: number; getBoundingClientRect(): { width: number; top: number; bottom: number }; ownerDocument: { createRange(): { selectNodeContents(e: El): void; getBoundingClientRect(): { width: number } }; defaultView: { getComputedStyle(e: El): { columnGap: string } } } };
          const node = el as unknown as El;
          const title = node.querySelector("h1");
          title.textContent = "Admin";
          const actions = Array.from(node.children).at(-1)!;
          actions.style.flex = "0 0 auto";
          const range = node.ownerDocument.createRange();
          range.selectNodeContents(title);
          const z = node.currentCSSZoom;
          const gap = parseFloat(node.ownerDocument.defaultView.getComputedStyle(node).columnGap);
          node.style.width = `${Math.ceil((range.getBoundingClientRect().width + actions.getBoundingClientRect().width) / z + gap + 2)}px`;
          return actions.getBoundingClientRect().top >= title.getBoundingClientRect().bottom && actions.getBoundingClientRect().width < node.getBoundingClientRect().width - 1;
        });
        assert.ok(wrapped, `${at}: the negative fixture really orphaned its action group`);
        assert.ok((await measureAlignment(header)).some((f) => f.check === "wrap-orphan"), `${at}: the orphan must be reported`);
        await header.locator(":scope > div").last().evaluate((el) => { (el as unknown as { style: { flex: string } }).style.flex = "1 0 auto"; });
        assert.deepEqual(alignmentLines(await measureAlignment(header), at), [], `${at}: intentional full-width action row`);
      }
    } finally {
      await page.close();
    }
  });

  test(`fu30-a. the round header's words and number, and its clock, never sit under Previous or Next, nor are cut, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, and with an overtime turn's clock at 390 x 844 at 130%, within ${LIMIT_PX} px (ICONS2B-OPUS-06, FU30-OPUS-1)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      await dmBudgetFor(1);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await openTracker(page);
      const header = page.locator(TURN_BOX).first();
      await sweep.add(page, "fu30-round", await roundLines(header, sweep.at));
      await sweep.measure(page, "fu30-round", header.locator(":scope > div").first());
      await shots.take(page, `alignment-fu30-round-${sweep.at}`);
      await closeSheets(page);
      lines.push(...sweep.lines);
    }
    // An overtime turn's clock, wider than "Round N": "Time's up +0:01" is as wide as "Time's up +1:05", since its figures are all one width (FU30-OPUS-1).
    const over = FU30_AT.find((at) => at.size.width === 390 && at.scale === 1.3)!;
    const fight = dmSocket.state!.encounter!;
    const was = fight.activeEntryId!;
    await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
    try {
      // A new turn, so its 2 s run out at once.
      await turnTo(fight.entries.find((e) => e.id !== was)!.id);
      const sweep = new Sweep(`${atName(over)}-overtime`);
      const page = await dmPageFor(over.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, over.size, over.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await openTracker(page);
      const header = page.locator(TURN_BOX).first();
      if (!(await shows(header.getByRole("timer", { name: /^Turn time is up, \+\d:\d\d over$/ })))) await sweep.missing(page, "fu30-round-overtime", "the turn's clock never ran over");
      await sweep.add(page, "fu30-round-overtime", await roundLines(header, sweep.at));
      await sweep.measure(page, "fu30-round-overtime", header.locator(":scope > div").first());
      await shots.take(page, `alignment-fu30-round-${sweep.at}`);
      await closeSheets(page);
      lines.push(...sweep.lines);
    } finally {
      await ops.send({ t: "room.update", settings: { turnTimerSec: 300 } });
      await turnTo(was);
    }
    assert.deepEqual(lines, [], "the round header out of line");
  });

  test(`fu30-b. the token window's summary lines leave no unit alone: the saves three and three, and Speed, Passive Perception and the sheet link together, for an adult red dragon, a mage, a panther and Thorn as the DM and Pat see him, expanded on phones and in More stats where the bar is short, and beside a sideways phone's sheet with the elevation badge, within ${LIMIT_PX} px (LP21-BAR-3, D-261024-42, FU30-OPUS-3)`, async () => {
    await ops.endFight();
    const made = { dragon: uuidv7(), mage: uuidv7(), panther: uuidv7(), scout: uuidv7() };
    const creatures = [
      { id: made.dragon, name: "Summary Dragon", size: "huge", at: { x: 16, y: 8 }, tap: { x: 17, y: 9 }, actor: srdActor("adult-red-dragon"), saves: true },
      { id: made.mage, name: "Summary Mage", size: "medium", at: { x: 1, y: 9 }, tap: { x: 1, y: 9 }, actor: srdActor("mage"), saves: true },
      // Live play 21's panther: temporary HP and a long speed beside the HP, and no block to give saves.
      { id: made.panther, name: "Panther", size: "medium", at: { x: 11, y: 10 }, tap: { x: 11, y: 10 }, actor: actor({ ac: 13, hp: { cur: 40, max: 40, temp: 6 }, speeds: { walk: 50, climb: 40 }, passivePerception: 15 }), saves: false },
    ];
    // Numbers short enough to leave the sheet link room beside them, but not the elevation badge after it.
    const scout = { name: "Summary Scout", at: { x: 13, y: 10 } };
    const sheetUrl = ddbSheetUrl(DDB_THORN);
    const lines: string[] = [];
    try {
      for (const c of creatures) await ops.send({ t: "token.create", token: { id: c.id, sceneId: run.sceneId, kind: "monster", name: c.name, size: c.size, ...c.at, visibility: "all", disposition: "hostile", actor: { inline: c.actor } } });
      await ops.send({ t: "token.create", token: { id: made.scout, sceneId: run.sceneId, kind: "monster", name: scout.name, size: "medium", ...scout.at, elevation: 10, visibility: "all", disposition: "hostile", actor: { inline: actor({ ac: 9, hp: { cur: 7, max: 7, temp: 0 }, sheetUrl }) } } });
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl } } });
      await waitFor("the summary's creatures", () => ([...creatures.map((c) => c.id), made.scout].every((id) => dmSocket.state?.tokens[id]) ? true : null));
      for (const at of SUMMARY_AT) {
        const sweep = new Sweep(atName(at));
        await dmBudgetFor(1);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // Thorn with his sheet link too, so a mouse window measures one (FU30-OPUS-8).
        for (const c of [...creatures, { name: "Thorn", tap: { x: 5, y: 5 }, saves: false }]) await summaryScreen(sweep, page, c, c.saves || at.size.touch);
        lines.push(...sweep.lines);
      }
      // Thorn's sheet link as his player sees it, after his Speed and Passive Perception.
      for (const at of SUMMARY_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await summaryScreen(sweep, pat, { name: "Thorn", tap: { x: 5, y: 5 }, saves: false }, at.size.touch);
        lines.push(...sweep.lines);
      }
      // Docked beside a sideways phone's sheet, the window is too narrow for the elevation badge in its header, so the badge ends the vitals line (barDock.ts headerLayout).
      const narrow = { size: { name: "667x375", width: 667, height: 375, touch: true }, scale: 1.3 };
      const sweep = new Sweep(atName(narrow));
      const screen = "window-summary-beside-sheet";
      const page = await dmPageFor(narrow.size);
      await openAt(page, narrow.size, narrow.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await closeSheets(page);
      await escapeAll(page);
      const bar = (await canvasAt(page, scout.at)) ? await selectToken(page, scout.name, scout.at) : null;
      if (!bar) await sweep.missing(page, screen, `${scout.name}'s cell is covered, or a tap on it opened no window`);
      else {
        await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Outliner", exact: true }).click();
        await page.locator('section[aria-label="Outliner"]').waitFor();
        if (!(await shows(bar.locator("[data-vitals]").getByText("↑10 ft", { exact: true })))) await sweep.missing(page, screen, "the elevation badge never left the window's header for the vitals line");
        await sweep.measure(page, screen, bar.locator("[data-vitals]"));
        await shots.take(page, `alignment-fu30-${sweep.at}-${screen}`);
        await closeSheets(page);
        await escapeAll(page);
      }
      lines.push(...sweep.lines);
    } finally {
      for (const id of Object.values(made)) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: null } } }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the summary lines out of line");
  });

  test(`fu30-c. the D&D Beyond review with class resources, 14 read and 12 kept, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, its Class resources group folded and open, within ${LIMIT_PX} px (docs/design/design-v1-ddb-resources.md 6.3, DDBRES-ALIGN)`, async () => {
    // Thorn linked to D&D Beyond, whose answer Pat's page gets from here: no request leaves the machine.
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: ddbSheetUrl(DDB_THORN) } } });
    await pat.route("**/api/rooms/*/ddb-import", (route) => route.fulfill({ status: 200, json: { fill: readDdbCharacter(ddbThorn(), () => uuidv7()) } }));
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        const review = await openThornResync(pat);
        if (!review) {
          await sweep.missing(pat, "fu30-ddb-review", "Thorn's Stat block showed no Re-sync from D&D Beyond");
          lines.push(...sweep.lines);
          continue;
        }
        await review.getByText(/^Read from D&D Beyond: /).waitFor();
        await review.getByText("D&D Beyond has 14 class resources for Thorn, more than the 12 a character holds, so 2 were not read. Class resources here that they would change stay as they are.", { exact: true }).waitFor();
        await sweep.measure(pat, "fu30-ddb-review", review);
        const group = foldLine(review, "Class resources");
        if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
        await review.getByText("Adds Knack 12: 2 uses, back on a Long Rest", { exact: true }).waitFor();
        await sweep.measure(pat, "fu30-ddb-review-resources", review);
        await shots.take(pat, `alignment-fu30-${sweep.at}-ddb-review`);
        await review.getByRole("button", { name: "Cancel", exact: true }).click();
        await review.waitFor({ state: "detached" });
        await closeSheets(pat);
        await escapeAll(pat);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.unroute("**/api/rooms/*/ddb-import");
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: null } } });
    }
    assert.deepEqual(lines, [], "the D&D Beyond review out of line");
  });

  test("fu30-d. no page logged an error in follow-up batch 30's steps", () => {
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.pat.errors, [], "Pat's page logged errors");
  });

  /*
   * The app icon's places (D-261025-16), measured since its look changed
   * from a disc to the iOS app icon shape: Home's header, the docs pages'
   * bar and About's header, at FU30_AT's sizes. Home and a room, About with
   * it, take the interface size, and the docs pages do not, so those are
   * measured once at each width (APPICON-OPUS-1).
   */
  test(`appicon-a. Home's header and About's at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%, and the docs pages' bar there at 100%, each icon drawn in the square box its size gives it, within ${LIMIT_PX} px (D-261025-16)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await page.setViewportSize({ width: at.size.width, height: at.size.height });
      if (!page.url().startsWith(server.origin)) await page.goto(`${server.origin}/`);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(at.scale));
      for (const [screen, path, sized] of [
        ["appicon-home", "/", true],
        ["appicon-docs", "/docs", false],
        ["appicon-guide", "/docs/dm-guide", false],
      ] as const) {
        if (!sized && at.scale !== 1) continue;
        await page.goto(`${server.origin}${path}`);
        await iconPlace(sweep, page, screen, page.locator(':is(header, div):has(> img[src="/icon.svg"])'));
      }
      await openAt(page, at.size, at.scale);
      const menu = await openMenu(page);
      const about = menu.locator('header:has(> img[src="/icon.svg"])');
      // The Menu may open on About already, as the last size left it.
      if (!(await visible(about))) await menu.getByRole("button", { name: /^About/ }).click();
      await iconPlace(sweep, page, "appicon-about", about);
      await closeSheets(page);
      await escapeAll(page);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the app icon's places out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
  });
}

/** The Menu panel: its side panel tab from 900 px up, else its sheet from Panels. */
async function openMenu(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await visible(tabs)) {
    await openSideTab(page, "Menu");
    return page.getByRole("tabpanel", { name: sideTabName("Menu") });
  }
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
  if (await visible(sheet)) return sheet;
  await closeSheets(page);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
  await sheet.waitFor();
  return sheet;
}

/**
 * One of the app icon's places (D-261025-16): its root measured, and its
 * icon drawn in the square box its width and height give it at its
 * layer's zoom, so a change to the icon's art never moves what is beside it.
 */
async function iconPlace(sweep: Sweep, page: Page, screen: string, root: Locator): Promise<void> {
  const icon = root.locator(':scope > img[src="/icon.svg"]').first();
  await icon.waitFor();
  const box = await icon.evaluate(async (el) => {
    const img = el as unknown as { decode(): Promise<void>; getAttribute(name: string): string | null; getBoundingClientRect(): { width: number; height: number }; currentCSSZoom?: number };
    // Rejects when the SVG does not draw.
    await img.decode();
    const rect = img.getBoundingClientRect();
    return { width: rect.width, height: rect.height, want: Number(img.getAttribute("width")) * (img.currentCSSZoom ?? 1) };
  });
  const off = Math.max(Math.abs(box.width - box.want), Math.abs(box.height - box.want));
  await sweep.add(page, screen, off > 0.1 ? [`${sweep.at} ${screen}: the icon's box is ${box.width} x ${box.height}, not ${box.want} square`] : []);
  await sweep.measure(page, screen, root);
  await shots.take(page, `alignment-${sweep.at}-${screen}`);
}

/**
 * The round header's "Round N" and its clock (ICONS2B-OPUS-06,
 * FU30-OPUS-1): each one's words under no button of the header, and
 * whole, so no box that clips them ends first.
 */
async function roundLines(header: Locator, at: string): Promise<string[]> {
  return header.evaluate(
    (h, at) => {
      type R = { left: number; right: number; top: number; bottom: number };
      type El = { textContent: string | null; parentElement: El | null; getAttribute(n: string): string | null; getBoundingClientRect(): R };
      const root = h as unknown as El & { ownerDocument: { createRange(): { selectNodeContents(n: El): void; getBoundingClientRect(): R }; defaultView: { getComputedStyle(e: El): { overflowX: string } } }; querySelectorAll(s: string): ArrayLike<El> };
      const doc = root.ownerDocument;
      const round = Array.from(root.querySelectorAll("span")).find((s) => /^Round \d+$/.test(s.textContent ?? ""));
      if (!round) return [`${at} fu30-round: no "Round N" in the round header`];
      const out: string[] = [];
      for (const part of [round, ...Array.from(root.querySelectorAll('[role="timer"]'))]) {
        const range = doc.createRange();
        range.selectNodeContents(part);
        const words = range.getBoundingClientRect();
        const name = `"${part.textContent}"`;
        for (const button of Array.from(root.querySelectorAll("button"))) {
          const b = button.getBoundingClientRect();
          const across = Math.min(words.right, b.right) - Math.max(words.left, b.left);
          const down = Math.min(words.bottom, b.bottom) - Math.max(words.top, b.top);
          if (across > 0.5 && down > 0.5) out.push(`${at} fu30-round: ${button.getAttribute("aria-label") ?? button.textContent} covers ${across.toFixed(1)} px of ${name}`);
        }
        for (let box: El | null = part.parentElement; box && box !== root; box = box.parentElement) {
          if (doc.defaultView.getComputedStyle(box).overflowX === "visible") continue;
          const r = box.getBoundingClientRect();
          if (words.right > r.right + 0.5 || words.left < r.left - 0.5) out.push(`${at} fu30-round: ${name} is cut, its words from ${words.left.toFixed(1)} to ${words.right.toFixed(1)} in a box from ${r.left.toFixed(1)} to ${r.right.toFixed(1)}`);
        }
      }
      return out;
    },
    at,
  );
}

/** The popover a press on `opener` opens, held to the sweep's rules, then closed. */
async function openedFrom(sweep: Sweep, page: Page, screen: string, opener: Locator, name: string | RegExp): Promise<void> {
  if (!(await shows(opener.first()))) return sweep.missing(page, screen, "what opens it never showed");
  await opener.first().click();
  const pop = page.getByRole("dialog", { name, exact: typeof name === "string" });
  await pop.waitFor();
  await sweep.measure(page, screen, pop);
  // Escape, since on a small screen the popover may lie over what opened it.
  await page.keyboard.press("Escape");
  await pop.waitFor({ state: "detached" });
}

/**
 * A token window's summary lines in fu30-b: its vitals and its saves,
 * expanded, and with More stats open where the bar is short, then what a
 * word there opens.
 */
async function summaryScreen(sweep: Sweep, page: Page, c: { name: string; tap: { x: number; y: number }; saves: boolean }, shot: boolean): Promise<void> {
  const screen = `window-summary-${c.name.toLowerCase().replace(/ /g, "-")}`;
  await closeSheets(page);
  await escapeAll(page);
  if (!(await canvasAt(page, c.tap))) return sweep.missing(page, screen, `${c.name}'s cell is covered`);
  const bar = await selectToken(page, c.name, c.tap);
  if (!bar) return sweep.missing(page, screen, `a tap on ${c.name} opened no window`);
  await expandBar(bar);
  // A short bar keeps speed, Passive Perception and the saves in More stats (docs/design/design-v1-token-panel.md 3.3).
  const more = bar.getByRole("button", { name: "More stats", exact: true });
  if ((await visible(more)) && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
  if (c.saves && !(await shows(bar.locator("[data-saves]").first()))) await sweep.missing(page, screen, `${c.name}'s saves never showed`);
  await sweep.measure(page, screen, bar.locator("[data-vitals], [data-saves]"));
  await sweep.add(page, screen, await speedEndLines(bar, `${sweep.at} ${screen}`));
  if (shot) await shots.take(page, `alignment-fu30-${sweep.at}-${screen}`);
  // What a word means (components/Term.tsx).
  await openedFrom(sweep, page, `${screen}-term`, bar.getByRole("button", { name: /^PP \d/ }), /^Passive Perception \d/);
  await bar.getByRole("button", { name: "Close", exact: true }).first().click();
  await bar.waitFor({ state: "detached" });
}

/**
 * A speed of several modes in a summary line: its last mode never stands
 * alone on its line where it fits beside Passive Perception or beside the
 * mode before it (FU30-NOTED). The speed is one picture to measureAlignment,
 * so its modes are read here.
 */
async function speedEndLines(bar: Locator, at: string): Promise<string[]> {
  return bar.locator("[data-vitals]").evaluateAll(
    (lines, at) => {
      type R = { left: number; right: number; top: number; bottom: number; width: number };
      type El = { textContent: string | null; offsetWidth: number; getBoundingClientRect(): R; querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El> };
      const out: string[] = [];
      for (const line of lines as unknown as El[]) {
        const modes = Array.from(line.querySelectorAll('[data-unit="speed"]'));
        if (modes.length < 2) continue;
        const pp = line.querySelector('button[aria-label^="PP "]');
        const last = modes[modes.length - 1]!.getBoundingClientRect();
        const before = modes[modes.length - 2]!.getBoundingClientRect();
        const mid = (r: R) => (r.top + r.bottom) / 2;
        const box = line.getBoundingClientRect();
        // The page's pixels per layout pixel, so the gaps compare with the boxes at 130% too: 4 px between modes, 12 between units.
        const zoom = box.width / line.offsetWidth;
        const beside = [before, ...(pp ? [pp.getBoundingClientRect()] : [])].some((r) => Math.abs(mid(r) - mid(last)) < 2);
        const fits = last.width + 4 * zoom + before.width <= box.width + 0.5 || (pp !== null && last.width + 12 * zoom + pp.getBoundingClientRect().width <= box.width + 0.5);
        if (!beside && fits) out.push(`${at}: "${(modes[modes.length - 1]!.textContent ?? "").trim()}" stands alone on its line in ${box.width.toFixed(1)} px, where it fits beside the mode before it or PP`);
        // Modes that share a line stand 4 px apart, the last too, though it stands in the tail beside PP (FU31-SUMMARY-GAP).
        for (let i = 1; i < modes.length; i++) {
          const a = modes[i - 1]!.getBoundingClientRect();
          const b = modes[i]!.getBoundingClientRect();
          if (Math.abs(mid(a) - mid(b)) >= 2) continue;
          const gap = b.left - a.right;
          if (Math.abs(gap - 4 * zoom) > 1) out.push(`${at}: "${(modes[i]!.textContent ?? "").trim()}" stands ${gap.toFixed(1)} px from the mode before it, not ${(4 * zoom).toFixed(1)}`);
        }
      }
      return out;
    },
    at,
  );
}

/** Thorn's D&D Beyond number in fu30-c. */
const DDB_THORN = "12345678";

/**
 * Thorn as D&D Beyond would send him, in its JSON shape with only the
 * paths the reader reads (shared/ddb/read.ts): a Barbarian 7 with the
 * sweep's scores and 14 limited uses, two past the 12 a character holds,
 * so the review shows its cut warning and folds its Class resources group.
 */
function ddbThorn(): Record<string, unknown> {
  const proficiency = (subType: string) => ({ type: "proficiency", subType, fixedValue: null, value: null });
  const knack = (i: number) => ({
    name: `Knack ${i + 1}`,
    componentTypeId: 1088085227,
    componentId: 9000 + i,
    limitedUse: { name: null, statModifierUsesId: null, resetType: 2, numberUsed: 0, minNumberConsumed: 1, maxNumberConsumed: 1, maxUses: 2, operator: 1, useProficiencyBonus: false, proficiencyBonusOperator: 1, resetDice: null },
  });
  return {
    success: true,
    data: {
      id: Number(DDB_THORN),
      name: "Thorn",
      stats: [16, 12, 14, 10, 12, 10].map((value, i) => ({ id: i + 1, value })),
      bonusStats: [],
      overrideStats: [],
      baseHitPoints: 60,
      race: { weightSpeeds: { normal: { walk: 30 } } },
      classes: [{ level: 7, definition: { name: "Barbarian", spellCastingAbilityId: null }, classFeatures: [] }],
      modifiers: { race: [], class: [proficiency("strength-saving-throws"), proficiency("constitution-saving-throws")], background: [proficiency("athletics")], feat: [], item: [], condition: [] },
      inventory: [],
      classSpells: [],
      spells: { race: [], class: [], item: [], feat: [] },
      actions: { race: [], class: [], feat: Array.from({ length: 14 }, (_, i) => knack(i)) },
    },
  };
}

/**
 * The review Re-sync from D&D Beyond opens on Thorn's Stat block, Pat's
 * to open: from 900 px the Token tab beside a tap on him, below it the
 * Token sheet his bar's Stat block opens. Null where the Stat block shows
 * no Re-sync.
 */
async function openThornResync(page: Page): Promise<Locator | null> {
  await closeSheets(page);
  await escapeAll(page);
  const wide = (page.viewportSize()?.width ?? 0) / Number(await page.evaluate(() => localStorage.getItem("rvtt.uiScale") ?? "1")) >= 900;
  const bar = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (!bar) return null;
  if (wide) await openSideTab(page, "Token");
  else await (await barControl(bar, "Stat block")).click();
  const panel = wide ? page.getByRole("tabpanel", { name: sideTabName("Token") }) : page.getByRole("region", { name: "Token", exact: true });
  const resync = panel.getByRole("button", { name: "Re-sync from D&D Beyond…", exact: true });
  const fold = panel.getByRole("button", { name: /^Stat block/ }).first();
  if (!(await shows(resync.or(fold).first()))) return null;
  // The Stat block group as this device last left it, folded. Its fold is pressed only then, as a press on an open one would shut it.
  if (!(await visible(resync)) && (await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  if (!(await shows(resync))) return null;
  await resync.scrollIntoViewIfNeeded();
  await resync.click();
  const review = page.getByRole("dialog", { name: "Re-sync review" });
  await review.waitFor();
  return review;
}

/** Where fu32-a's companion of Thorn stands, and its Fireball's middle, clear of the room's other tokens. */
const HOUND_AT = { x: 18, y: 1 };
const FIREBALL_AT = { x: 18, y: 12 };

/**
 * A fixed FieldRow's screen (components/Field.tsx, `fixed`), by its
 * label's words: the part the row sits in, measured with the rows beside
 * it, and the row's control whole inside the row on one line, since a
 * fixed control neither shrinks nor wraps to fit.
 */
async function fixedRowScreen(sweep: Sweep, page: Page, screen: string, scope: Locator, label: string): Promise<void> {
  const row = scope.locator(`xpath=.//label[normalize-space()="${label}"]/..`).first();
  await row.scrollIntoViewIfNeeded();
  await sweep.measure(page, screen, row.locator("xpath=.."));
  const off = await row.evaluate((el) => {
    type R = { left: number; right: number; top: number; bottom: number };
    type E = { getBoundingClientRect(): R; querySelector(s: string): E | null; querySelectorAll(s: string): ArrayLike<E>; nextElementSibling: E | null };
    const box = (el as unknown as E).getBoundingClientRect();
    const cell = (el as unknown as E).querySelector(":scope > label")?.nextElementSibling;
    if (!cell) return ["it has no control after its label"];
    const c = cell.getBoundingClientRect();
    const out: string[] = [];
    if (c.left < box.left - 0.5 || c.right > box.right + 0.5) out.push(`its control (${c.left.toFixed(1)} to ${c.right.toFixed(1)} px) runs out of its row (${box.left.toFixed(1)} to ${box.right.toFixed(1)} px)`);
    // One line: every part starts above where every part ends.
    const parts = Array.from(cell.querySelectorAll("button, input:not([type=radio]), .rvtt-choice")).map((p) => p.getBoundingClientRect());
    if (parts.length === 0) out.push("its control has no parts");
    else if (Math.max(...parts.map((p) => p.top)) >= Math.min(...parts.map((p) => p.bottom))) out.push("its control wraps onto more than one line");
    return out;
  });
  await sweep.add(page, screen, off.map((l) => `${sweep.at} ${screen}: ${label}: ${l}`));
  await shots.take(page, `alignment-fu32-${sweep.at}-${screen.replace(/^fu32-/, "")}`);
}

/** A panel's group by the name on its fold, unfolded. */
async function openedGroup(panel: Locator, name: string): Promise<Locator> {
  await foldLine(panel, name).waitFor();
  await openGroup(panel, name);
  return foldPart(panel, name);
}

/** fu32-a's screens at one size: each short label beside its Stepper or choices, and the part around it. */
async function stepperRowScreens(sweep: Sweep, page: Page, fireball: string): Promise<void> {
  // The Monsters panel's place card: How many.
  await closeSheets(page);
  await escapeAll(page);
  const monsters = await openPanel(page, "Monsters");
  await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("goblin");
  await monsters.getByRole("button", { name: /^Goblin/ }).first().click();
  await monsters.getByRole("button", { name: "How many plus 1", exact: true }).waitFor();
  await fixedRowScreen(sweep, page, "fu32-how-many", monsters, "How many");
  const back = monsters.getByRole("button", { name: "Back to Monsters", exact: true });
  if (await visible(back)) await back.click();

  // An area's group save, from a Fireball Thorn cast: Slot level, in the outcome's fields.
  await closeSheets(page);
  await escapeAll(page);
  const areas = await openPanel(page, "Areas");
  await areas.locator(`[data-opener="area-${fireball}"]`).click();
  if (!(await shows(areas.getByRole("button", { name: "Slot level plus 1", exact: true })))) await sweep.missing(page, "fu32-slot-level", "Save and damage opened no page with a Slot level");
  else await fixedRowScreen(sweep, page, "fu32-slot-level", areas, "Slot level");
  const discard = areas.getByRole("button", { name: "Discard", exact: true });
  if (await visible(discard)) await discard.first().click();

  // A character's Add a companion form: It is.
  await closeSheets(page);
  await escapeAll(page);
  const thorn = await thornsPage(page);
  await (await openedGroup(thorn, "Companions")).getByRole("button", { name: "Add a companion", exact: true }).click();
  await thorn.getByRole("radiogroup", { name: "What it is" }).waitFor();
  await fixedRowScreen(sweep, page, "fu32-it-is-form", thorn, "It is");
  await thorn.getByRole("button", { name: "Cancel", exact: true }).click();

  // A companion token's Companion group: It is.
  const panel = await ic2TokenPanel(page, "Hound", "Hound", HOUND_AT);
  if (!panel) await sweep.missing(page, "fu32-it-is-token", "a tap on the hound opened no window");
  else {
    const group = await openedGroup(panel, "Companion");
    await group.getByRole("radiogroup", { name: "What it is" }).waitFor();
    await fixedRowScreen(sweep, page, "fu32-it-is-token", group, "It is");
  }
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * The builder's mode picker as the browser lays it out (D-261026-3): each
 * tile's box, whether its name runs out of it, how many lines it takes for
 * how many words (a slash counted as a break), and its icon's middle
 * against the tile's. A line for each tile whose name is cut or breaks
 * inside a word, that runs out of the picker, or whose icon stands more
 * than 1 px off its tile's middle, and for tiles that are not all one
 * width and one height.
 */
async function modeTileLines(tiles: Locator, at: string): Promise<string[]> {
  return tiles.evaluate((group, at) => {
    type R = { left: number; right: number; top: number; bottom: number; width: number; height: number };
    type E = {
      textContent: string | null;
      scrollWidth: number;
      clientWidth: number;
      parentElement: E | null;
      getBoundingClientRect(): R;
      querySelector(s: string): E | null;
      querySelectorAll(s: string): ArrayLike<E>;
      ownerDocument: { createRange(): { selectNodeContents(n: E): void; getClientRects(): ArrayLike<R> }; defaultView: { innerWidth: number; getComputedStyle(e: E): { overflowX: string } } };
    };
    const out: string[] = [];
    const root = group as unknown as E;
    const tiles = Array.from(root.querySelectorAll("label.rvtt-choice"));
    // The box that cuts the picker off at its sides: its first ancestor that clips, else the window.
    let clip: { left: number; right: number } = { left: 0, right: root.ownerDocument.defaultView.innerWidth };
    for (let up = root.parentElement; up; up = up.parentElement) {
      if (root.ownerDocument.defaultView.getComputedStyle(up).overflowX === "visible") continue;
      const r = up.getBoundingClientRect();
      clip = { left: Math.max(r.left, clip.left), right: Math.min(r.right, clip.right) };
      break;
    }
    const widths: number[] = [];
    const heights: number[] = [];
    for (const tile of tiles) {
      const box = tile.getBoundingClientRect();
      widths.push(box.width);
      heights.push(box.height);
      const words = tile.querySelector(":scope > span:last-child")!;
      const icon = tile.querySelector("svg");
      const name = (words.textContent ?? "").trim();
      if (words.scrollWidth > words.clientWidth + 1) out.push(`${at}: "${name}" runs out of its tile`);
      if (box.left < clip.left - 1 || box.right > clip.right + 1) out.push(`${at}: "${name}"'s tile runs ${Math.max(clip.left - box.left, box.right - clip.right).toFixed(1)} px out of the picker`);
      const range = tile.ownerDocument.createRange();
      range.selectNodeContents(words);
      const lines = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
      // A slash is a place to break, as between two words: an even grid lets "Heights/" stand over "stairs".
      if (lines > name.split(/\s+|(?<=\/)/).length) out.push(`${at}: "${name}" breaks inside a word, on ${lines} lines`);
      if (!icon) out.push(`${at}: "${name}" has no icon`);
      else {
        const i = icon.getBoundingClientRect();
        const off = Math.abs((i.left + i.right) / 2 - (box.left + box.right) / 2);
        if (off > 1) out.push(`${at}: "${name}"'s icon stands ${off.toFixed(1)} px off its tile's middle`);
      }
    }
    const spread = (ns: number[]): number => Math.max(...ns) - Math.min(...ns);
    if (spread(widths) > 1) out.push(`${at}: the tiles differ in width by ${spread(widths).toFixed(1)} px`);
    if (spread(heights) > 1) out.push(`${at}: the tiles differ in height by ${spread(heights).toFixed(1)} px`);
    return out;
  }, at);
}

/** The builder's Brush size stepper, in its row or in ⋯ where the row has no room for it. */
async function brushStepper(page: Page): Promise<Locator> {
  const bar = page.getByRole("toolbar", { name: "Map builder options" });
  const inRow = bar.getByRole("group", { name: "Brush size", exact: true });
  const more = bar.getByRole("button", { name: "More options" });
  // The row draws the stepper and ⋯ together, so once either shows, a stepper not in the row is in ⋯.
  await shows(inRow.or(more).first());
  if (await visible(inRow)) return inRow;
  await more.click();
  return page.getByRole("dialog", { name: "More Map builder options" }).getByRole("group", { name: "Brush size", exact: true });
}

/** fu32-b's screens at one size: the builder's row with its mode chip, the mode picker's tiles, and Brush size from 1 to 10 squares. */
async function builderScreens(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await pickTool(page, "Map builder");
  const bar = page.getByRole("toolbar", { name: "Map builder options" });
  await bar.waitFor();
  await page.locator('[data-options-line="shown"]').first().waitFor();
  await pickOption(page, "Map builder", "Builder mode", "Brush");
  const chip = bar.getByRole("button", { name: /^Builder mode: Brush/ });
  await chip.waitFor();
  // By the chips' glyph rule (docs/design/design-v1-tool-options.md 6.2) the icon is the first thing to give way in a short row, so only the wide window's row must show it.
  const iconed = (await chip.locator("svg").count()) >= 2;
  if (!iconed && sweep.at.startsWith("1440x900")) await sweep.missing(page, "fu32-builder-row", "the mode chip shows no icon beside its caret");
  await sweep.measure(page, "fu32-builder-row", bar);
  await chip.click();
  const picker = page.getByRole("dialog", { name: "Builder mode" });
  await picker.waitFor();
  const tiles = picker.getByRole("radiogroup", { name: "Builder mode" });
  await sweep.measure(page, "fu32-mode-picker", tiles);
  await sweep.add(page, "fu32-mode-picker", await modeTileLines(tiles, `${sweep.at} fu32-mode-picker`));
  await shots.take(page, `alignment-fu32-${sweep.at}-mode-picker`);
  await escapeAll(page);
  // Brush size: Smaller off at 1, Larger off at 10, and named with its size in squares.
  const stepper = await brushStepper(page);
  const smaller = () => stepper.getByRole("button", { name: "Smaller brush", exact: true });
  const larger = () => stepper.getByRole("button", { name: "Larger brush", exact: true });
  if (!(await smaller().isDisabled())) sweep.lines.push(`${sweep.at} fu32-brush: Smaller brush is not off at 1 square`);
  await stepper.getByText("1 square", { exact: true }).filter({ visible: true }).first().waitFor();
  for (let n = 2; n <= 10; n++) await larger().click();
  await stepper.getByText("10 squares", { exact: true }).filter({ visible: true }).first().waitFor();
  if (!(await larger().isDisabled())) sweep.lines.push(`${sweep.at} fu32-brush: Larger brush is not off at 10 squares`);
  // Spoken in the group's name as it changes: "Brush size, 10 squares".
  if ((await stepper.locator('[aria-live="polite"]', { hasText: "10 squares" }).count()) === 0) sweep.lines.push(`${sweep.at} fu32-brush: the size is not spoken as it changes`);
  await sweep.measure(page, "fu32-brush", stepper);
  await shots.take(page, `alignment-fu32-${sweep.at}-brush`);
  for (let n = 9; n >= 1; n--) await smaller().click();
  await stepper.getByText("1 square", { exact: true }).filter({ visible: true }).first().waitFor();
  await escapeAll(page);
  await pickTool(page, "Select");
}

/** DG3 (dungeon generator phase 3, 3.1 and 3.3): a stone room on a scene of its own, where Add a wing's row and pane are measured. */
let wingKeepId: string | null = null;
const WING_KEEP = { w: 40, h: 30 };
/** A scene with nothing built, where the row offers a whole dungeon in place of a wing. */
let wingYardId: string | null = null;

async function wingYardScene(): Promise<string> {
  if (wingYardId) return wingYardId;
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Wing yard", bounds: WING_KEEP, fogEnabled: false } });
  await waitFor("the wing yard", () => dmSocket.state?.scenes[id] ?? null);
  wingYardId = id;
  return id;
}

async function wingKeepScene(): Promise<string> {
  if (wingKeepId) return wingKeepId;
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Wing keep", bounds: WING_KEEP, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId: id, terrain: "stone", x: 4, y: 4, w: 9, h: 9 });
  await waitFor("the wing keep", () => dmSocket.state?.scenes[id] ?? null);
  wingKeepId = id;
  return id;
}

/** Add a wing's row on a scene with nothing built, then with its area and join set, then the wing pane docked or as a sheet, on the wing keep, and back to the scene before. */
async function wingScreens(sweep: Sweep, page: Page): Promise<void> {
  const before = dmSocket.you?.sceneId ?? null;
  const yard = await wingYardScene();
  const keep = await wingKeepScene();
  const look = async (id: string) => {
    await closeSheets(page);
    await escapeAll(page);
    const scenes = await openPanel(page, "Scenes");
    await viewScene(scenes, id);
    await closeSheets(page);
    await escapeAll(page);
    await pickTool(page, "Map builder");
    await pickOption(page, "Map builder", "Builder mode", "Add a wing");
    await bar.getByRole("button", { name: /^Builder mode: Add a wing/ }).waitFor();
  };
  const bar = page.getByRole("toolbar", { name: "Map builder options" });
  try {
    await look(yard);
    if (await shows(page.locator('[data-options-line="shown"]').filter({ hasText: "this map has no walls yet" }).first())) await sweep.measure(page, "builder-wing-empty", bar);
    else await sweep.missing(page, "builder-wing-empty", "the row never said that the map has no walls");
    await look(keep);
    await page.getByRole("button", { name: "Fit the map to the screen" }).click();
    await dragCells(page, WING_KEEP, { x: 18, y: 4 }, { x: 37, y: 25 });
    // The room's east wall itself, on the grid line: a cell's middle lies as near its floor edges as the wall.
    const wall = await pagePoint(page, WING_KEEP, { x: 13, y: 8.5 });
    await page.mouse.click(wall.x, wall.y);
    // The line says the area and join took. Generate a wing stands in the row, or in ⋯ where a narrow row has no room for it.
    if (!(await shows(page.locator('[data-options-line="shown"]').filter({ hasText: "joined at the ringed wall" }).first()))) {
      const said = await page.locator('[data-options-line="shown"]').first().innerText().catch(() => "");
      await sweep.missing(page, "builder-wing-row", `the area and join never took: ${said}`);
      return;
    }
    await sweep.measure(page, "builder-wing-row", bar);
    const inRow = bar.getByRole("button", { name: "Generate a wing", exact: true });
    if ((await inRow.count()) > 0 && (await inRow.first().isVisible())) await inRow.first().click();
    else {
      await bar.getByRole("button", { name: "More options" }).click();
      await page.getByRole("dialog", { name: "More Map builder options" }).getByRole("button", { name: "Generate a wing", exact: true }).click();
    }
    const pane = page.locator("[data-wing-pane]");
    if (!(await showsWithin(pane.getByRole("status").filter({ hasText: /rooms?\b/ }), 30_000))) {
      await sweep.missing(page, "builder-wing-pane", "the pane never counted a plan");
      return;
    }
    await sweep.measure(page, "builder-wing-pane", pane);
    await shots.take(page, `alignment-${sweep.at}-builder-wing-pane`);
    await escapeAll(page);
  } finally {
    await escapeAll(page);
    await pickTool(page, "Select");
    if (before && before !== keep) {
      const back = await openPanel(page, "Scenes");
      await viewScene(back, before);
      await closeSheets(page);
      await escapeAll(page);
    }
  }
}

/**
 * Time's screens at one size (docs/design/design-v1-calendar.md 9), in its
 * own panel (docs/design/design-v1-sound-layout.md 3): with no clock, with
 * a clock and Other amount open, Set the date and time, and the Calendar
 * dialog with 12 months. The sweep's room has no clock, so each size starts
 * one by op and stops it after.
 */
async function clockScreens(sweep: Sweep, page: Page, at: Pair): Promise<void> {
  await ops.stopClock();
  await closeSheets(page);
  await escapeAll(page);
  const start = await openPanel(page, "Time");
  await start.getByRole("button", { name: "Start the clock", exact: true }).waitFor();
  await sweep.measure(page, "ck-time-start", start);

  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
  const panel = await openPanel(page, "Time");
  await panel.getByRole("button", { name: "Set the date and time…", exact: true }).waitFor();
  await panel.getByRole("button", { name: "Other amount", exact: true }).click();
  await panel.getByRole("textbox", { name: "Amount", exact: true }).fill("0");
  await panel.getByRole("button", { name: "Move on", exact: true }).click();
  await panel.getByRole("alert").first().waitFor();
  await sweep.measure(page, "ck-time", panel);
  await clockChipScreen(sweep, page, at, "ck-chip");

  // The party's Long Rest card with its checkbox and, once Thorn has a stamp, its note.
  await ops.send({ t: "actor.rest", target: { characterId: run.ids.thornChar }, kind: "long" });
  await closeSheets(page);
  await escapeAll(page);
  const characters = await openPanel(page, "Characters");
  await characters.getByRole("button", { name: "Long Rest for the party", exact: true }).click();
  await characters.getByRole("checkbox", { name: "Move the clock on 8 hours", exact: true }).waitFor();
  await characters.getByText(/finished a Long Rest at /).first().waitFor();
  // The card alone: the panel's own New character row is another lane's screen.
  await sweep.measure(page, "ck-rest-card", characters.getByRole("checkbox", { name: "Move the clock on 8 hours", exact: true }).locator("xpath=ancestor::div[.//button[normalize-space()='Finish the Long Rest']][1]"));
  await characters.getByRole("button", { name: "Cancel", exact: true }).click();
  await closeSheets(page);
  await escapeAll(page);
  const clockPanel = await openPanel(page, "Time");

  await clockPanel.getByRole("button", { name: "Set the date and time…", exact: true }).click();
  const set = page.getByRole("dialog", { name: "Set the date and time", exact: true });
  await set.waitFor();
  await sweep.measure(page, "ck-set", set);
  await escapeAll(page);
  await set.waitFor({ state: "detached" });

  // Escape also put a phone's sheet away.
  const again = await openPanel(page, "Time");
  await again.getByRole("button", { name: "Calendar…", exact: true }).click();
  const calendar = page.getByRole("dialog", { name: "Calendar", exact: true });
  await calendar.waitFor();
  await calendar.getByRole("radio", { name: "Months" }).click();
  await calendar.getByRole("textbox", { name: "Month 12 name", exact: true }).waitFor();
  await calendar.getByLabel("Day names", { exact: true }).fill("Moonday, Tuesday, Octday");
  await sweep.measure(page, "ck-calendar", calendar);
  await throwAway(page, calendar);
  await escapeAll(page);
  await ops.send({ t: "clock.stop" });
}

/** Pat's Time at one size: the date and the part of the day, and nothing of the DM's controls. */
async function patClockScreens(sweep: Sweep, page: Page, at: Pair): Promise<void> {
  const panel = await openPanel(page, "Time");
  await panel.locator("[data-clock-date]").waitFor();
  await sweep.measure(page, "ck-pat-time", panel);
  await clockChipScreen(sweep, page, at, "ck-pat-chip");
}

/**
 * The top bar's clock chip, by the width the pair lays the room out at:
 * never under 900 px (CAL-12), and on a bar as wide as a desk's it must
 * show, so a chip gone missing there fails (CALB-O-10). Between them the
 * bar may give it way as it runs short (DESK_BAR_PX), and it is measured
 * where it shows.
 */
async function clockChipScreen(sweep: Sweep, page: Page, at: Pair, screen: string): Promise<void> {
  const chip = page.getByRole("button", { name: /^Time: / });
  const bar = layoutWidth(at);
  if (bar >= DESK_BAR_PX || (bar >= theme.layout.wideMinWidth && (await visible(chip)))) await sweep.measure(page, screen, chip);
  else if (bar < theme.layout.wideMinWidth && (await chip.count()) > 0) sweep.lines.push(`${sweep.at} ${screen}: the chip shows below 900 px`);
}

/** The calendar build's roots, in the Time panel, which the sizes' sweep never reaches (docs/design/design-v1-calendar.md 9, 11). */
export function clockTests(): void {
  test(`ck-a. Time with and without a clock, Set the date and time and the Calendar dialog with 12 months, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await clockScreens(sweep, page, at);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Time or its dialogs out of line");
  });

  test(`ck-b. Pat's Time, his top bar's chip, and his Time and Sound with nothing to show, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    // Time or Sound asked for by a reload with nothing shared and nothing playing (docs/design/design-v1-sound-layout.md 3.2): each panel keeps its own line.
    const kept = {
      time: { title: "Time", line: "The DM isn't sharing the date and time now.", root: "pg-pat-time-empty" },
      sound: { title: "Sound", line: "Nothing is playing.", root: "pg-pat-sound-empty" },
    } as const;
    // A player's session may load the room only so often in a minute, so each size spends one load on a panel's reload and none on a fresh open: the reload applies the size and the interface scale itself.
    async function emptyPanel(sweep: Sweep, which: keyof typeof kept, at: { size: Size; scale: number }): Promise<void> {
      const one = kept[which];
      await pat.setViewportSize({ width: at.size.width, height: at.size.height });
      await pat.evaluate(({ roomId, panel, scale }) => {
        localStorage.setItem("rvtt.uiScale", scale);
        sessionStorage.setItem("rvtt.reopen", JSON.stringify({ roomId, panel }));
      }, { roomId: run.roomId, panel: which, scale: String(at.scale) });
      await patPace();
      await reopenRoom(pat);
      await pat.getByRole("status", { name: "Connected" }).first().waitFor();
      if (await shows(pat.getByText(one.line, { exact: true }))) await sweep.measure(pat, one.root, await openPanel(pat, one.title));
      else await sweep.missing(pat, one.root, `a reload asking for ${one.title} with nothing shared showed no line`);
    }
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      await ops.send({ t: "sound.stopAll" });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await patClockScreens(sweep, pat, at);
        await emptyPanel(sweep, "sound", at);
        lines.push(...sweep.lines);
      }
      await ops.send({ t: "clock.stop" });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        await emptyPanel(sweep, "time", at);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Pat's Time, Sound or the chip out of line");
  });

  test(`ck-c. time spans: the add form with its Duration choices and the Other row refused, an effect row reading its end in and out of a fight for the DM and for Pat, the display's date and time chip, and a step that ends an effect with the notice showing, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await timedScreens(sweep, page, "dm");
        if (at.size.width === 1440) {
          await displayChipScreen(sweep, at.scale);
        }
        lines.push(...sweep.lines);
      }
      // Pat's session may load the room only so often in a minute, and the test before spent its loads.
      await pat.waitForTimeout(65_000);
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await timedScreens(sweep, pat, "pat");
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.endFight().catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "A time span's screen out of line");
  });

  test(`ck-d. a step from the clock chip's popover that ends an effect: the popover and the expiry notice never overlap, at 1440 x 900 at 100% and 130%`, async () => {
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      // Only where the bar keeps the clock chip at rest: from 900 px it may give the chip way, and under it there is none.
      for (const at of FU30_AT.filter((x) => layoutWidth(x) >= DESK_BAR_PX)) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // A step that ends Thorn's effect: the popover and the notice it brings never overlap.
          await closeSheets(page);
          await escapeAll(page);
          await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.thornChar }, effect: { id: uuidv7(), key: "blessed", duration: { mode: "span", seconds: 600 } } });
          const clock = barChip(page, "clock");
          await clock.click();
          const popover = page.getByRole("dialog", { name: "Time", exact: true }).filter({ has: page.locator("[data-chip-time]") });
          await popover.waitFor();
          await popover.getByRole("button", { name: "Move the clock on 10 minutes", exact: true }).click();
          const notice = page.getByText("Blessed ended on Thorn.", { exact: true }).first();
          if (await shows(notice)) {
            const [a, b] = [await popover.boundingBox(), await notice.boundingBox()];
            if (a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
              sweep.lines.push(`${sweep.at} tm-popover-notice: the clock popover ${JSON.stringify(a)} and the expiry notice ${JSON.stringify(b)} overlap`);
              await shots.take(page, `alignment-${sweep.at}-tm-popover-notice`);
            }
          } else await sweep.missing(page, "tm-popover-notice", "the step showed no expiry notice");
          await page.keyboard.press("Escape");
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "The clock popover and the expiry notice overlap");
  });

  test(`ck-e. daylight: the Light group with Time of day and its help with the clock shown, hidden and stopped, and the Time panel's Dawn and dusk row open and refused, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    const before = dmSocket.state?.scenes[run.sceneId]?.vision;
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await daylightScreens(sweep, page);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { vision: { on: before?.on === true, light: before?.light ?? "bright", byClock: false } } }).catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Time of day's or Dawn and dusk's screen out of line");
  });
}

/**
 * Daylight's screens at one size (docs/design/design-v1-calendar-c2c3.md 9): the Light group of the
 * scene settings with Time of day chosen, its help with the clock shown, hidden and stopped, and the
 * Time panel's Dawn and dusk row open, then refused under its field. Party vision is on for the scene
 * and the clock starts at 8:00 AM, and the test puts both back after.
 */
async function daylightScreens(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await ops.stopClock();
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { vision: { on: true, light: "bright", byClock: true } } });
  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
  const scenes = await openDmPanel(page, "Scenes");
  const light = sceneGroup(scenes, "Light and weather");
  await light.getByRole("radio", { name: "Time of day", exact: true }).waitFor();
  const help = (words: string) => light.getByText(words, { exact: false }).first().waitFor();
  await help("It is Bright now.");
  await light.scrollIntoViewIfNeeded();
  await sweep.measure(page, "dl-light", light);
  await ops.send({ t: "clock.update", shown: false });
  await help("they see the light change");
  await sweep.measure(page, "dl-light-hidden", light);
  await ops.send({ t: "clock.stop" });
  await help("The clock is stopped");
  await sweep.measure(page, "dl-light-stopped", light);
  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });

  await closeSheets(page);
  const panel = await openPanel(page, "Time");
  const row = panel.getByRole("heading", { name: "Dawn and dusk", exact: true }).locator("xpath=ancestor::section[1]");
  await row.getByRole("button", { name: "Change", exact: true }).click();
  await row.getByLabel("Dawn", { exact: true }).waitFor();
  await row.scrollIntoViewIfNeeded();
  await sweep.measure(page, "dl-dawn-dusk-open", row);
  await row.getByLabel("Dawn", { exact: true }).fill("11:01");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await row.getByText("Pick a dawn from 12:00 AM to 11:00 AM.", { exact: true }).waitFor();
  await sweep.measure(page, "dl-dawn-dusk-refused", row);
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await row.getByRole("button", { name: "Change", exact: true }).waitFor();
}

/** The Conditions section of an open character page. */
function conditionsSection(panel: Locator): Locator {
  return panel.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Conditions"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="Conditions"]]');
}

/**
 * Whether every select in `scope` shows a whole name. A native select cannot wrap a name, so a box
 * narrower than the name, its padding, its border and the picker's arrow cuts it, as the Duration
 * select cut "Other length of time" (the calfix lane). Each select is checked with its longest
 * option chosen (`longest`) or with the one it shows. A name that does not fit is a line.
 * SELECT_ARROW_PX is the room Chrome keeps at a select's end, found by drawing one narrower and narrower.
 */
const SELECT_ARROW_PX = 13;

type SelectEl = {
  options: ArrayLike<{ textContent: string | null; value: string }>;
  selectedOptions: ArrayLike<{ textContent: string | null }>;
  clientWidth: number;
  getAttribute(n: string): string | null;
  ownerDocument: {
    createElement(tag: string): { getContext(kind: string): { font: string; measureText(text: string): { width: number } } };
    defaultView: { getComputedStyle(e: unknown): { font: string; paddingLeft: string; paddingRight: string } };
  };
};

async function selectNameLines(sweep: Sweep, scope: Locator, screen: string, longest: boolean): Promise<string[]> {
  const lines: string[] = [];
  // Only the selects whose names the app words: the creature's select lists the table's own names, which no layout can make fit.
  const selects = scope.locator('select:visible[aria-label="Duration"], select:visible[aria-label="Unit"]');
  for (let i = 0; i < (await selects.count()); i++) {
    const select = selects.nth(i);
    if (longest) {
      const pick = await select.evaluate((el) => {
        const e = el as unknown as SelectEl;
        const ctx = e.ownerDocument.createElement("canvas").getContext("2d");
        ctx.font = e.ownerDocument.defaultView.getComputedStyle(el).font;
        let best = { value: "", width: -1 };
        for (const o of Array.from(e.options)) {
          const width = ctx.measureText((o.textContent ?? "").trim()).width;
          if (width > best.width) best = { value: o.value, width };
        }
        return best.value;
      });
      await select.selectOption(pick);
    }
    const fit = await select.evaluate((el) => {
      const e = el as unknown as SelectEl;
      const css = e.ownerDocument.defaultView.getComputedStyle(el);
      const ctx = e.ownerDocument.createElement("canvas").getContext("2d");
      ctx.font = css.font;
      const name = (e.selectedOptions[0]?.textContent ?? "").trim();
      return { name, label: e.getAttribute("aria-label"), words: ctx.measureText(name).width, room: e.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) };
    });
    if (fit.words + SELECT_ARROW_PX > fit.room) lines.push(`${sweep.at} ${screen}: select "${fit.label}" cuts "${fit.name}", ${fit.words.toFixed(1)} px of words in ${(fit.room - SELECT_ARROW_PX).toFixed(1)} px`);
  }
  return lines;
}

/**
 * Time spans' screens at one size (docs/design/design-v1-calendar-c2c3.md 9) on Thorn's page, for
 * the DM or for Pat: the add form with its Duration select holding the spans and the Other row
 * refused under its field, then the Conditions list with a span read outside a fight and in one.
 * The clock is already running and Thorn holds no effect.
 */
async function timedScreens(sweep: Sweep, page: Page, who: "dm" | "pat"): Promise<void> {
  const root = who === "dm" ? "tm-dm" : "tm-pat";
  await closeSheets(page);
  await escapeAll(page);
  const panel = await thornsPage(page);
  const section = conditionsSection(panel);
  const add = section.getByRole("button", { name: "Add a condition", exact: true });
  if (!(await showsWithin(add, 5_000))) await shots.take(page, `alignment-${sweep.at}-${root}-no-add`);
  await add.click();
  await section.getByRole("button", { name: /Blessed/ }).first().click();
  const duration = section.getByRole("combobox", { name: "Duration", exact: true });
  await duration.selectOption({ label: "Other length of time" });
  await section.getByRole("textbox", { name: "Length", exact: true }).fill("0");
  await section.getByRole("button", { name: "Add", exact: true }).click();
  await section.getByText("Pick a length from 1 minute to 365 days.", { exact: true }).waitFor();
  await sweep.measure(page, `${root}-form`, section);
  // Other's name as it shows, then Duration and Unit with their longest option chosen.
  await sweep.add(page, `${root}-form`, await selectNameLines(sweep, section, `${root}-form`, false));
  await sweep.add(page, `${root}-form-longest`, await selectNameLines(sweep, section, `${root}-form-longest`, true));
  await sweep.measure(page, `${root}-form-longest`, section);
  await section.getByRole("button", { name: "Back", exact: true }).click();

  await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.thornChar }, effect: { id: uuidv7(), key: "blessed", duration: { mode: "span", seconds: 3_600 } } });
  await section.getByText(/^Lasts 1 hour, to /).first().waitFor();
  await sweep.measure(page, `${root}-row`, section);
  if (who === "dm" && !dmSocket.state?.encounter) {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), characterId: run.ids.thornChar, value: 12 }] });
    await ops.send({ t: "encounter.next" });
    await section.getByText(/^Lasts 1 hour, to the start of round /).first().waitFor();
    await sweep.measure(page, "tm-dm-row-fight", section);
    await ops.send({ t: "encounter.end" });
  }
  for (const effect of dmSocket.state?.characters[run.ids.thornChar]?.actor.effects ?? []) {
    if (effect.ends) await ops.send({ t: "actor.effect.remove", target: { characterId: run.ids.thornChar }, effectId: effect.id });
  }
}

/** The table display's date and time chip at the display's own text size (3.5), on a page paired like a TV is. */
async function displayChipScreen(sweep: Sweep, scale: number): Promise<void> {
  const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
  const { code } = (await res.json()) as { code: string };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.addInitScript((size) => {
      localStorage.setItem("rvtt.display.date", "on");
      localStorage.setItem("rvtt.displayUiScale", size);
    }, String(scale));
    const tv = await context.newPage();
    tv.setDefaultTimeout(10_000);
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await tv.locator(".konvajs-content").waitFor();
    await sweep.measure(tv, "tm-display-chip", tv.getByRole("status", { name: /^Time: / }));
  } finally {
    await context.close();
  }
}

/** The fold stores of the five surfaces that fold (client/lib/folds.ts), cleared so each size starts as a device that never tapped one. */
const FOLD_KEYS = ["rvtt.soundFolds", "rvtt.dmPanelFolds", "rvtt.thisDeviceFolds", "rvtt.sceneSettingsFolds", "rvtt.featureFolds"];

async function forgetFolds(page: Page): Promise<void> {
  if (!page.url().startsWith(server.origin)) return;
  await page.evaluate((keys) => {
    for (const key of keys) localStorage.removeItem(key);
  }, FOLD_KEYS);
}

/** Taps every fold of a panel's groups until each is `open`, as the DM's own taps would. */
async function setFolds(panel: Locator, open: boolean, skip: readonly string[] = []): Promise<void> {
  const folds = panel.locator('[data-group-fold], button[data-kind="openLine"]');
  for (let i = 0; i < (await folds.count()); i++) {
    const fold = folds.nth(i);
    const name = ((await fold.locator("[data-group-name], [data-words]").first().textContent()) ?? "").trim();
    if (skip.includes(name) || !(await fold.isVisible())) continue;
    if ((await fold.getAttribute("aria-expanded")) !== String(open)) await fold.click();
  }
}

/** A map image with no walls on Explore, so Fog and vision says No walls while folded (docs/design/design-v1-scenes-reorg.md 3, D-261102-932). Made once for the file. */
let caveId: string | null = null;

async function caveScene(): Promise<string> {
  if (caveId) return caveId;
  const data = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 70, g: 60, b: 50 } } }).png().toBuffer();
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const map = (await res.json()) as { id: string; width: number; height: number };
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Open cave", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: true, autoWalls: "off", blockMovement: false, vision: { on: true, light: "bright" } } });
  await ops.send({ t: "scene.setMap", sceneId: id, map: { assetId: map.id, widthPx: map.width, heightPx: map.height, cellPx: 50, originPx: { x: 0, y: 0 } } });
  caveId = id;
  return id;
}

/**
 * The panel groups' and the Scenes reorganization's roots
 * (docs/design/design-v1-panel-groups.md 11, docs/design/design-v1-scenes-reorg.md 13),
 * which the sizes' sweep never reaches, at FU30_AT's sizes. Each root is
 * measured in the dark theme and again in the light one, and its groups'
 * names are held to one edge with whole summaries uncut beside their names.
 * Each size starts from no stored folds. The theme turns as a choice made in
 * another window does (lib/scheme.ts), so the page loads once a size: the
 * three steps' loads stay inside the snapshot budget a minute gives one
 * address. A session of its own per step.
 */
export function panelGroupTests(): void {
  async function theme(page: Page, choice: "dark" | "light"): Promise<void> {
    // The e2e files compile without the DOM library, so the page's globals are typed by hand.
    type Win = { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
    await page.evaluate((value) => {
      const win = globalThis as unknown as Win;
      localStorage.setItem("rvtt.theme", value);
      win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }

  /** Measures a root in both themes and holds its groups to one edge, and where `whole`, their summaries whole beside their names. */
  async function groups(sweep: Sweep, page: Page, screen: string, root: Locator, measured: Locator = root, whole = true): Promise<void> {
    for (const choice of ["dark", "light"] as const) {
      await theme(page, choice);
      const at = `${screen}${choice === "light" ? "-light" : ""}`;
      const before = sweep.lines.length;
      await sweep.measure(page, at, measured);
      // The disabled look check holds words to dark's textDisabled (helpers/alignment.ts), so in light it is left out: light's differs by design.
      if (choice === "light") sweep.lines.splice(before, sweep.lines.length - before, ...sweep.lines.slice(before).filter((line) => !line.includes(": disabled look,")));
      await sweep.add(page, at, [...(await groupNameEdges(root, sweep.at, at)), ...(whole ? await wholeSummaryLines(root, sweep.at, at) : [])]);
    }
    await theme(page, "dark");
  }

  test(`pg-a. Time with no clock, with a clock and Other amount open, and Sound playing, paused, with nothing playing and its Library link, Up next folded and open, and with the server's switch off, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await soundsReady();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await forgetFolds(page);
        await ops.stopClock();
        await ops.send({ t: "sound.stopAll" });
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          // Neither panel has groups, so their roots are held to the sweep's rules alone (groups with `whole` off).
          const time = await openPanel(page, "Time");
          await time.getByRole("button", { name: "Start the clock", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-no-clock", time, time, false);
          await ops.send({ t: "clock.start", id: uuidv7(), at: 2 * 86_400 + 20 * 3_600, shown: false, calendar: { kind: "days" } });
          await time.getByRole("button", { name: "Set the date and time…", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-clock", time, time, false);
          await shots.take(page, `alignment-${sweep.at}-pg-time-clock`);
          await time.getByRole("button", { name: "Other amount", exact: true }).click();
          await time.getByRole("textbox", { name: "Amount", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-other-amount", time, time, false);

          // Nothing playing: the idle line, with Library as its link (docs/design/design-v1-sound-layout.md 4.2).
          const sound = await openPanel(page, "Sound");
          await sound.locator("[data-music-idle]").waitFor();
          if ((await libraryLink(sound).count()) !== 1) sweep.lines.push(`${sweep.at} pg-sound-nothing: the idle line has no Library link`);
          await groups(sweep, page, "pg-sound-nothing", sound, sound, false);

          await soundPlaying();
          await sound.locator("[data-music-track]").waitFor();
          const upNext = sound.getByRole("button", { name: /^Up next/ });
          if ((await upNext.getAttribute("aria-expanded")) !== "false") sweep.lines.push(`${sweep.at} pg-sound-playing: Up next is not folded at the start`);
          await groups(sweep, page, "pg-sound-playing", sound, sound, false);
          await shots.take(page, `alignment-${sweep.at}-pg-sound-playing`);
          await upNext.click();
          await sound.getByRole("list", { name: "Up next" }).waitFor();
          await groups(sweep, page, "pg-sound-upnext-open", sound, sound, false);
          await upNext.click();

          await ops.send({ t: "music.pause" });
          await sound.locator("[data-music-now]").getByRole("button", { name: "Play", exact: true }).waitFor();
          await groups(sweep, page, "pg-sound-paused", sound, sound, false);
          await ops.send({ t: "sound.stopAll" });

          // The switch as a page load reads it.
          await page.route("**/api/config", async (route) => {
            const res = await route.fetch();
            await route.fulfill({ response: res, json: { ...(await res.json()), roomSound: false } });
          });
          try {
            await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
            const off = await openPanel(page, "Sound");
            await off.getByText(/^This server doesn't offer sound files\./).waitFor();
            await groups(sweep, page, "pg-sound-switch-off", off, off, false);
          } finally {
            await page.unroute("**/api/config");
          }
        } finally {
          await ops.send({ t: "clock.stop" }).catch(() => {});
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Time or Sound out of line");
    withinSnapshotBudget("pg-a");
  });

  /**
   * The server's answer as one with turn alerts on (docs/design/design-v1-turn-alerts.md 1), so This device holds its Turn alerts
   * group (D-261128-232) whatever the sweep's server runs with. Its key is never used: a DM's device stores no row.
   */
  const offeringTurnAlerts = new WeakSet<Page>();
  async function offerTurnAlerts(page: Page): Promise<void> {
    if (offeringTurnAlerts.has(page)) return;
    offeringTurnAlerts.add(page);
    await page.route("**/api/config", async (route) => {
      const res = await route.fetch();
      const config = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...config, turnAlerts: config.turnAlerts ?? { key: `B${"A".repeat(86)}` } } });
    });
  }

  test(`pg-b. the DM panel with a join request over its folded groups and every group open, This device folded and open, its Turn alerts group with the DM's help and then blocked, its Features page folded and open and its Weather section holding its way back, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    const headers = { Origin: server.origin };
    const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "ask" } });
    assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
    // One ask for the whole step: Join requests stands first while it waits, drawn as a group that never folds (6.1, D-261102-758).
    const asker = await playwrightRequest.newContext({ extraHTTPHeaders: headers });
    const ask = await asker.post(`${server.origin}/api/rooms/${run.roomId}/join-requests`, { data: { name: "Quinn", color: "#8e4ec6" } });
    assert.equal(ask.status(), 201, `the ask answered ${ask.status()}`);
    const requestId = ((await ask.json()) as { requestId: string }).requestId;
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await offerTurnAlerts(page);
        await forgetFolds(page);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "DM");
          await panel.getByRole("group", { name: "Join request from Quinn" }).waitFor();
          await dismissToasts(page);
          await groups(sweep, page, "pg-dm-start", panel);
          await setFolds(panel, false);
          await groups(sweep, page, "pg-dm-folded", panel);
          await shots.take(page, `alignment-${sweep.at}-pg-dm-folded`);
          await setFolds(panel, true);
          await groups(sweep, page, "pg-dm-open", panel);
          await closeSheets(page);
          await escapeAll(page);
          const menu = await openMenu(page);
          const back = page.getByRole("button", { name: /^Back to Menu/ });
          if (await visible(back)) await back.click();
          await menu.getByRole("button", { name: /^This device/ }).click();
          await foldLine(menu, "Theme").waitFor();
          await groups(sweep, page, "pg-device-start", menu);
          await setFolds(menu, false);
          await groups(sweep, page, "pg-device-folded", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-device-folded`);
          // Rolls opens with the rest: its dice set's tiles share one border and padding, the die in the flow (docs/design/design-v1-polish-pass.md 3.6).
          await setFolds(menu, true);
          await menu.locator("[data-dice-set]").first().waitFor();
          await menu.getByText("As the DM you get no alerts here. They come in rooms where you play.", { exact: false }).waitFor();
          await groups(sweep, page, "pg-device-open", menu);
          // ta-a: Alert me on my turn with notifications blocked for the site, the longest line under its switch, in the warning color.
          await page.evaluate(() => {
            const win = globalThis as unknown as { Notification: object; document: { dispatchEvent(e: unknown): void }; Event: new (type: string) => unknown };
            Object.defineProperty(win.Notification, "permission", { configurable: true, get: () => "denied" });
            win.document.dispatchEvent(new win.Event("visibilitychange"));
          });
          await menu.locator("[data-turn-alerts-line]").waitFor();
          await groups(sweep, page, "pg-device-turn-alerts-blocked", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-device-turn-alerts-blocked`);
          // ft-1: This device's Features page (docs/design/design-v1-features.md 5), folded as a size starts and every group open, then the line in Map that shows Weather again.
          await menu.getByRole("button", { name: /^Features/ }).click();
          await menu.getByText("Find a part", { exact: true }).waitFor();
          await groups(sweep, page, "pg-features-start", menu);
          await setFolds(menu, true);
          await groups(sweep, page, "pg-features-open", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-features-open`);
          await menu.getByRole("switch", { name: "Weather", exact: true }).click();
          await page.getByRole("button", { name: /^Back to This device/ }).click();
          await menu.getByRole("group", { name: "Hidden on this device" }).getByRole("button", { name: "Show Weather" }).waitFor();
          await groups(sweep, page, "pg-device-weather-hidden", menu);
          await menu.getByRole("group", { name: "Hidden on this device" }).getByRole("button", { name: "Show Weather" }).click();
          await menu.locator('[data-search="menu.this-device.weather.mode"]').waitFor();
          if (await visible(back)) await back.click();
        } finally {
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await asker.delete(`${server.origin}/api/rooms/${run.roomId}/join-requests/${requestId}`).catch(() => {});
      await asker.dispose();
      await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "password" } }).catch(() => {});
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the DM panel, This device or its Features page out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("pg-b");
  });

  test(`pg-c. Scenes with nothing stored, and Fog and vision folded with its No walls tag, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const cave = await caveScene();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await forgetFolds(page);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "Scenes");
          // The DM's own scene is kept over a reload, so the cave is shown once per page kind.
          if (dmSocket.you?.sceneId !== cave) await viewScene(panel, cave);
          // Scenes' groups show their whole summaries, as the DM panel's and This device's do (docs/design/design-v1-polish-pass.md 3.1), so they are held to it too.
          await groups(sweep, page, "pg-scenes-start", panel, panel.locator("[data-panel-group] > div:first-child"));
          const fog = sceneGroupFold(panel, "Fog and vision");
          if ((await fog.getAttribute("aria-expanded")) === "true") await fog.click();
          const vision = sceneGroup(panel, "Fog and vision");
          const tag = vision.getByText(/^No walls · /).filter({ visible: true });
          if (!(await shows(tag))) await sweep.missing(page, "pg-scenes-no-walls", "Fog and vision folded on a map with no walls did not say so");
          else {
            await vision.scrollIntoViewIfNeeded();
            await groups(sweep, page, "pg-scenes-no-walls", panel, vision);
            await shots.take(page, `alignment-${sweep.at}-pg-scenes-no-walls`);
          }
          // pe1: the scenes list in live play 31 lane A's state, the DM on the cave and the players elsewhere, three rows or more, so the chosen row's accent frame stands in a column the edge check reads (3.10, D-261106-217).
          const list = panel.getByRole("heading", { name: "All scenes", exact: true }).locator("xpath=ancestor::*[@data-together][1]");
          if ((await list.locator('li [aria-current="true"]').count()) !== 1 || (await list.locator("li").count()) < 3) sweep.lines.push(`${sweep.at} pg-scenes-list: the list has no chosen row among three or more`);
          await list.scrollIntoViewIfNeeded();
          await groups(sweep, page, "pg-scenes-list", list, list, false);
          // A scene's row is as high as its own words, so one whose kind and size take two lines is higher than the rest.
          sweep.lines.splice(0, sweep.lines.length, ...sweep.lines.filter((line) => !/ pg-scenes-list\S*: kind-height [\d.]+ px, ul "/.test(line)));
          await shots.take(page, `alignment-${sweep.at}-pg-scenes-list`);
        } finally {
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) {
        await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
        await viewScene(await openDmPanel(dm, "Scenes"), run.sceneId).catch(() => {});
        await escapeAll(dm);
      }
    }
    assert.deepEqual(lines, [], "Scenes' groups out of line");
    withinSnapshotBudget("pg-c");
  });

  /*
   * pe1: the swatch rows that stand in a column of rows, flush with it
   * (docs/design/design-v1-polish-pass.md 3.8): the pin pane's Pin color
   * and the image picker's Icons tab's Disk color, whose rings stand in
   * the pane's and the dialog's padding. The pin is placed by the Pin tool,
   * as a DM's tap would, on a square clear of the room's tokens, and taken
   * away after each size. The picker opens from New character's Add image,
   * which makes nothing until it is saved.
   */
  test(`pg-d. the pin pane and the image picker's Icons tab, their swatches on the column's edge, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`pg-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
      await waitFor("the DM's snapshot", () => dmSocket.state);
      const pins = new Set(Object.keys(dmSocket.state?.pins ?? {}));
      try {
        await pickTool(page, "Pin");
        let cell: { x: number; y: number } | null = null;
        for (const c of [{ x: 7, y: 4 }, { x: 12, y: 8 }, { x: 3, y: 11 }]) if (!cell && (await canvasAt(page, c))) cell = c;
        if (!cell) await sweep.missing(page, "pg-pin-pane", "no clear square took the Pin tool's tap");
        else {
          await tapCell(page, BOUNDS, cell);
          const pane = page.getByRole("dialog", { name: "Edit pin" });
          await pane.getByRole("radiogroup", { name: "Pin color" }).waitFor();
          await groups(sweep, page, "pg-pin-pane", pane, pane, false);
          await shots.take(page, `alignment-${sweep.at}-pg-pin-pane`);
          await page.keyboard.press("Escape");
          await pane.waitFor({ state: "detached" });
        }
        await pickTool(page, "Select");

        const characters = await openCharacters(page);
        await characters.getByRole("button", { name: "New character…", exact: true }).click();
        await characters.getByRole("button", { name: "Add image…", exact: true }).first().click();
        const picker = page.getByRole("dialog", { name: "Choose an image" });
        await picker.getByRole("radiogroup", { name: "Disk color" }).waitFor();
        if ((await picker.getByRole("tab", { name: "Icons", exact: true }).getAttribute("aria-selected")) !== "true") sweep.lines.push(`${sweep.at} pg-icons-tab: the picker opens on another tab than Icons`);
        // The tab's own panel: the source tabs above it are the picker's, not the polish pass's.
        await groups(sweep, page, "pg-icons-tab", picker, picker.getByRole("tabpanel"), false);
        // The source tabs on their own: on a phone they stand on one line, or in two rows of three, and Search the web reads Web (IMGPICK-TABS-1).
        await sweep.measure(page, "pg-picker-tabs", picker.getByRole("tablist", { name: "Where the image comes from" }));
        await shots.take(page, `alignment-${sweep.at}-pg-icons-tab`);
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "detached" });
      } finally {
        for (const id of Object.keys(dmSocket.state?.pins ?? {})) if (!pins.has(id)) await ops.send({ t: "pin.remove", pinId: id }).catch(() => {});
        await escapeAll(page);
        await closeSheets(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    assert.deepEqual(lines, [], "the pin pane or the Icons tab out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("pg-d");
  });
}

/** Follow-up batch 32's roots, which the sizes' sweep never reaches. */
export function fu32Tests(): void {
  test(`fu32-a. a short label stands beside its Stepper or choices wherever both fit: the Monsters place card's How many, an area's group save's Slot level, and a companion's It is in Add a companion and its token's Companion group, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (FU31-STEPPER-ROWS)`, async () => {
    await ops.endFight();
    const hound = uuidv7();
    const fireball = uuidv7();
    const lines: string[] = [];
    try {
      await ops.send({ t: "token.create", token: { id: hound, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Hound", ...HOUND_AT, disposition: "ally", ownerIds: [run.patId], companion: { of: run.ids.thornChar, turn: "shared" }, actor: { inline: actor({ srdId: "mastiff" }) } } });
      const dmId = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
      await ops.send({ t: "template.create", template: { id: fireball, sceneId: run.sceneId, shape: "sphere", size: 20, origin: { ...FIREBALL_AT, z: 0 }, yaw: 0, includeOrigin: false, color: "#e5484d", spell: "Fireball", casterId: run.ids.thorn, ownerId: dmId, visibility: "all" } });
      await waitFor("the hound and the Fireball", () => (dmSocket.state?.tokens[hound] && dmSocket.state.templates[fireball] ? true : null));
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        await dmBudgetFor(1);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await stepperRowScreens(sweep, page, fireball);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "template.delete", templateId: fireball }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: hound }).catch(() => {});
    }
    assert.deepEqual(lines, [], "a short label's row out of line");
  });

  test(`fu32-b. the Map builder's row, its mode picker's tiles with an icon on each, even and none of their names cut, and Brush size from 1 to 10 squares, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (D-261026-3, D-261026-4)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      await dmBudgetFor(1);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await builderScreens(sweep, page);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the builder's row, picker or brush out of line");
  });
}

/*
 * This device's Sheet handle (docs/design/design-v1-sheet-swipe.md 4.8): the
 * Menu's This device row, whose detail names it among the page's settings,
 * and the section with its help, the select and the preview under it, at
 * FU30_AT's sizes. Neither was in a sweep before (GRAB-ALIGN). This device's
 * Theme section with it (docs/design/design-v1-light-theme.md 4.1 and 13):
 * its three options on one row with the help under them, and the whole
 * step once more in the light theme, since its colors are its own.
 */
export function grabberTests(): void {
  test(`grab-e. the Menu's This device row, its detail whole with no word alone on its last line, This device's Theme section, its help and three options, and its Sheet handle section, its help, select and preview, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, dark then light, within ${LIMIT_PX} px (docs/design/design-v1-sheet-swipe.md 4.8, design-v1-light-theme.md 4.1)`, async () => {
    const lines: string[] = [];
    try {
      for (const scheme of ["dark", "light"] as const) {
        for (const at of FU30_AT) {
          const sweep = new Sweep(`${atName(at)} ${scheme}`);
          await dmBudgetFor(1);
          const page = await dmPageFor(at.size);
          page.setDefaultTimeout(10_000);
          await openAt(page, at.size, at.scale, { "rvtt.theme": scheme });
          const drawn = await page.evaluate(() => (globalThis as unknown as { document: { documentElement: { getAttribute(n: string): string | null } } }).document.documentElement.getAttribute("data-rvtt-scheme"));
          if (drawn !== scheme) sweep.lines.push(`${sweep.at}: the page is ${drawn}`);
          const menu = await openMenu(page);
          const choice = menu.getByRole("combobox", { name: "Shape" });
          // The Menu may open on another of its pages, as the last step left it.
          const back = menu.getByRole("button", { name: /^Back to Menu/ });
          if (await visible(back)) await back.click();
          const row = menu.getByRole("button", { name: /^This device/ });
          await row.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-menu-row", row);
          const detail = await detailLines(row, "shortcuts");
          if (!detail.found) sweep.lines.push(`${sweep.at} grab-menu-row: the detail does not end "shortcuts"`);
          if (detail.cut) sweep.lines.push(`${sweep.at} grab-menu-row: the detail is cut (${detail.cut})`);
          if (detail.alone) sweep.lines.push(`${sweep.at} grab-menu-row: "${detail.alone}" stands alone on the detail's last line of ${detail.lines}`);
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-menu-row`);
          await row.click();
          await openGroup(menu, "Theme");
          await openGroup(menu, "Sheet handle");
          const section = (name: string) => foldPart(menu, name);
          const themeGroup = menu.getByRole("radiogroup", { name: "Theme" });
          await themeGroup.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-theme", section("Theme"));
          // Three options on one row, at 320 x 568 at 130% too (4.1).
          const tops = await themeGroup.locator(".rvtt-choice").evaluateAll((els) => els.map((e) => Math.round((e as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
          if (tops.length !== 3 || new Set(tops).size !== 1) sweep.lines.push(`${sweep.at} grab-theme: the options stand on ${new Set(tops).size} rows (${tops.join(", ")})`);
          if (!(await themeGroup.getByRole("radio", { name: scheme === "dark" ? "Dark" : "Light", exact: true }).isChecked())) sweep.lines.push(`${sweep.at} grab-theme: ${scheme} is not the chosen option`);
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-theme`);
          await choice.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-sheet-handle", section("Sheet handle"));
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-sheet-handle`);
          if (await visible(back)) await back.click();
          await closeSheets(page);
          await escapeAll(page);
          lines.push(...sweep.lines);
        }
      }
    } finally {
      // The steps after this one draw in the default dark.
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the This device row, the Theme section or the Sheet handle section out of line");
  });
}

/** The crypt of ms2-a: a map scene with a Day and a Night phase, made once for the run. */
let cryptId: string | null = null;

async function cryptScene(): Promise<string> {
  if (cryptId) return cryptId;
  const upload = async (rgb: [number, number, number]) => {
    const data = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    return (await res.json()) as { id: string; width: number; height: number };
  };
  const day = await upload([90, 80, 70]);
  const night = await upload([30, 34, 60]);
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Crypt", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: true, autoWalls: "floor", blockMovement: true, vision: { on: false, light: "bright" } } });
  await ops.send({ t: "scene.setMap", sceneId: id, map: { assetId: day.id, widthPx: day.width, heightPx: day.height, cellPx: 50, originPx: { x: 0, y: 0 } } });
  await ops.send({
    t: "scene.update",
    sceneId: id,
    patch: {
      phases: [
        { id: uuidv7(), name: "Day", assetId: day.id, widthPx: day.width, heightPx: day.height },
        { id: uuidv7(), name: "Night", assetId: night.id, widthPx: night.width, heightPx: night.height, light: "dark" },
      ],
    },
  });
  cryptId = id;
  return id;
}

/** The crypt on hex rows (docs/design/design-v1-hex-grids.md section 8): its Grid shape, its Size row's hexes and its map's grid row on hexes. */
let hexCryptId: string | null = null;

async function hexCryptScene(crypt: string): Promise<string> {
  if (hexCryptId) return hexCryptId;
  const id = uuidv7();
  await ops.send({ t: "scene.duplicate", sceneId: crypt, newSceneId: id, name: "Hex crypt", include: { creatures: false, characters: false, fog: false, drawings: false } });
  await ops.send({ t: "scene.update", sceneId: id, patch: { gridShape: "hexRows" } });
  hexCryptId = id;
  return id;
}

/** The word that opens Sound's Library, in the line that says no music plays. */
const libraryLink = (sound: Locator): Locator => sound.locator("[data-music-idle]").getByRole("button", { name: "Library", exact: true });

/**
 * Shows the DM a scene from its row in the Scenes panel, and waits for its
 * settings and its load to end. The row says it loads (aria-busy) only once the load
 * has run past a short delay (features/scenes/SceneList.tsx), so a row at
 * rest early can still turn under a measure. The load ends when the map
 * is drawn and the board reports it a frame later: the map on the board,
 * two frames, then the row at rest is the scene loaded.
 */
async function viewScene(panel: Locator, sceneId: string): Promise<void> {
  const name = dmSocket.state?.scenes[sceneId]?.name ?? "";
  const row = panel.getByRole("button", { name: new RegExp(`^${name}(?![A-Za-z])`) }).first();
  await pressScene(row);
  await waitFor(`the DM on ${name}`, () => dmSocket.you?.sceneId === sceneId || null);
  const field = panel.getByRole("textbox", { name: "Scene name" }).last();
  await waitFor(`${name}'s settings`, async () => ((await field.inputValue()) === name ? true : null));
  const map = dmSocket.state?.scenes[sceneId]?.map;
  if (map && !map.video) await waitFor(`${name}'s map drawn`, () => mapDrawn(panel.page(), map.widthPx / map.heightPx), SHOWS_MS);
  await twoFrames(panel);
  await waitFor(`${name}'s row at rest`, async () => ((await row.getAttribute("aria-busy")) === null ? true : null), SHOWS_MS);
}

/**
 * Whether the board on screen draws the scene's map picture, found by its
 * name (client/canvas/layers/MapLayer.tsx MAP_IMAGE) so no other image of
 * the same shape stands in for it. A phone draws a smaller copy of the
 * image, so the shape is what is compared, and a scene switched away from
 * keeps no image of the scene before.
 */
function mapDrawn(page: Page, ratio: number): Promise<true | null> {
  return page.evaluate((r) => {
    type Picture = { width: number; height: number; naturalWidth?: number; naturalHeight?: number };
    type Node = { image?: () => Picture | null | undefined };
    type Stage = { width(): number; visible(): boolean; find(selector: string): Node[] };
    const stages = (globalThis as unknown as { Konva?: { stages: Stage[] } }).Konva?.stages ?? [];
    const drawn = stages
      .filter((s) => s.width() > 0 && s.visible())
      .some((s) =>
        s.find(".mapImage").some((n) => {
          const img = n.image?.();
          const w = img?.naturalWidth || img?.width || 0;
          const h = img?.naturalHeight || img?.height || 0;
          return h > 0 && Math.abs(w / h - r) < 0.02;
        }),
      );
    return drawn ? true : null;
  }, ratio);
}

/*
 * ms2-a: the scene settings page (docs/design/design-v1-map-discovery.md 8.4 and
 * 9), and every other page that shows the shared radio cards
 * (components/RadioCards.tsx), at FU30_AT's sizes. The page on
 * the players' scene as it opens, which starts the groups as 8.4 says,
 * with every group folded and with every group open, its map image's
 * question asked, then a map scene with two phases, one in edit. Then Room
 * settings whole, This device's Map detail and the DM panel's Show a
 * handout. Each size starts from no stored folds, as a device that never
 * folded a group.
 */
export function sceneSettingsTests(): void {
  /** "Players here" is a third line under the name, so the players' scene, the battle mat, is the higher row. No other row may be. */
  const playersRowIsHigher = (line: string): boolean => {
    const rows = / scene-settings\S*: kind-height [\d.]+ px, ul "[^"]*": li "Battle mat [^"]*" ([\d.]+) px \| li "Crypt [^"]*" ([\d.]+) px$/.exec(line);
    return rows !== null && Number(rows[1]) > Number(rows[2]);
  };

  test(`ms2-a. the scene settings page as it opens, every group folded and every group open, the map image's question, a map scene's phases with one in edit, Room settings, This device's Map detail and Show a handout, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-map-discovery.md 8.4 and 9)`, async () => {
    await newDmSession();
    const crypt = await cryptScene();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`ms2-${atName(at)}`);
      // A pair spends three of the session's snapshots, so the eight pairs take two sessions.
      await dmBudgetFor(3);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      const forget = () => page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
      if (page.url().startsWith(server.origin)) await forget();
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      try {
        const panel = await openDmPanel(page, "Scenes");
        const name = panel.getByRole("textbox", { name: "Scene name" }).last();
        await name.waitFor();
        // Light and weather opens everywhere, the rest only from 900 px of layout, which 1440 at 130% still is (docs/design/design-v1-scenes-reorg.md 3).
        const wide = at.size.width / at.scale >= 900;
        for (const group of SCENE_GROUP_NAMES) {
          const open = (await sceneGroupFold(panel, group).getAttribute("aria-expanded")) === "true";
          if (open !== (group === "Light and weather" || wide)) sweep.lines.push(`${sweep.at} scene-settings: ${group} starts ${open ? "open" : "folded"}`);
        }
        await name.scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-settings", panel);
        await sweep.add(page, "scene-settings", await groupNameEdges(panel, sweep.at, "scene-settings"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings`);
        for (const group of SCENE_GROUP_NAMES) {
          const fold = sceneGroupFold(panel, group);
          if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
        }
        await sweep.measure(page, "scene-settings-folded", panel);
        await sweep.add(page, "scene-settings-folded", await groupNameEdges(panel, sweep.at, "scene-settings-folded"));
        // Each folded group's header with its summary, on the name's line or under it (docs/design/design-v1-design-pass.md 4.1).
        await sweep.measure(page, "scene-groups-folded", panel.locator("[data-panel-group] > div:first-child"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings-folded`);
        for (const group of SCENE_GROUP_NAMES) await openSceneGroup(panel, group);
        await sweep.measure(page, "scene-settings-open", panel);
        // Light and weather (docs/design/design-v1-scenes-reorg.md 3 and 4.1): the light, then the weather's rows on a clear calm day, a clear day with a strong wind, heavy rain with its compass and the rules switch, and heavy fog's warning.
        const light = sceneGroup(panel, "Light and weather");
        const kind = light.getByRole("combobox", { name: "Weather", exact: true });
        try {
          for (const [label, patch] of [
            ["weather-clear-calm", null],
            ["weather-clear-wind", { kind: "clear", wind: "strong" }],
            ["weather-heavy-rain", { kind: "rain", heavy: true, wind: "strong", toward: 270 }],
            ["weather-heavy-fog", { kind: "fog", heavy: true, wind: "moderate" }],
          ] as const) {
            await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { weather: patch } });
            const want = patch?.kind ?? "clear";
            await waitFor(`${label} drawn`, async () => ((await kind.inputValue()) === want ? true : null));
            if (patch?.wind === "strong") await light.getByText("Direction", { exact: true }).first().waitFor();
            await light.scrollIntoViewIfNeeded();
            await sweep.measure(page, label, light);
            await shots.take(page, `alignment-${sweep.at}-${label}`);
          }
        } finally {
          await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { weather: null } });
        }
        // Scene sound (5) in its three states: none of its own, silent, and a playlist with a background sound.
        const lib = await soundsReady();
        const own = sceneGroup(panel, "Scene sound");
        const sceneName = dmSocket.state?.scenes[run.sceneId]?.name ?? "";
        try {
          for (const [label, sound, line] of [
            ["scene-sound-none", null, `${sceneName} has no sound of its own.`],
            ["scene-sound-silent", { music: null, loops: [] }, `${sceneName} is silent.`],
            ["scene-sound-set", { music: { playlistId: lib.playlist, repeat: "all", fade: 5 }, loops: [{ soundId: lib.loops[0]!, volume: 70 }] }, new RegExp(`^${sceneName}'s sound: `)],
          ] as const) {
            await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { sound } });
            await own.getByText(line, typeof line === "string" ? { exact: true } : undefined).waitFor();
            await own.scrollIntoViewIfNeeded();
            await sweep.measure(page, label, own);
          }
        } finally {
          await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { sound: null } });
        }
        // The players are on this scene, so its map image asks first, with the first map's fog choice.
        const map = sceneGroup(panel, "Map and grid");
        await map.getByRole("button", { name: "Add a map image…" }).click();
        await map.getByText(/^The players are on this scene\./).waitFor();
        await map.scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-map-image-ask", map);
        await shots.take(page, `alignment-${sweep.at}-map-image-ask`);
        await map.getByRole("button", { name: "Cancel", exact: true }).click();
        // A map scene: its image, phases, grid and counts, then a phase in edit.
        await viewScene(panel, crypt);
        await sweep.measure(page, "scene-settings-map", panel);
        await map.getByRole("button", { name: "Edit Night" }).click();
        await map.getByRole("textbox", { name: "Phase name" }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-map-phase-edit", map);
        await shots.take(page, `alignment-${sweep.at}-map-phase-edit`);
        // The button that opened the edit folds it again.
        await map.getByRole("button", { name: "Edit Night" }).click();
        await map.getByRole("textbox", { name: "Phase name" }).waitFor({ state: "detached" });
        await viewScene(panel, run.sceneId);
        await closeSheets(page);

        // The shared radio cards: Room settings whole, then This device's Map.
        const menu = await openMenu(page);
        // The page's header holds Back to Menu, outside a side panel's tab panel.
        const back = page.getByRole("button", { name: /^Back to Menu/ });
        if (await visible(back)) await back.click();
        await menu.getByRole("button", { name: /^Room settings/ }).click();
        await menu.getByRole("group", { name: "Critical Hit damage" }).waitFor();
        await sweep.measure(page, "room-settings", menu);
        await back.click();
        await menu.getByRole("button", { name: /^This device/ }).click();
        // Map: the images, animated maps and the weather (docs/design/design-v1-weather.md 12), each with its still reason's help under it.
        await openGroup(menu, "Map");
        const detail = foldPart(menu, "Map");
        await detail.scrollIntoViewIfNeeded();
        await sweep.measure(page, "this-device-map", detail);
        await back.click();
        await closeSheets(page);
        // Show a handout's dialog, whose Show to is the same cards.
        const dmPanel = await openDmPanel(page, "DM");
        await dmPanel.getByRole("button", { name: "Show a handout…", exact: true }).click();
        const handout = page.getByRole("dialog", { name: "Show a handout", exact: true });
        await handout.getByRole("group", { name: "Show to" }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "show-a-handout", dialogBox(handout));
        await shots.take(page, `alignment-${sweep.at}-show-a-handout`);
        await handout.getByRole("button", { name: "Cancel", exact: true }).click();
        await closeSheets(page);
        // The Universal VTT import, whose Players see is the same cards, from a file written as maps.e2e.ts writes one: its open window is a portal that lets light through, so both of the dialog's named choices show.
        const keep = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 150, g: 140, b: 120 } } }).png().toBuffer();
        const portal = (a: { x: number; y: number }, b: { x: number; y: number }, closed: boolean) => ({ position: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, bounds: [a, b], rotation: 0, closed, freestanding: false });
        const uvtt = {
          format: 0.3,
          resolution: { map_origin: { x: 0.5, y: 0.5 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 50 },
          line_of_sight: [[{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 7 }, { x: 1, y: 7 }, { x: 1, y: 1 }]],
          objects_line_of_sight: [],
          portals: [portal({ x: 4, y: 1 }, { x: 5, y: 1 }, true), portal({ x: 6, y: 7 }, { x: 7, y: 7 }, false)],
          environment: { baked_lighting: true, ambient_light: "ffffffff" },
          lights: [{ position: { x: 5.5, y: 4.5 }, range: 4, intensity: 1, color: "ffeccd8b", shadows: true }],
          image: keep.toString("base64"),
        };
        const scenes = await openDmPanel(page, "Scenes");
        await (await newSceneFromVtt(scenes)).setInputFiles({ name: "Sunken_keep.dd2vtt", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(uvtt)) });
        const importer = page.getByRole("dialog", { name: "Import a Universal VTT map" });
        await importer.getByRole("radiogroup", { name: "Players see", exact: true }).waitFor({ timeout: 30_000 });
        await importer.getByText("Portals that don't block light import as", { exact: true }).waitFor();
        await sweep.measure(page, "uvtt-import", importer);
        await shots.take(page, `alignment-${sweep.at}-uvtt-import`);
        await page.keyboard.press("Escape");
        await importer.waitFor({ state: "detached" });
        await closeSheets(page);
        // The table display's pairing page, in a page of its own at this size. It takes no interface size, so 130% draws as 100%.
        const tv = await page.context().newPage();
        try {
          await tv.setViewportSize({ width: at.size.width, height: at.size.height });
          await tv.goto(`${server.origin}/display`);
          const pairing = tv.locator("section").filter({ has: tv.getByLabel("Code from the DM's screen", { exact: true }) });
          await pairing.waitFor();
          await sweep.measure(tv, "display-pair", pairing);
          await shots.take(tv, `alignment-${sweep.at}-display-pair`);
        } finally {
          await tv.close();
        }
      } finally {
        // The page's own scene goes with it: the next size opens the room anew on the players' scene.
        await forget();
        await escapeAll(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines.filter((line) => !playersRowIsHigher(line)));
    }
    assert.deepEqual(lines, [], "the scene settings page or the radio cards out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("ms2-a");
  });

  /*
   * hx4-a: a hex scene's settings (docs/design/design-v1-hex-grids.md section 8),
   * the crypt's map on hex rows, every group open: Grid shape, the Size row
   * in feet steps with the hexes it holds, and Find the grid and counting
   * off with their reasons. Then Room settings, which name squares or hexes
   * once the room holds a hex scene. A session of its own, since ms2-a's
   * scene switches fill one session's snapshot budget.
   */
  test(`hx4-a. a hex scene's settings, every group open, and Room settings in a room with hexes, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-hex-grids.md section 8)`, async () => {
    await newDmSession();
    const hexCrypt = await hexCryptScene(await cryptScene());
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`hx4-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      try {
        const panel = await openDmPanel(page, "Scenes");
        await viewScene(panel, hexCrypt);
        for (const group of SCENE_GROUP_NAMES) await openSceneGroup(panel, group);
        const map = sceneGroup(panel, "Map and grid");
        await map.getByRole("radiogroup", { name: "Grid shape", exact: true }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-settings-hex", map);
        await sweep.measure(page, "scene-size-hex", sceneGroup(panel, "Size and view"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings-hex`);
        await closeSheets(page);
        const menu = await openMenu(page);
        const back = page.getByRole("button", { name: /^Back to Menu/ });
        if (await visible(back)) await back.click();
        await menu.getByRole("button", { name: /^Room settings/ }).click();
        await menu.getByText("Feet per square or hex", { exact: true }).waitFor();
        await sweep.measure(page, "room-settings-hex", menu);
        await back.click();
        await closeSheets(page);
      } finally {
        await page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
        await escapeAll(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    // Later sweeps start on the players' scene.
    const page = await dmPageFor(FU30_AT.at(-1)!.size);
    await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
    await escapeAll(page);
    assert.deepEqual(lines, [], "a hex scene's settings or Room settings out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("hx4-a");
  });
  floorsRootTests();
  floorLinkBuildTests();
  floorPillTests();
  floorMarkerTests();
  floorMarkerIsoTests();
  hiddenHomesTests();
}

/** A computer and the two upright phones, each at 100% and 130% (docs/design/design-v1-features.md 12). */
const HOMES_AT: Pair[] = ["1440x900", "390x844", "320x568"].flatMap((name) => followupScales(name).map((scale) => ({ size: sizeNamed(name), scale })));

/** The DM's parts whose ways back stand in the homes FT-C placed, hidden on this device. */
const HOMES_HIDDEN = { floors: false, weather: false, builder: false, dungeon: false, tableDisplay: false, companions: false, ddb: false };

/** This device's choices for a DM, written as another window writes them and heard by the page's storage event (features/modules/store.ts). Null shows every part. */
async function setDmParts(page: Page, hidden: Record<string, boolean> | null): Promise<void> {
  await page.evaluate((value) => {
    if (value === null) localStorage.removeItem("rvtt.features");
    else localStorage.setItem("rvtt.features", value);
    const w = globalThis as unknown as { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string | null }) => unknown };
    w.dispatchEvent(new w.StorageEvent("storage", { key: "rvtt.features", newValue: value }));
  }, hidden === null ? null : JSON.stringify({ v: 1, dm: hidden, player: {} }));
}

/**
 * The homes FT-C placed (docs/design/design-v1-features.md 6, 12), each
 * with its Hidden on this device line, as the DM sees them with the parts
 * they hold hidden: the foot of the scene settings, the New scene form,
 * the foot of the DM panel, and on Thorn's page the place of Companions
 * and the stat block's row beside Edit. A sync record makes Thorn hold
 * D&D Beyond, so its line names it.
 */
function hiddenHomesTests(): void {
  test(`ftc-a. the homes with their Hidden on this device line: the scene settings, New scene, the DM panel, and Thorn's Companions and stat block, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-features.md 12)`, async () => {
    await newDmSession();
    const lines: string[] = [];
    let before: NonNullable<typeof dmSocket.state>["characters"][string] | null = null;
    try {
      for (const at of HOMES_AT) {
        const sweep = new Sweep(`ftc-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        if (!before) {
          // A stat block with a sync record, so its row holds Edit and the line where Re-sync stood.
          before = dmSocket.state!.characters[run.ids.thornChar]!;
          await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { ddbSync: { from: "12345678", base: {}, rolls: {} }, ...(before.stats ? {} : { stats: { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } }) } });
          await waitFor("Thorn's block and sync record", () => (dmSocket.state?.characters[run.ids.thornChar]?.ddbSync && dmSocket.state.characters[run.ids.thornChar]?.stats ? true : null));
        }
        const line = (scope: Locator, show: string) => scope.getByRole("group", { name: "Hidden on this device" }).filter({ has: page.getByRole("button", { name: show }) });
        // Each home's line, measured where it stands, or a screen missing.
        const measureLine = async (screen: string, found: Locator, root: Locator, why: string) => {
          if (!(await shows(found))) return sweep.missing(page, screen, why);
          await found.scrollIntoViewIfNeeded();
          await sweep.measure(page, screen, root);
        };
        await setDmParts(page, HOMES_HIDDEN);
        try {
          const scenes = await openDmPanel(page, "Scenes");
          const settings = line(scenes, "Show Floors");
          await measureLine("ftc-scene-settings", settings, settings, "the scene settings held no line with Floors hidden");
          const form = await openNewScene(scenes);
          await measureLine("ftc-new-scene", line(form, "Show Dungeon generator and Map builder"), form, "New scene held no line with Map builder and Dungeon generator hidden");
          await closeSheets(page);
          await escapeAll(page);
          const dmPanel = await openDmPanel(page, "DM");
          const display = line(dmPanel, "Show Table display");
          await measureLine("ftc-dm-panel", display, display, "the DM panel held no line with Table display hidden");
          await closeSheets(page);
          await escapeAll(page);
          const thorn = await thornsPage(page);
          const companions = line(thorn, "Show Companions");
          await measureLine("ftc-companions", companions, companions, "Thorn's page held no line in place of Companions");
          await openGroup(thorn, "Stat block");
          const ddb = line(thorn, "Show D&D Beyond");
          // The row beside Edit, the line wrapping in it.
          await measureLine("ftc-stat-block", ddb, ddb.locator("xpath=.."), "Thorn's stat block held no line in place of Re-sync");
        } finally {
          await setDmParts(page, null);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      const was = before as NonNullable<typeof dmSocket.state>["characters"][string] | null;
      if (was) await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { ddbSync: null, ...(was.stats ? {} : { stats: null, actor: { initBonus: was.actor.initBonus, passivePerception: was.actor.passivePerception } }) } });
    }
    assert.deepEqual(lines, [], "a home's Hidden on this device line out of line, or missing");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("ftc-a");
  });
}

/*
 * flr-a: the screens of several floors (docs/design/design-v1-floors.md 13),
 * measured at FU30_AT's sizes through the roots the contract names
 * (client/features/floors/ids.ts): the Floors group folded and open, a
 * floor's page on the top floor and on the lowest, which has no height row,
 * the top bar's Floor button with its Floors menu or the Menu panel's Floor
 * row where the bar folds it, Move to floor's list in a token's bar, and the
 * DM menu on a floor of the players' scene they have not reached. The
 * Viewing notice is a player's, so it is measured in the lane that draws
 * it (floors-view.e2e.ts).
 * Tower is a scene of its own, deleted at the end, so no other step of the
 * file sees the Floor button.
 */
function floorsRootTests(): void {
  test(`flr-a. the Floors group folded and open, a floor's page, Floor and its menu or the Menu row, and Move to floor's list, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const scout = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    await ops.send({ t: "token.create", token: { id: scout, sceneId: tower, kind: "npc", name: "Scout", size: "medium", x: 5, y: 5, visibility: "all", actor: { inline: actor() } } });
    // Attic is a floor of the players' scene they have not reached, which the DM menu on it must say.
    const attic = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Tower", bounds: BOUNDS }, floor: { beside: upper, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: tower });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`flr-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        if (page.url().startsWith(server.origin)) await page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "Scenes");
          await viewScene(panel, tower);
          const root = (name: Parameters<typeof floorRoot>[0]) => panel.locator(floorRoot(name));
          const fold = sceneGroupFold(panel, "Floors");
          if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
          await sweep.measure(page, "floors-group-folded", root("group"));
          await openSceneGroup(panel, "Floors");
          await root("group").scrollIntoViewIfNeeded();
          await sweep.measure(page, "floors-group", root("group"));
          await shots.take(page, `alignment-${sweep.at}-floors-group`);
          // The top floor's page, with its height row, then the lowest floor's, without.
          const rows = root("group").getByRole("listitem").getByRole("button");
          await rows.first().click();
          await root("page").waitFor();
          await sweep.measure(page, "floors-page", root("page"));
          // measureAlignment centers, so a row that squeezed its words and ran past the page's side read as aligned (LP36-A-FLR-1).
          await sweep.add(page, "floors-page-contained", await containmentLines(root("page"), `${sweep.at} floors-page`));
          await shots.take(page, `alignment-${sweep.at}-floors-page`);
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await rows.last().click();
          await root("page").waitFor();
          await sweep.measure(page, "floors-page-lowest", root("page"));
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await closeSheets(page);

          // Floor in the top bar with its menu, or where the bar folded it, the Menu panel's Floor row.
          const button = page.locator(floorRoot("button"));
          if (await visible(button)) {
            await sweep.measure(page, "floors-button", button);
            await button.first().click();
            await page.locator(floorRoot("menu")).first().waitFor();
            await sweep.measure(page, "floors-menu", page.locator(floorRoot("menu")));
            await shots.take(page, `alignment-${sweep.at}-floors-menu`);
            await escapeAll(page);
          } else {
            const menu = await openMenu(page);
            // The Menu panel loads its body on first open, so its Floor row comes a moment after the panel does.
            const row = menu.locator(floorRoot("menu-row"));
            await shows(row.first());
            await sweep.measure(page, "floors-menu-row", row);
            await closeSheets(page);
          }

          // Move to floor in Scout's bar.
          await tapCell(page, BOUNDS, { x: 5, y: 5 });
          const bar = page.getByRole("dialog", { name: "Scout actions" });
          await bar.waitFor();
          await expandBar(bar);
          const open = await barControl(bar, /^(Move to floor…|Floor…)$/);
          await open.scrollIntoViewIfNeeded();
          await open.click();
          await sweep.measure(page, "floors-move-list", bar.locator(floorRoot("move-list")));
          await shots.take(page, `alignment-${sweep.at}-floors-move-list`);
          await escapeAll(page);

          // The DM menu on Attic, a floor of the players' scene they have not reached: Bring everyone here off, with its line.
          const showFloor = async (name: string) => {
            const scenes = await openDmPanel(page, "Scenes");
            await openSceneGroup(scenes, "Floors");
            const back = scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" });
            if ((await back.count()) > 0) await back.click();
            await scenes.locator(floorRoot("group")).getByRole("button", { name: new RegExp(`^${name},`) }).click();
            await goToFloor(scenes.locator(floorRoot("page")));
            await scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" }).click();
            await closeSheets(page);
          };
          await showFloor("Attic");
          const dmMenu = await openChipMenu(page, "dm", "dm");
          if (!dmMenu) await sweep.missing(page, "floors-dm-menu", "the DM chip opened no menu");
          else {
            await sweep.measure(page, "floors-dm-menu", dmMenu);
            const bring = chipItem(dmMenu, "bringEveryone");
            if (!(await bring.innerText()).includes("Players haven't reached Attic")) sweep.lines.push(`${sweep.at} floors-dm-menu: Bring everyone here does not say the players haven't reached Attic`);
            await shots.take(page, `alignment-${sweep.at}-floors-dm-menu`);
          }
          await escapeAll(page);
          await showFloor("Ground floor");
        } finally {
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      // Later steps start on the players' scene.
      const page = await dmPageFor(FU30_AT.at(-1)!.size);
      await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
      await escapeAll(page);
    }
    assert.deepEqual(lines, [], "the floors screens out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("flr-a");
  });
}

/*
 * flrk-a: the builder's side of stairs and ladders (docs/design/design-v1-floors.md
 * phase 2, 13), measured at FU30_AT's sizes: the Map builder's row in Between
 * floors with its Kind and To choices open, an end's pane (data-link-pane)
 * and with Remove armed, and the Floors group and a floor's page with their
 * stairs' reasons. Tower is a scene of its own, deleted at the end.
 */
function floorLinkBuildTests(): void {
  test(`flrk-a. the Map builder's row in Between floors with Kind and To, an end's pane, and the floors group and page where stairs turn the adds and moves off, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const attic = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Tower", bounds: BOUNDS }, floor: { beside: upper, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`flrk-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        if (page.url().startsWith(server.origin)) await page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // The stairs are put and removed at each size, so each size's pair takes new ids.
        const stairs = uuidv7();
        try {
          await viewScene(await openDmPanel(page, "Scenes"), tower);
          await closeSheets(page);
          await escapeAll(page);
          // Put while the page is open, so it reads the pair as an op's event and never depends on what a snapshot holds.
          await ops.send({ t: "floorLink.put", link: { id: stairs, pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });

          // The builder's row in Between floors, and each choice open.
          await pickTool(page, "Map builder");
          const bar = page.getByRole("toolbar", { name: "Map builder options" });
          await bar.waitFor();
          await page.locator('[data-options-line="shown"]').first().waitFor();
          await pickOption(page, "Map builder", "Builder mode", "Between floors");
          await bar.getByRole("button", { name: /^Builder mode: Between floors/ }).waitFor();
          await sweep.measure(page, "flrk-builder-row", bar);
          await shots.take(page, `alignment-${sweep.at}-flrk-builder-row`);
          for (const group of ["Kind", "To"]) {
            const chip = bar.getByRole("button", { name: new RegExp(`^${group}:`) });
            if (!(await visible(chip))) {
              // Behind ⋯ where the row has no room: its choice is measured there.
              await bar.getByRole("button", { name: "More options" }).click();
              await sweep.measure(page, `flrk-${group.toLowerCase()}-more`, page.getByRole("dialog", { name: "More Map builder options" }));
              await escapeAll(page);
              continue;
            }
            await chip.first().click();
            const picker = page.getByRole("dialog", { name: group });
            await picker.waitFor();
            await sweep.measure(page, `flrk-${group.toLowerCase()}-picker`, picker);
            await shots.take(page, `alignment-${sweep.at}-flrk-${group.toLowerCase()}-picker`);
            await escapeAll(page);
          }

          // An end's pane, and with Remove armed, which asks in its own box.
          await tapCell(page, BOUNDS, { x: 6, y: 6 });
          const pane = page.locator(`[${LINK_PANE_ATTR}]`);
          if (!(await shows(pane))) await sweep.missing(page, "flrk-pane", "a tap on an end opened no pane");
          else {
            await sweep.measure(page, "flrk-pane", pane);
            await shots.take(page, `alignment-${sweep.at}-flrk-pane`);
            const remove = pane.getByRole("button", { name: /^Remove both ends\??$/ });
            await remove.scrollIntoViewIfNeeded();
            const was = (await remove.boundingBox())!;
            await remove.click();
            await pane.getByRole("button", { name: "Remove both ends?", exact: true }).waitFor();
            const now = (await remove.boundingBox())!;
            if ([now.x - was.x, now.y - was.y, now.width - was.width, now.height - was.height].some((d) => Math.abs(d) > 1)) lines.push(`${sweep.at} flrk-pane-armed: Remove goes from ${JSON.stringify(was)} to ${JSON.stringify(now)}`);
            await sweep.measure(page, "flrk-pane-armed", pane);
            await shots.take(page, `alignment-${sweep.at}-flrk-pane-armed`);
          }
          await escapeAll(page);
          await pickTool(page, "Select");

          // The Floors group with Add a floor above off for the stairs, and Upper floor's page with Move up off.
          const panel = await openDmPanel(page, "Scenes");
          const root = (name: Parameters<typeof floorRoot>[0]) => panel.locator(floorRoot(name));
          await openSceneGroup(panel, "Floors");
          await root("group").scrollIntoViewIfNeeded();
          await root("group").getByText("Stairs join Ground floor and Upper floor.", { exact: false }).filter({ visible: true }).waitFor();
          await sweep.measure(page, "flrk-floors-group", root("group"));
          await shots.take(page, `alignment-${sweep.at}-flrk-floors-group`);
          await root("group").getByRole("button", { name: /^Upper floor,/ }).click();
          await root("page").waitFor();
          await root("page").getByText("Stairs join Ground floor and Upper floor.", { exact: false }).filter({ visible: true }).waitFor();
          await sweep.measure(page, "flrk-floor-page", root("page"));
          await shots.take(page, `alignment-${sweep.at}-flrk-floor-page`);
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await closeSheets(page);
        } finally {
          await ops.send({ t: "floorLink.delete", linkId: stairs }).catch(() => {});
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      // Later steps start on the players' scene. A failure here must not hide the one that brought the test here.
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("flrk-a: going back to the players' scene failed", err);
      }
    }
    assert.deepEqual(lines, [], "the stairs' builder screens out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("flrk-a");
  });
}

/** The words of every board pill Konva draws, one entry a pill with its lines joined by a newline. */
async function boardPillWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Label = { isVisible(): boolean; getText(): { text(): string } | undefined };
    const konva = (globalThis as unknown as { Konva?: { stages: { find(selector: string): Label[] }[] } }).Konva;
    return (konva?.stages ?? []).flatMap((stage) => stage.find("Label").filter((l) => l.isVisible()).map((l) => l.getText()?.text() ?? ""));
  });
}

/** Every board pill's words and box, in page px, as Konva draws it. */
async function boardPillBoxes(page: Page): Promise<{ text: string; l: number; t: number; r: number; b: number }[]> {
  return page.evaluate(() => {
    type Rect = { x: number; y: number; width: number; height: number };
    type Label = { isVisible(): boolean; getText(): { text(): string } | undefined; getClientRect(o: { skipStroke: boolean }): Rect };
    type Stage = { container(): { getBoundingClientRect(): { left: number; top: number } }; find(selector: string): Label[] };
    const konva = (globalThis as unknown as { Konva?: { stages: Stage[] } }).Konva;
    return (konva?.stages ?? []).flatMap((stage) => {
      const host = stage.container().getBoundingClientRect();
      return stage.find("Label").filter((l) => l.isVisible()).map((l) => {
        const r = l.getClientRect({ skipStroke: true });
        return { text: l.getText()?.text() ?? "", l: host.left + r.x, t: host.top + r.y, r: host.left + r.x + r.width, b: host.top + r.y + r.height };
      });
    });
  });
}

/**
 * FL2-POLISH: the turn marker's reading hangs under the ring where a creature's moves began, here just over the
 * stairs' top edge, where the end's name hangs. The name goes under the end instead, so no two pills meet.
 */
function floorMarkerTests(): void {
  test("fu53-marker. a stairs end's name keeps clear of the turn marker beside it at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const goblin = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: goblin, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 5, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      await ops.endFight();
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: goblin, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
      await ops.send({ t: "encounter.next" });
      await ops.send({ t: "token.move", tokenId: goblin, x: 9, y: 5 });
      for (const at of FU30_AT) {
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await viewScene(await openDmPanel(page, "Scenes"), tower);
        await closeSheets(page);
        await escapeAll(page);
        const where = `${at.size.name} at ${at.scale * 100}%`;
        await waitFor(`the stairs pill at ${where}`, async () => ((await boardPillWords(page)).some((w) => w.includes("Up to")) ? true : null), 8_000).catch(() => null);
        const pills = await boardPillBoxes(page);
        const marker = pills.find((p) => /ft/.test(p.text));
        for (const p of pills) {
          if (p === marker || !marker) continue;
          const w = Math.min(p.r, marker.r) - Math.max(p.l, marker.l);
          const h = Math.min(p.b, marker.b) - Math.max(p.t, marker.t);
          if (w > 0 && h > 0) lines.push(`${where}: "${p.text.replace("\n", " / ")}" meets the marker "${marker.text.replace("\n", " / ")}" by ${w.toFixed(1)} x ${h.toFixed(1)} px`);
        }
        console.log(`fu53-marker ${where}: ${pills.map((p) => `${p.text.replace("\n", " / ")} at ${p.l.toFixed(0)},${p.t.toFixed(0)}`).join(" | ")}`);
        await shots.take(page, `alignment-fu53-marker-${at.size.name}-${at.scale}`);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: goblin }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("fu53-marker: going back to the players' scene failed", err);
      }
      await restartFight();
    }
    assert.deepEqual(lines, [], "a stairs name meets the turn marker");
  });
}

/**
 * B53-SOL-02: in Isometric the marker stands upright where the view puts its point, so a reading apart from the
 * stairs' name on the map can stand over it on screen: a creature that moved from just above the stairs to the
 * right. The name goes under the end there too.
 */
function floorMarkerIsoTests(): void {
  test("b53fix-marker-iso. in Isometric a stairs end's name keeps clear of the turn marker that stands over it on screen, at 1440 x 900", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const goblin = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    const size = SIZES.find((s) => s.width === 1440)!;
    const page = await dmPageFor(size);
    const view = async (name: "Isometric" | "Top-down") => {
      await page.getByRole("button", { name: /^View: / }).click();
      const menu = page.getByRole("radio", { name }).first();
      await menu.check();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: `View: ${name}` }).waitFor();
    };
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: goblin, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 3, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      // The step before restarts the room's fight, which the DM's copy may not show yet.
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: goblin, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
      await ops.send({ t: "encounter.next" });
      await ops.send({ t: "token.move", tokenId: goblin, x: 9, y: 3 });
      page.setDefaultTimeout(10_000);
      await openAt(page, size, 1);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await viewScene(await openDmPanel(page, "Scenes"), tower);
      await closeSheets(page);
      await escapeAll(page);
      await view("Isometric");
      await waitFor("the stairs pill in Isometric", async () => ((await boardPillWords(page)).some((w) => w.includes("Up to")) ? true : null), SHOWS_MS);
      const pills = await boardPillBoxes(page);
      const marker = pills.find((p) => /ft/.test(p.text));
      if (!marker) lines.push("no turn marker drew");
      for (const p of pills) {
        if (p === marker || !marker) continue;
        const w = Math.min(p.r, marker.r) - Math.max(p.l, marker.l);
        const h = Math.min(p.b, marker.b) - Math.max(p.t, marker.t);
        if (w > 0 && h > 0) lines.push(`"${p.text.replace("\n", " / ")}" meets the marker "${marker.text.replace("\n", " / ")}" by ${w.toFixed(1)} x ${h.toFixed(1)} px`);
      }
      console.log(`b53fix-marker-iso: ${pills.map((p) => `${p.text.replace("\n", " / ")} at ${p.l.toFixed(0)},${p.t.toFixed(0)}`).join(" | ")}`);
      await shots.take(page, "alignment-b53fix-marker-iso");
    } finally {
      await view("Top-down").catch((err) => console.error("b53fix-marker-iso: going back to Top-down failed", err));
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: goblin }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("b53fix-marker-iso: going back to the players' scene failed", err);
      }
      await restartFight();
    }
    assert.deepEqual(lines, [], "a stairs name meets the turn marker in Isometric");
  });
}

/**
 * FL2-POLISH: the stairs' name pill keeps "Up to Upper floor" whole beside "Not reached yet" where the room has
 * the width, the value on a line under it, never the name cut to "Up to Uppe…" at the desktop's width.
 */
function floorPillTests(): void {
  test("fu53-pill. the DM's stairs pill keeps Up to Upper floor whole beside Not reached yet, and the bar of a creature on the stairs with Go up, at 1280 x 800, 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const warrior = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: warrior, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 6, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      for (const at of [...FU30_AT, { size: IC2_DESK, scale: 1 }]) {
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await viewScene(await openDmPanel(page, "Scenes"), tower);
        await closeSheets(page);
        await escapeAll(page);
        const where = `${at.size.name} at ${at.scale * 100}%`;
        const pill = await waitFor(`the stairs pill at ${where}`, async () => (await boardPillWords(page)).find((w) => w.includes("Up to")) ?? null, at.size.touch ? 8_000 : SHOWS_MS).catch(() => null);
        // A phone zoomed out draws no name at all (trapNameShown), so a missing pill is no cut one there. A desktop's zoom shows it, so there it must draw.
        if (pill === null && !at.size.touch) lines.push(`${where}: no stairs pill drew`);
        if (pill !== null && !/^Up to Upper floor( · |\n)Not reached yet$/.test(pill)) lines.push(`${where}: the stairs pill reads ${JSON.stringify(pill)}`);
        await shots.take(page, `alignment-fu53-pill-${at.size.name}-${at.scale}`);
        console.log(`fu53-pill ${where}: ${JSON.stringify(pill)}`);
        // The bar of a creature standing on the stairs, with Go up in it (the strip's icon where the bar is short of room), measured as the sweep's own root.
        const sweep = new Sweep(`fu53-${atName(at)}`);
        const bar = await selectToken(page, "Goblin Warrior", { x: 6, y: 6 });
        if (!bar) await sweep.missing(page, "fu53-go-up", "a tap on the creature on the stairs opened no bar");
        else {
          const up = bar.locator('[data-climb="up"]:visible').first();
          // Where the strip has no room, Go up is behind Expand, as flrl-9 finds it.
          if (!(await showsWithin(up, 3_000)) && (await bar.getAttribute("data-bar-state")) === "rest") await expandBar(bar);
          if (await shows(up)) await sweep.measure(page, "fu53-go-up", bar);
          else await sweep.missing(page, "fu53-go-up", "the bar offers no Go up");
        }
        lines.push(...sweep.lines);
        await escapeAll(page);
      }
    } finally {
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("fu53-pill: going back to the players' scene failed", err);
      }
    }
    assert.deepEqual(lines, [], "the stairs pill is cut or missing");
  });
}

/**
 * A row's detail line as drawn: how many lines it wraps onto, whether its
 * box cuts its words, and its last word when that stands alone on the last
 * line though the line above has others. A no-break space joins two words
 * into one that wraps whole, so it counts as words that share the line.
 */
async function detailLines(row: Locator, ending: string): Promise<{ found: boolean; lines: number; cut: string; alone: string }> {
  return row.evaluate((el, end) => {
    type Rect = { left: number; top: number; width: number };
    type TextNode = { textContent: string | null; parentElement: { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; parentElement: unknown } | null };
    type R = { setStart(n: TextNode, o: number): void; setEnd(n: TextNode, o: number): void; getClientRects(): ArrayLike<Rect> };
    const doc = (globalThis as unknown as { document: { createRange(): R; createTreeWalker(root: unknown, what: number): { nextNode(): TextNode | null } } }).document;
    const walker = doc.createTreeWalker(el, 4);
    let node: TextNode | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? "").trim().endsWith(end)) node = n;
    if (!node) return { found: false, lines: 0, cut: "", alone: "" };
    const text = node.textContent ?? "";
    const whole = doc.createRange();
    whole.setStart(node, 0);
    whole.setEnd(node, text.length);
    const rects = Array.from(whole.getClientRects()).filter((r) => r.width > 1);
    const tops = [...new Set(rects.map((r) => Math.round(r.top)))];
    // The words' own span wraps inside the row's detail box, which cuts with an ellipsis what it cannot show.
    const box = node.parentElement?.parentElement as { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number } | null;
    const cut = box && (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1) ? `${box.scrollWidth} x ${box.scrollHeight} in ${box.clientWidth} x ${box.clientHeight}` : "";
    const lastWord = text.trimEnd().slice(Math.max(text.trimEnd().lastIndexOf(" "), text.trimEnd().lastIndexOf("\u00a0")) + 1);
    const word = doc.createRange();
    word.setStart(node, text.trimEnd().length - lastWord.length);
    word.setEnd(node, text.trimEnd().length);
    const wordRect = Array.from(word.getClientRects()).filter((r) => r.width > 1)[0];
    const lastLine = rects.filter((r) => Math.round(r.top) === tops[tops.length - 1]);
    const lineLeft = Math.min(...lastLine.map((r) => r.left));
    const alone = tops.length > 1 && wordRect !== undefined && Math.abs(wordRect.left - lineLeft) < 1 ? lastWord : "";
    return { found: true, lines: tops.length, cut, alone };
  }, ending);
}

/*
 * The isometric view's choice (docs/design/design-v1-isometric-view.md 8): the
 * top bar with the View button, the View menu in both views, and Scene
 * settings' Suggested view, at FU30_AT's sizes.
 */

/** A DM panel: its side panel tab from 900 px up, else its sheet from Panels. */
async function openDmPanel(page: Page, title: string): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if (await visible(tabs)) {
    await openSideTab(page, title);
    return page.getByRole("tabpanel", { name: sideTabName(title) });
  }
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  if (await visible(sheet)) return sheet;
  await closeSheets(page);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await sheet.waitFor();
  return sheet;
}

/**
 * A top bar's View button: whole on the screen with Fit beside it, its
 * icon in its middle, and its middle on Fit's line. The bar's own row is
 * not this step's: its connection dot and chip were never one height.
 */
async function isoTopBar(sweep: Sweep, page: Page, screen: string): Promise<void> {
  const view = page.getByRole("button", { name: /^View: / });
  const fit = page.getByRole("button", { name: "Fit the map to the screen" });
  // Where the bar folded the View button into the menus, its other buttons stay whole, Undo and Chat always (D-261026-12, D-261225-565). Redo folds last, into the DM menu.
  const folded = (await view.count()) === 0;
  const dm = (await page.getByRole("button", { name: "Undo", exact: true }).count()) > 0;
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  const whole: [string, Locator][] = [
    ["Fit", fit],
    ...(folded ? [] : [["View", view] as [string, Locator]]),
    ...(dm ? [["Undo", page.getByRole("button", { name: "Undo", exact: true })] as [string, Locator]] : []),
    ...((await redo.count()) > 0 ? [["Redo", redo] as [string, Locator]] : []),
    ["Chat", page.getByRole("banner").getByRole("button", { name: /^Chat/ })],
  ];
  for (const [what, button] of whole) {
    if (!(await wholeInReach(button))) sweep.lines.push(`${sweep.at} ${screen}: ${what} is not whole on the screen, or another control covers part of it`);
  }
  const lead = folded ? fit : view;
  const beside = !folded ? fit : dm ? page.getByRole("button", { name: "Undo", exact: true }) : page.getByRole("button", { name: "Find my token" });
  await sweep.measure(page, screen, lead);
  const [a, b] = [await lead.boundingBox(), await beside.boundingBox()];
  if (a && b && Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) > LIMIT_PX) sweep.lines.push(`${sweep.at} ${screen}: the bar's buttons are off one line, ${a.y + a.height / 2} and ${b.y + b.height / 2}`);
}

/** A line for each view name in the help that breaks over lines: "Top-down" broke at its hyphen at 320 px and 130% (ISO5-OPUS-5). */
async function viewNameWhole(root: Locator, at: string): Promise<string[]> {
  const names = root.locator("[data-view-name]");
  await names.first().waitFor();
  const rects = await names.evaluateAll((els) => els.map((el) => [(el as unknown as { textContent: string }).textContent, (el as unknown as { getClientRects(): { length: number } }).getClientRects().length] as const));
  return rects.filter(([, n]) => n !== 1).map(([words, n]) => `${at} iso5-help: "${words}" drawn over ${n} lines`);
}

/** iso5-a, the last screen check in alignment-settings.e2e.ts, before its console check. */
export function isoChoiceTests(): void {
  test(`iso5-a. the top bar with the View button, for the DM and for Pat, or the room menu's View row where the bar folds it, the View menu in Top-down and in Isometric, and Scene settings' Suggested view, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-isometric-view.md 8)`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`iso5-${atName(at)}`);
      pat.setDefaultTimeout(10_000);
      await openAt(pat, at.size, at.scale);
      await isoTopBar(sweep, pat, "iso5-pat-top-bar");
      await pat.goto("about:blank");
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      const menu = page.getByRole("dialog", { name: "View" });
      // On a DM's phone the View button folds into the room's menu as its View row too (D-261026-12, D-261225-564).
      const folded = (await page.getByRole("button", { name: /^View: / }).count()) === 0;
      const open = async (shown: string) => {
        if (folded) {
          const roomMenu = await openDmPanel(page, "Menu");
          const row = roomMenu.getByRole("button", { name: /^View/ });
          // The menu's panel loads as it opens.
          await row.waitFor();
          await row.scrollIntoViewIfNeeded();
          await sweep.measure(page, "iso5-menu-row", row);
          // Its detail names the views too, each kept on one line (ISO5-OPUS-10).
          await sweep.add(page, "iso5-menu-row", await viewNameWhole(row, sweep.at));
          await shots.take(page, `alignment-iso5-menu-row-${shown}-${atName(at)}`);
          await row.click();
        } else await page.getByRole("button", { name: /^View: / }).click();
        await menu.waitFor();
      };
      const close = async () => {
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
        if (folded) await closeSheets(page);
      };
      await isoTopBar(sweep, page, "iso5-top-bar");
      await open("top-down");
      await sweep.measure(page, "iso5-menu-top-down", menu);
      await sweep.add(page, "iso5-menu-top-down", await viewNameWhole(menu, sweep.at));
      await shots.take(page, `alignment-iso5-menu-top-down-${atName(at)}`);
      await menu.getByRole("radio", { name: "Isometric" }).check();
      await menu.getByRole("button", { name: "Turn right", exact: true }).waitFor();
      await sweep.measure(page, "iso5-menu-isometric", menu);
      await shots.take(page, `alignment-iso5-menu-isometric-${atName(at)}`);
      await close();
      await isoTopBar(sweep, page, "iso5-top-bar-isometric");
      await shots.take(page, `alignment-iso5-top-bar-isometric-${atName(at)}`);
      await open("isometric");
      await menu.getByRole("radio", { name: "Follow the scene" }).check();
      await close();
      const scenes = await openDmPanel(page, "Scenes");
      // A phone starts the Size and view group folded (docs/design/design-v1-map-discovery.md 8.4).
      await openSceneGroup(scenes, "Size and view");
      const row = scenes.getByRole("radiogroup", { name: "Suggested view" }).locator("xpath=../..");
      await row.scrollIntoViewIfNeeded();
      await sweep.measure(page, "iso5-suggested-view", row);
      await shots.take(page, `alignment-iso5-suggested-view-${atName(at)}`);
      await closeSheets(page);
      await escapeAll(page);
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the view choice out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.pat.errors, [], "Pat's page logged errors");
    withinSnapshotBudget("iso5-a");
  });
}

/*
 * Map discovery's builder note and forget question
 * (docs/design/design-v1-map-discovery.md 9): the Map builder's row with the note
 * it shows while the party sees the cells being built, on a lit scene with
 * fog and party vision on where Pat's scout stands, and the question a
 * change asks before it runs past what players' remembered map keeps, at
 * FU30_AT's sizes. The players and the DM go back to the room's scene
 * after.
 */
const BUILD_IN_SIGHT = "The party can see where you are building, so they see it as you build. Build before players come here, or tap Fog all when done.";

/** Moves the DM's page to a scene from its Scenes panel, and waits for its copy to say so. */
async function dmOnScene(page: Page, sceneId: string): Promise<void> {
  if (dmSocket.you?.sceneId === sceneId) return;
  const name = dmSocket.state?.scenes[sceneId]?.name ?? "";
  assert.ok(name, `no scene ${sceneId} in the DM's copy`);
  const panel = await openDmPanel(page, "Scenes");
  await pressScene(panel.getByRole("button", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).first());
  await waitFor(`the DM on ${name}`, () => dmSocket.you?.sceneId === sceneId || null, 30_000);
  await closeSheets(page);
  await escapeAll(page);
}

export function md4Tests(): void {
  test(`md4-a. the Map builder's row with its note that the party sees where the DM builds, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-map-discovery.md 9)`, async () => {
    await newDmSession();
    await ops.endFight();
    const cave = uuidv7();
    const scout = uuidv7();
    const lines: string[] = [];
    let page: Page | null = null;
    try {
      await ops.send({ t: "scene.create", scene: { id: cave, name: "Lit cave", bounds: { w: 12, h: 8 }, fogEnabled: true, blockMovement: true, vision: { on: true, light: "bright" } } });
      await ops.send({ t: "token.create", token: { id: scout, sceneId: cave, size: "medium", visibility: "all", kind: "pc", name: "Scout", x: 1, y: 4, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor() } } });
      await ops.send({ t: "room.setPlayerScene", sceneId: cave });
      for (const [i, at] of FU30_AT.entries()) {
        const sweep = new Sweep(`md4-${atName(at)}`);
        page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, cave);
        await page.locator(".konvajs-content").first().waitFor();
        await pickTool(page, "Map builder");
        await pickOption(page, "Map builder", "Builder mode", "Brush");
        // A stroke across open ground the scout sees, so the row says the party sees it. Each size paints a column of its own, as a stroke over floor already painted builds nothing, and the cave's 12 columns hold more pairs than its 8 rows.
        // The columns come toward the scout, from the far side: a stroke behind the walls of the floor built before is out of his sight.
        // Panned clear of the bars first, as a short layout such as 720 x 450 puts the stroke under them.
        await clearAt(page, { x: 10.5 - i, y: 3.5 });
        await dragCells(page, { w: 12, h: 8 }, { x: 10 - i, y: 2 }, { x: 10 - i, y: 4 });
        const bar = page.getByRole("toolbar", { name: "Map builder options" });
        if (await shows(bar.getByText(await pointerText(page, BUILD_IN_SIGHT)).first())) {
          await sweep.measure(page, "md4-builder-note", bar);
          await shots.take(page, `alignment-md4-builder-note-${atName(at)}`);
          // Where the row cuts the note short, a tap opens it whole.
          const cut = page.locator('[data-options-line="shown"] button[aria-expanded="false"]');
          if ((await cut.count()) > 0) {
            await cut.first().click();
            const open = page.locator('[data-options-line="open"]');
            await open.waitFor();
            await sweep.measure(page, "md4-builder-note-open", open);
            // Opened, the whole note shows: its last words are not left below a scroll (MD4-LK-4).
            const clipped = await open.first().evaluate((el) => {
              // The words scroll inside the line's button, in its first span (measure/controls.tsx OptionsLine).
              const text = el.querySelector("button > span");
              return text ? text.scrollHeight - text.clientHeight : 0;
            });
            if (clipped > 1) lines.push(`${atName(at)} md4-builder-note-open: the note's end is cut off by ${clipped} px`);
            await shots.take(page, `alignment-md4-builder-note-open-${atName(at)}`);
            await open.getByRole("button").first().click();
          }
        } else await sweep.missing(page, "md4-builder-note", "a stroke in the party's sight showed no note");
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: cave }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the builder's note out of line");
    withinSnapshotBudget("md4-a");
  });

  test(`md4-b. the forget question, asked before Clear build clears a cavern the party saw past what players' remembered map can keep, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px, Escape answering no and the build left whole (docs/design/design-v1-map-discovery.md 9)`, async () => {
    await newDmSession();
    await ops.endFight();
    const cavern = uuidv7();
    const scout = uuidv7();
    const bounds = { w: 80, h: 64 };
    const lines: string[] = [];
    let page: Page | null = null;
    try {
      // Pat's scout sees the whole bright cavern, floored in stone, and the players leave it: clearing it asks the
      // party's memory to keep 5,120 squares of floor at 16 bytes apiece, past its 64 KiB, in one op.
      await ops.send({ t: "scene.create", scene: { id: cavern, name: "Great cavern", bounds, fogEnabled: true, blockMovement: true, vision: { on: true, light: "bright" } } });
      for (let y = 0; y < bounds.h; y += 16) await ops.send({ t: "build.rect", sceneId: cavern, terrain: "stone", x: 0, y, w: bounds.w, h: 16 });
      await ops.send({ t: "token.create", token: { id: scout, sceneId: cavern, size: "medium", visibility: "all", kind: "pc", name: "Scout", x: 40, y: 32, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor() } } });
      // The players go there first, so the DM's page opens on it and spends no snapshot on a switch.
      await ops.send({ t: "room.setPlayerScene", sceneId: cavern });
      page = await dmPageFor(FU30_AT[0]!.size);
      await openAt(page, FU30_AT[0]!.size, FU30_AT[0]!.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dmOnScene(page, cavern);
      const explored = () => Object.keys(dmSocket.state?.exploredTiles ?? {}).filter((k) => k.startsWith(`${cavern}:`)).length;
      // 16-cell fog tiles, 5 across and 4 down.
      await waitFor("the cavern explored", () => (explored() === 20 ? true : null), 30_000);
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
      const built = () => dmSocket.state?.buildChunks[`${cavern}:0,0`]?.cells["0,0"];
      for (const at of FU30_AT) {
        const sweep = new Sweep(`md4-${atName(at)}`);
        page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, cavern);
        await page.locator(".konvajs-content").first().waitFor();
        await pickTool(page, "Map builder");
        await page.getByRole("toolbar", { name: "Map builder options" }).getByRole("button", { name: "More options" }).click();
        const more = page.getByRole("dialog", { name: "More Map builder options" });
        await removeTwice(more, "Clear build");
        if (await more.isVisible()) await page.keyboard.press("Escape");
        const ask = page.getByRole("dialog", { name: "Remembered map" });
        if (await shows(ask)) {
          await sweep.measure(page, "md4-forget-question", ask);
          await shots.take(page, `alignment-md4-forget-question-${atName(at)}`);
          await page.keyboard.press("Escape");
          if (!(await ask.waitFor({ state: "detached", timeout: 3_000 }).then(() => true, () => false))) lines.push(`${sweep.at} md4-forget-question: Escape left it open`);
          if (built() !== "stone") lines.push(`${sweep.at} md4-forget-question: Escape cleared the cavern`);
        } else await sweep.missing(page, "md4-forget-question", "Clear build asked nothing");
        await escapeAll(page);
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: cavern }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the forget question out of line");
    withinSnapshotBudget("md4-b");
  });
}

/**
 * Arms a confirm button that sits in a tool's options row or behind ⋯, and
 * returns the lines for what is wrong with it: the armed words cut off by
 * the button or its pop-up, or the armed pop-up out of line (LP49-CONFIRM-1).
 */
async function armedConfirmLines(page: Page, sweep: Sweep, tool: string, label: string, pressName = label): Promise<string[]> {
  // A phone's tool strip is still scrolling when the page opens, so a first tap can miss.
  await pickTool(page, tool);
  const bar = page.getByRole("toolbar", { name: `${tool} options` });
  if (!(await bar.waitFor({ timeout: 2_000 }).then(() => true, () => false))) await pickTool(page, tool);
  let scope: Locator = bar.locator("[data-options-row]");
  const inRow = scope.getByRole("button", { name: pressName, exact: true });
  const more = bar.getByRole("button", { name: "More options" });
  // The strip draws its row once it has measured, so wait for the button or for ⋯.
  await inRow.or(more).first().waitFor();
  if ((await inRow.count()) === 0) {
    await more.click();
    scope = page.getByRole("dialog", { name: `More ${tool} options` });
  }
  await scope.getByRole("button", { name: pressName, exact: true }).click();
  const armed = scope.getByRole("button", { name: `${pressName}?`, exact: true });
  await armed.waitFor();
  const out: string[] = [];
  const cut = await armed.evaluate((el) => {
    type E = { getBoundingClientRect(): { right: number }; scrollWidth: number; clientWidth: number; lastElementChild: E | null; textContent: string | null };
    const button = el as unknown as E;
    const words = button.lastElementChild?.lastElementChild ?? button;
    return { over: button.scrollWidth - button.clientWidth, past: words.getBoundingClientRect().right - button.getBoundingClientRect().right, shown: (words.textContent ?? "").trim() };
  });
  if (cut.over > 1 || cut.past > 1) out.push(`${sweep.at} ${tool} ${label}: the armed "${cut.shown}" is cut off (scrolls ${cut.over} px, ends ${cut.past} px past the button)`);
  await sweep.measure(page, `fu11-armed-${tool.toLowerCase()}-${label.toLowerCase().replace(/ /g, "-")}`, scope);
  await shots.take(page, `alignment-fu11-armed-${tool.toLowerCase()}-${label.toLowerCase().replace(/ /g, "-")}-${sweep.at}`);
  await escapeAll(page);
  return out;
}

/** LP49-CONFIRM-1: Clear all, Fog all, Remove all fog, Clear build and a stamp's Delete armed, in the row or behind ⋯, whole on a phone, a mouse in a narrow window and a wide one. */
export function confirmMoreTests(): void {
  test(`fu11-a. an armed confirm in a tool's ⋯ pop-up reads whole on a phone, a mouse in a narrow window and a wide one, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    // Fog all and Remove all fog are offered only where the scene has fog.
    const fogged = uuidv7();
    let page: Page | null = null;
    try {
      await ops.send({ t: "scene.create", scene: { id: fogged, name: "Fogged yard", bounds: { w: 12, h: 8 }, fogEnabled: true } });
      // A narrow window with a mouse is where ⋯ holds a confirm with the longer "Click again" words, so it stands beside the phones' and the wide window's. Touch sizes come first, so the DM's touch context closes before the mouse one opens.
      const narrowMouse: Size = { name: "390x844-mouse", width: 390, height: 844, touch: false };
      const sizes = [...[390, 320].map((w) => SIZES.find((x) => x.width === w)!), narrowMouse, SIZES.find((x) => x.width === 1440)!];
      const at = sizes.flatMap((size) => SCALES.map((scale) => ({ size, scale })));
      await ops.send({ t: "build.stamps", sceneId: fogged, put: [{ id: uuidv7(), art: { key: "barrel" }, x: 2.5, y: 2.5, w: 1, h: 1, rotation: 0, z: 0, visibility: "all" }] });
      for (const one of at) {
        const sweep = new Sweep(`fu11-${atName(one)}`);
        page = await dmPageFor(one.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, one.size, one.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, fogged);
        lines.push(...(await armedConfirmLines(page, sweep, "Draw", "Clear all")));
        lines.push(...(await armedConfirmLines(page, sweep, "Fog", "Fog all")));
        lines.push(...(await armedConfirmLines(page, sweep, "Fog", "Remove all fog")));
        lines.push(...(await armedConfirmLines(page, sweep, "Map builder", "Clear build")));
        // A stamp's Delete stands in the row or behind ⋯ by the room it has, and asks the same way.
        await pickOption(page, "Map builder", "Builder mode", "Stamp");
        await tapCell(page, { w: 12, h: 8 }, { x: 2, y: 2 });
        lines.push(...(await armedConfirmLines(page, sweep, "Map builder", "Delete", "Delete this stamp")));
        await pickOption(page, "Map builder", "Builder mode", "Brush").catch(() => {});
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: fogged }).catch(() => {});
    }
    assert.deepEqual(lines, [], "an armed confirm cut off or out of line");
  });
}

/**
 * Placing on the map (client/features/placing/): Add token's options row
 * with a blank token and with three goblins waiting, each without the
 * placement marker and with it, what ⋯ holds of the row, and the marker's
 * ring, whose ghosts stand in its middle and which stays between the top
 * bar and the row.
 */
export function placingAlignmentTests(): void {
  test(`pk-align. Add token's row with and without the placement marker, and the marker's ring round its ghosts and clear of the bars, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`pk-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dismissToasts(page);
      const row = page.getByRole("toolbar", { name: "Add token options" });
      const marker = page.locator("[data-place-marker]");

      await pickTool(page, "Add token");
      await row.waitFor();
      await sweep.measure(page, "pk-row-blank", row);
      const more = row.getByRole("button", { name: "More options" });
      if (await visible(more)) {
        await more.click();
        const rest = page.getByRole("dialog", { name: "More Add token options" });
        await sweep.measure(page, "pk-row-blank-more", rest);
        await page.keyboard.press("Escape");
        await rest.waitFor({ state: "detached" });
      }
      // At 200% Add token was picked in the Setup tools menu, whose button has focus after it and opens the menu on an arrow.
      await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
      await page.keyboard.press("ArrowUp");
      if (await shows(marker)) {
        await sweep.measure(page, "pk-row-blank-marker", row);
        lines.push(...(await markerLines(page, row, `${sweep.at} blank`)));
      } else await sweep.missing(page, "pk-row-blank-marker", "the first arrow showed no marker");

      const monsters = await openDmPanel(page, "Monsters");
      const back = page.getByRole("button", { name: "Back to Monsters", exact: true });
      const search = monsters.getByRole("searchbox", { name: "Search monsters" });
      await search.or(back).first().waitFor();
      if (await visible(back)) await back.click();
      await search.fill("goblin warrior");
      await monsters.getByRole("button", { name: /^Goblin Warrior/ }).first().click();
      for (let i = 0; i < 2; i++) await monsters.getByRole("button", { name: "How many plus 1", exact: true }).click();
      await monsters.getByRole("button", { name: "Place 3 on the map", exact: true }).click();
      await row.getByText(await pointerText(page, "Tap the map to place 3 × Goblin Warrior.")).first().waitFor();
      await sweep.measure(page, "pk-row-waiting", row);
      await page.keyboard.press("ArrowUp");
      if (await shows(marker)) {
        await sweep.measure(page, "pk-row-waiting-marker", row);
        lines.push(...(await markerLines(page, row, `${sweep.at} goblins`)));
        await shots.take(page, `alignment-${sweep.at}-goblins`);
      } else await sweep.missing(page, "pk-row-waiting-marker", "the first arrow showed no marker");
      await pickTool(page, "Select");
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the placing row or its marker out of line");
  });
}

/**
 * A character in the party before a player plays it
 * (docs/design/design-v1-prepared-party.md 3 and 9): the Players group of a
 * character's page and New character's, the Sight sources list with a
 * character it offers to add, and Add token's row with its second line.
 * Odo stands on Attic, a floor players have not reached, so his switch and
 * his row warn of it. Mira is in the party with no token, so holding her
 * over Attic warns without opening it, and the next size finds it closed.
 */
export function partyAlignmentTests(): void {
  test(`pp-align. a character's Players group and New character's with In the party, Sight sources with Add to the party, and Add token's row with its warning, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const keep = uuidv7();
    const attic = uuidv7();
    const odo = uuidv7();
    const mira = uuidv7();
    const vision = { fogEnabled: true, vision: { on: true, light: "dark" } } as const;
    await ops.send({ t: "scene.create", scene: { id: keep, name: "Keep", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Keep", bounds: BOUNDS }, floor: { beside: keep, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    for (const sceneId of [keep, attic]) await ops.send({ t: "scene.update", sceneId, patch: vision });
    await ops.send({ t: "character.create", character: { id: odo, name: "Odo", size: "medium", ownerIds: [], actor: actor() } });
    await ops.send({ t: "character.create", character: { id: mira, name: "Mira", size: "medium", ownerIds: [], actor: actor(), party: true } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: attic, kind: "pc", name: "Odo", size: "medium", x: 5, y: 5, visibility: "all", actor: { ref: odo } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: keep });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pp-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const showFloor = async (name: string) => {
            const scenes = await openDmPanel(page, "Scenes");
            await openSceneGroup(scenes, "Floors");
            const back = scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" });
            if ((await back.count()) > 0) await back.click();
            await scenes.locator(floorRoot("group")).getByRole("button", { name: new RegExp(`^${name},`) }).click();
            await goToFloor(scenes.locator(floorRoot("page")));
            await scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" }).click();
          };
          await viewScene(await openDmPanel(page, "Scenes"), keep);
          await showFloor("Attic");
          const list = async () => {
            const panel = await openCharacters(page);
            const back = page.getByRole("button", { name: "Back to Characters", exact: true });
            const make = panel.getByRole("button", { name: "New character…", exact: true });
            await back.or(make).first().waitFor();
            if (await visible(back)) await back.click();
            await make.waitFor();
            return panel;
          };
          let panel = await list();
          await panel.locator(`[data-opener="character:${odo}"]`).click();
          await openGroup(panel, "Players");
          const control = panel.getByRole("switch", { name: /^In the party/ });
          await control.scrollIntoViewIfNeeded();
          await panel.getByText("Players haven't reached Attic. Odo stands there, so this opens it to them.").first().waitFor();
          await sweep.measure(page, "pp-page-players", control.locator("xpath=ancestor::*[@data-panel-group][1]"));

          panel = await list();
          await panel.getByRole("button", { name: "New character…", exact: true }).click();
          const box = panel.getByRole("checkbox", { name: /^In the party/ });
          await box.scrollIntoViewIfNeeded();
          await sweep.measure(page, "pp-new-players", box.locator("xpath=ancestor::section[1]"));

          const scenes = await openDmPanel(page, "Scenes");
          const sources = (await openSceneGroup(scenes, "Fog and vision")).locator("[data-sight-sources]");
          await sources.getByRole("button", { name: "Add to the party, Odo", exact: true }).scrollIntoViewIfNeeded();
          await sweep.measure(page, "pp-sight-sources", sources);
          await sweep.add(page, "pp-sight-sources-contained", await containmentLines(sources, `${sweep.at} pp-sight-sources`));

          panel = await list();
          await panel.locator(`[data-opener="character:${mira}"]`).click();
          await panel.getByRole("button", { name: "Place a token", exact: true }).click();
          const row = page.getByRole("toolbar", { name: "Add token options" });
          await row.getByText("Players haven't reached Attic. Placing Mira here opens it to them.").filter({ visible: true }).first().waitFor();
          await sweep.measure(page, "pp-add-token", row);
          await sweep.add(page, "pp-add-token-contained", [...(await containmentLines(row.locator("[data-options-row]"), `${sweep.at} pp-add-token`)), ...(await toolLineLines(page, row, `${sweep.at} pp-add-token`))]);
          await shots.take(page, `alignment-${sweep.at}-pp-add-token`);
          await pickTool(page, "Select");
          await showFloor("Ground floor");
          if (dmSocket.state?.openFloors?.[attic]) sweep.lines.push(`${sweep.at} pp-add-token: holding Mira over Attic opened it to players`);
        } finally {
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: keep }).catch(() => {});
      for (const characterId of [odo, mira]) await ops.send({ t: "character.delete", characterId }).catch(() => {});
      // Later steps start on the players' scene.
      const page = await dmPageFor(FU30_AT.at(-1)!.size);
      await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
      await escapeAll(page);
    }
    assert.deepEqual(lines, [], "a control that puts a character in the party, or Add token's warning, out of line");
    withinSnapshotBudget("pp-align");
  });
}

/**
 * A tool's line and its options on the map (docs/design/design-v1-tool-options.md 8). The line floats over the
 * options and is as wide as its words, so on a wide map it reaches past them: it is held to the map, and its words to it.
 */
async function toolLineLines(page: Page, options: Locator, where: string): Promise<string[]> {
  const map = await page.getByRole("navigation", { name: "Tools" }).boundingBox();
  const line = options.locator('[data-options-line="shown"]');
  const out: string[] = [];
  if (!map || (await line.count()) !== 1) return [`${where}: no map or no line to measure`];
  for (const [name, part] of [["options", options], ["line", line]] as const) {
    const box = (await part.boundingBox())!;
    if (box.x < map.x - LIMIT_PX || box.x + box.width > map.x + map.width + LIMIT_PX) out.push(`${where}: its ${name} spans ${box.x.toFixed(1)} to ${(box.x + box.width).toFixed(1)}, past the map's ${map.x.toFixed(1)} to ${(map.x + map.width).toFixed(1)}`);
  }
  const past = await line.evaluate((el) => {
    const { scrollWidth, clientWidth } = el as unknown as { scrollWidth: number; clientWidth: number };
    return scrollWidth - clientWidth;
  });
  if (past > LIMIT_PX) out.push(`${where}: the line's words run ${past} px past its right side`);
  return out;
}

/** The marker's ring: its ghosts in its middle, and all of it on the map between the top bar and the options row. */
async function markerLines(page: Page, row: Locator, where: string): Promise<string[]> {
  // The map pans to the marker on the frame after it shows.
  await page.waitForTimeout(300);
  type Box = { left: number; top: number; right: number; bottom: number };
  type El = { getBoundingClientRect(): Box; querySelectorAll(s: string): Iterable<El> };
  const found = await page.locator("[data-place-marker]").evaluate((node) => {
    const el = node as unknown as El;
    const flat = (b: Box): Box => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom });
    return { ring: flat(el.getBoundingClientRect()), ghosts: [...el.querySelectorAll("[data-place-ghost]")].map((g) => flat(g.getBoundingClientRect())) };
  });
  const { ring, ghosts } = found;
  const out: string[] = [];
  if (ghosts.length === 0) out.push(`${where}: the marker draws no ghost`);
  const all = { left: Math.min(...ghosts.map((g) => g.left)), top: Math.min(...ghosts.map((g) => g.top)), right: Math.max(...ghosts.map((g) => g.right)), bottom: Math.max(...ghosts.map((g) => g.bottom)) };
  const off = { x: (all.left + all.right - ring.left - ring.right) / 2, y: (all.top + all.bottom - ring.top - ring.bottom) / 2 };
  if (Math.abs(off.x) > LIMIT_PX || Math.abs(off.y) > LIMIT_PX) out.push(`${where}: the ghosts stand ${off.x.toFixed(1)}, ${off.y.toFixed(1)} px off the ring's middle`);
  const bar = await page.locator("header").first().boundingBox();
  const options = await row.boundingBox();
  if (!bar || !options) return [...out, `${where}: no top bar or no options row`];
  const wide = page.viewportSize()!.width;
  if (ring.left < 0 || ring.right > wide || ring.top < bar.y + bar.height || ring.bottom > options.y) out.push(`${where}: the ring ${JSON.stringify(ring)} runs under a bar or off the screen (top bar to ${bar.y + bar.height}, options from ${options.y})`);
  return out;
}

// Undo batch A roots. Keep this block independent of the parallel alignment additions.
/**
 * Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md 3
 * and 9): Pat's turn card after Thorn walks out of a goblin's reach, its row
 * with no Reaction used, the DM's after the goblin walks out of Thorn's, its
 * row with one, and Room settings' Combat group with the room's switch. Snag
 * and Thorn stand in the scene's empty top right corner, so no other
 * creature's reach meets either walk. Each size builds the fight again, since
 * each card shows on its own creature's turn.
 */
export function opportunityAlignmentTests(names: readonly string[]): void {
  const snag = uuidv7();
  let placed = false;
  for (const [size, scales] of sizesNamed(names, () => SCALES)) {
    for (const scale of scales) {
      const at = atName({ size, scale });
      test(`oa-align-${at}. the turn card's Opportunity Attacks, Pat's without Reaction used and the DM's with it, and Room settings' Combat group with the room's switch, within ${LIMIT_PX} px`, async () => {
        const sweep = new Sweep(`oa-${at}`);
        try {
          // The step before ended its fight, which the DM's copy may not show yet.
          await ops.send({ t: "encounter.end" }).catch(() => {});
          await resetThorn();
          await ops.send({ t: "token.update", tokenId: run.ids.thorn, patch: { x: 17, y: 1, elevation: 0 } });
          if (placed) await ops.send({ t: "token.update", tokenId: snag, patch: { x: 18, y: 1, elevation: 0 } });
          else await ops.send({ t: "token.create", token: { id: snag, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Snag", x: 18, y: 1, disposition: "hostile", actor: { inline: actor() } } });
          placed = true;
          await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.ids.thorn, value: 18 }, { id: uuidv7(), tokenId: snag, value: 14 }] });
          await ops.send({ t: "encounter.next" });
          // Down three squares: two from Snag's, past its reach, at the second.
          await patOps.send({ t: "token.move", tokenId: run.ids.thorn, x: 17, y: 4 });
          pat.setDefaultTimeout(10_000);
          await openAt(pat, size, scale);
          await dismissToasts(pat);
          let card = await alertCard(pat, "Thorn's turn");
          if (card && (await card.getAttribute("data-turn-folded")) !== null) {
            await card.getByRole("button", { name: "Show Thorn's turn" }).click();
            card = await alertCard(pat, "Thorn's turn");
          }
          if (card) {
            await card.getByRole("group", { name: "Opportunity Attacks" }).getByText("Snag (5 ft counted)").waitFor();
            await sweep.measure(pat, "oa-pat-card", card);
            await shots.take(pat, `alignment-${at}-oa-pat-card`);
          } else await sweep.missing(pat, "oa-pat-card", "Thorn's walk showed Pat no turn card");
          await pat.goto("about:blank");

          // Snag's turn: beside Thorn, then three squares up, out of his reach at the first past it.
          await ops.send({ t: "encounter.next" });
          await ops.send({ t: "token.move", tokenId: snag, x: 18, y: 3 });
          await ops.send({ t: "token.move", tokenId: snag, x: 18, y: 0 });
          const page = await dmPageFor(size);
          page.setDefaultTimeout(10_000);
          await openAt(page, size, scale);
          // The Undo steps before leave a refusal the DM's page toasts on each load, which can lie over the folded card.
          await dismissToasts(page);
          let dmCard = await alertCard(page, "Snag's turn");
          if (dmCard && (await dmCard.getAttribute("data-turn-folded")) !== null) {
            await dmCard.getByRole("button", { name: "Show Snag's turn" }).click();
            dmCard = await alertCard(page, "Snag's turn");
          }
          if (dmCard) {
            await dmCard.getByRole("button", { name: "Reaction used: Thorn", exact: true }).waitFor();
            await sweep.measure(page, "oa-dm-card", dmCard);
            await shots.take(page, `alignment-${at}-oa-dm-card`);
          } else await sweep.missing(page, "oa-dm-card", "Snag's walk showed the DM no turn card");
          await closeSheets(page);

          const menu = await openMenu(page);
          const back = page.getByRole("button", { name: /^Back to Menu/ });
          if (await visible(back)) await back.click();
          await menu.getByRole("button", { name: /^Room settings/ }).click();
          const notices = menu.getByRole("switch", { name: "Opportunity Attack notices" });
          await notices.scrollIntoViewIfNeeded();
          const combat = menu.locator("[data-panel-group]").filter({ has: page.getByRole("heading", { name: "Combat", exact: true }) }).last();
          await sweep.measure(page, "oa-room-settings-combat", (await combat.count()) > 0 ? combat : menu);
          await shots.take(page, `alignment-${at}-oa-room-settings-combat`);
          await closeSheets(page);
        } finally {
          sweep.tally();
          await ops.endFight().catch(() => {});
        }
        assert.deepEqual(sweep.lines, [], `Opportunity Attacks out of line at ${sweep.at}`);
      });
    }
  }
}

export function undoScopeAlignmentTests(names: readonly string[]): void {
  for (const [size, scales] of sizesNamed(names, (name) => (name === "480x320" ? [1.3] : SCALES))) {
    const name = size.name;
    for (const scale of scales) {
      test(`undo-scope-alignment-${name}-${scale}: history, retained refusal, confirmation and loading within ${LIMIT_PX} px`, async () => {
        const sweep = new Sweep(`undo-scope-${name}-${scale}`);
        await newDmSession();
        const page = await dmPageFor(size);
        let hold = false;
        const held: (() => void)[] = [];
        // The newest batch's number the page was sent, for the wait on the op socket's batches below.
        let pageSeq = 0;
        await page.routeWebSocket(/\/ws\?room=/, (socket) => {
          const upstream = socket.connectToServer();
          upstream.onMessage((message) => {
            const parsed = JSON.parse(String(message)) as { t?: string; seq?: number };
            if (parsed.t === "ev" && typeof parsed.seq === "number") pageSeq = Math.max(pageSeq, parsed.seq);
            if (hold && parsed.t === "history") held.push(() => socket.send(message));
            else socket.send(message);
          });
        });
        await openAt(page, size, scale);
        const wire = await UndoWire.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dmContext) });
        const characterId = uuidv7();
        try {
          await wire.apply({ t: "character.create", character: { id: characterId, name: "Bree, keeper of the western beacon and the lanterns along the harbor", size: "medium", ownerIds: [], actor: actor() } });
          await wire.apply({ t: "character.update", characterId, patch: { actor: { ac: 19 } } });
          await wire.apply({ t: "actor.hp", target: { characterId }, change: { kind: "damage", amount: 4 } });
          // The op socket's batches reach the page after their answers, and their badges fit the tab row again, so the wait is for the row to settle before the history sheet opens.
          const wireSeq = ([...wire.received].reverse().find((m) => m.t === "ev") as { seq?: number } | undefined)?.seq ?? 0;
          await waitFor("the page sent the op socket's batches", () => (pageSeq >= wireSeq ? true : null), SHOWS_MS);
          await tabRowSettled(page);
          const { sheet, opener } = await setupHistory(page);
          await sweep.measure(page, "undo-scope-sheet", sheet);
          await shots.take(page, `undo-scope-${name}-${scale}-setup`);
          const undo = sheet.getByRole("button", { name: "Undo setup", exact: true });
          await untilReady(undo, "Setup Undo");
          await undo.click();
          const retained = sheet.locator("[data-history-review]");
          await retained.waitFor();
          await retained.getByRole("button", { name: "Review step", exact: true }).click();
          await sweep.measure(page, "undo-scope-retained", retained);
          for (const name of ["Retry", "Discard this step…"]) {
            const control = retained.getByRole("button", { name, exact: true });
            await control.scrollIntoViewIfNeeded();
            assert.ok(await wholeInReach(control), `${name} is not obscured at ${sweep.at}`);
            assert.ok((await control.boundingBox())!.height >= 44, `${name} has a touch target`);
          }
          await retained.getByRole("button", { name: "Discard this step…", exact: true }).click();
          const confirmation = page.getByRole("dialog", { name: "Discard this step?", exact: true });
          await confirmation.getByText("The game stays as it is.", { exact: true }).waitFor();
          await sweep.measure(page, "undo-scope-discard", confirmation);
          await shots.take(page, `undo-scope-${name}-${scale}-discard`);
          const confirm = confirmation.getByRole("button", { name: "Discard step", exact: true });
          await confirm.scrollIntoViewIfNeeded();
          assert.ok(await wholeInReach(confirm), "confirmation stays reachable on short screens");
          await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
          await page.keyboard.press("Escape");
          assert.ok(await opener.evaluate((button) => button === button.ownerDocument.activeElement));
          hold = true;
          await reopenRoom(page);
          await tabRowSettled(page);
          const loading = (await setupHistory(page)).sheet;
          await loading.getByText("Loading undo history…", { exact: true }).waitFor();
          // A turning spinner's box grows by up to 3.7 px each side at 45 degrees, though its ring stays in place. Measure it still, as reduced motion draws it.
          await page.emulateMedia({ reducedMotion: "reduce" });
          await sweep.measure(page, "undo-scope-loading", loading);
          await page.emulateMedia({ reducedMotion: null });
          await shots.take(page, `undo-scope-${name}-${scale}-loading`);
          hold = false;
          for (const deliver of held.splice(0)) deliver();
          await loading.getByText("Loading undo history…", { exact: true }).waitFor({ state: "hidden" });
          await page.keyboard.press("Escape");
          assert.deepEqual(sweep.lines, [], `Undo history alignment at ${sweep.at}`);
        } finally {
          hold = false;
          for (const deliver of held.splice(0)) deliver();
          wire.close();
          sweep.tally();
        }
      });
    }
  }
}

/**
 * Join requests (docs/design/design-v1-join-requests.md 10, Alignment): the
 * DM panel's Join requests section with one row, with three rows and the
 * carry-on note, with a row still being let in, and with that row once its
 * request is over, the Members page's Joining section, and on a newcomer's
 * page the No password? card, the ask card, the waiting card and each
 * outcome card. Every root is a card or a
 * section, never the page's `main`, whose header stands apart from the
 * cards on purpose.
 *
 * Three asks a size come from API contexts for the DM's rows, then cancel,
 * so a file's sizes stay under one address's 30 asks an hour in its room
 * and the room's 20 before toasts quiet (design 4.3). The newcomer's page is
 * Pat's, its cookies set aside, and its ask and waits are answered by the
 * test, so each outcome shows on demand without asking the server again.
 */
const JOIN_SCREENS = ["jr-section-one", "jr-section-three", "jr-section-pending", "jr-section-answered", "jr-joining", "jr-no-password", "jr-ask-card", "jr-waiting", "jr-other-tab", "jr-turned-away", "jr-expired", "jr-ended", "jr-closed"];
/** A request id of the server's shape, for the newcomer's answered ask. */
const ANSWERED_REQUEST = "jdAlignmentRequestjdAlignmentRequestjdAlign";

/** A Card or a Section by its heading's words, never an outer section holding it. */
function sectionOf(scope: Page | Locator, heading: string): Locator {
  return scope.getByRole("heading", { name: heading, exact: true }).locator("xpath=ancestor::*[self::section or @data-panel-group][1]");
}

export function joinRequestAlignmentTests(names: readonly string[]): void {
  for (const [size, scales] of sizesNamed(names, () => SCALES)) {
    const name = size.name;
    for (const scale of scales) {
      test(`jd-align-${name}-${scale}: the join request section, Joining, and the newcomer's cards within ${LIMIT_PX} px`, async () => {
        const sweep = new Sweep(`jd-${name}-${scale}`);
        const askers: APIRequestContext[] = [];
        const patCookies = await patContext.cookies();
        try {
          await newDmSession();
          const headers = { Origin: server.origin };
          const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "ask" } });
          assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
          const page = await dmPageFor(size);
          page.setDefaultTimeout(10_000);
          await openAt(page, size, scale);
          await waitFor("the DM's snapshot", () => dmSocket.state);
          const panel = await openPanelOf(page, "DM");

          const asks: { context: APIRequestContext; requestId: string }[] = [];
          const askAs = async (who: string, color: string) => {
            const context = await playwrightRequest.newContext({ extraHTTPHeaders: headers });
            askers.push(context);
            const res = await context.post(`${server.origin}/api/rooms/${run.roomId}/join-requests`, { data: { name: who, color } });
            assert.equal(res.status(), 201, `${who}'s ask answered ${res.status()}`);
            asks.push({ context, requestId: ((await res.json()) as { requestId: string }).requestId });
            await panel.getByRole("group", { name: `Join request from ${who}` }).waitFor();
          };
          await askAs("Quinn", "#8e4ec6");
          await dismissToasts(page);
          await sweep.measure(page, "jr-section-one", sectionOf(panel, "Join requests"));
          // Join requests never folds, so its name keeps the chevron's space and lines up with the folding groups under it (docs/design/design-v1-panel-groups.md 6.1).
          await sweep.add(page, "jr-group-names", await groupNameEdges(panel, sweep.at, "jr-group-names"));
          await askAs("Rowan Ashdown of the Western Marches", "#e5484d");
          await askAs("Pat", "#3e8ef7");
          await dismissToasts(page);
          const patRow = panel.getByRole("group", { name: "Join request from Pat" });
          await patRow.getByRole("combobox", { name: "Let Pat in as" }).selectOption({ label: "Pat" });
          await patRow.getByText(/^Their device becomes Pat,/).waitFor();
          await sweep.measure(page, "jr-section-three", sectionOf(panel, "Join requests"));
          // The server's 202 for a let-in still settling, without letting anyone in.
          await page.route(/\/join-requests\/[A-Za-z0-9_-]+\/let-in$/, (route) => route.fulfill({ status: 202, json: { memberId: "pending", pending: true } }));
          try {
            await panel.getByRole("button", { name: "Let Quinn in" }).click();
            await panel.getByText("Still letting Quinn in…", { exact: true }).waitFor();
            // Its button's turning spinner is measured still, as reduced motion draws it.
            await page.emulateMedia({ reducedMotion: "reduce" });
            await sweep.measure(page, "jr-section-pending", sectionOf(panel, "Join requests"));
          } finally {
            await page.emulateMedia({ reducedMotion: null });
            await page.unroute(/\/join-requests\/[A-Za-z0-9_-]+\/let-in$/);
          }
          for (const a of asks) await a.context.delete(`${server.origin}/api/rooms/${run.roomId}/join-requests/${a.requestId}`);
          // Quinn's row, answered here, keeps its place with words where its buttons stood until the panel is left, and the others go.
          await panel.getByRole("group", { name: "Join request from Pat" }).waitFor({ state: "detached" });
          await panel.getByText("No longer waiting.", { exact: true }).waitFor();
          await sweep.measure(page, "jr-section-answered", sectionOf(panel, "Join requests"));

          const menu = await openMenu(page);
          await menu.getByRole("button", { name: "Members" }).click();
          await sectionOf(menu, "Joining").getByRole("group", { name: "How new players join" }).waitFor();
          await sweep.measure(page, "jr-joining", sectionOf(menu, "Joining"));
          await escapeAll(page);
          await closeSheets(page);

          // The newcomer, on Pat's page with its cookies set aside. A newcomer's GET /me is 403, and the ended card's wait is 404 request_gone. Chrome logs both, and so it does Home's check of the rooms it knows, which may still be out as the cookies go.
          consoles.pat.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 404 .*\/join-requests\/[A-Za-z0-9_-]+\/wait\)$/];
          await pat.goto(`${server.origin}/`);
          await patContext.clearCookies();
          await pat.setViewportSize({ width: size.width, height: size.height });
          await pat.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(scale));
          const held: Route[] = [];
          await pat.route(/\/join-requests$/, (route) =>
            route.request().method() === "POST" ? route.fulfill({ status: 201, json: { requestId: ANSWERED_REQUEST, expiresAt: new Date(Date.now() + 600_000).toISOString() } }) : route.continue(),
          );
          await pat.route(/\/join-requests\/[A-Za-z0-9_-]+\/wait$/, (route) => void held.push(route));
          const answerWait = async (status: number, json: unknown) => (await waitFor("a held wait", () => held.shift() ?? null)).fulfill({ status, json });
          const measureCard = async (screen: string, heading: string) => {
            await sectionOf(pat, heading).waitFor();
            await sweep.measure(pat, screen, sectionOf(pat, heading));
          };
          const askOnCard = async () => {
            await pat.getByLabel("Your name").fill("Quinn");
            await pat.getByRole("button", { name: "Ask to join" }).click();
            await pat.getByRole("heading", { name: "Waiting for the DM" }).waitFor();
          };
          try {
            await pat.goto(`${server.origin}/r/${run.roomId}`);
            await measureCard("jr-no-password", "No password?");
            await pat.getByRole("button", { name: "Ask to join" }).click();
            await measureCard("jr-ask-card", "Ask to join");
            // The waiting line's turning spinner moves its box by up to a pixel, so it is measured still, as reduced motion draws it.
            await pat.emulateMedia({ reducedMotion: "reduce" });
            await askOnCard();
            await measureCard("jr-waiting", "Waiting for the DM");
            await answerWait(200, { state: "superseded" });
            await measureCard("jr-other-tab", "Waiting in another tab");
            await pat.getByRole("button", { name: "Wait here" }).click();
            await answerWait(200, { state: "turned_away" });
            await measureCard("jr-turned-away", "The DM said no");
            await pat.getByRole("button", { name: "Back" }).click();
            await pat.getByRole("button", { name: "Ask to join" }).click();
            await askOnCard();
            await answerWait(200, { state: "expired" });
            await measureCard("jr-expired", "No answer yet");
            await pat.getByRole("button", { name: "Ask again" }).click();
            await askOnCard();
            await answerWait(404, { error: "request_gone" });
            await measureCard("jr-ended", "Request ended");
            await pat.getByRole("button", { name: "Ask again" }).click();
            await askOnCard();
            await answerWait(200, { state: "closed" });
            await measureCard("jr-closed", "Requests are off");
          } finally {
            await pat.emulateMedia({ reducedMotion: null });
            await pat.unrouteAll({ behavior: "ignoreErrors" });
          }
          const missing = JOIN_SCREENS.filter((s) => !sweep.seen.has(s));
          assert.deepEqual(missing, [], `join request screens never measured at ${sweep.at}`);
          assert.deepEqual(sweep.lines, [], `join request alignment at ${sweep.at}`);
        } finally {
          for (const c of askers) await c.dispose();
          await pat.goto("about:blank").catch(() => {});
          consoles.pat.allow = [];
          await patContext.clearCookies();
          await patContext.addCookies(patCookies);
          await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers: { Origin: server.origin }, data: { mode: "password" } }).catch(() => {});
          sweep.tally();
        }
      });
    }
  }
}

/** The short landscape screens the design checks at 130% alone, for controls behind alerts or toasts (docs/design/design-v1-undo-scope.md 8). */
const SAVE_LANDSCAPE = new Set(["844x390", "480x320"]);

/**
 * A group save root's hold on its page's room socket: the frames the page
 * sends that match `hold` wait in `held`, and while `offline` the socket
 * is closed and every new one is refused, as a dropped connection is. A
 * routed socket never drops by setOffline, so the root drops it here.
 */
type SocketHold = {
  hold: RegExp | null;
  held: (() => void)[];
  offline: boolean;
  open: { page: WebSocketRoute; server: WebSocketRoute } | null;
  /** Rewrites a frame the page sends before it is held or sent, so a root can make the server refuse an op it would take. */
  spoil?: ((frame: string) => string) | null;
};

/** By page: one route each, set before the page opens its socket. */
const pageHolds = new WeakMap<Page, SocketHold>();

async function heldFrames(page: Page): Promise<SocketHold> {
  const frames = pageHolds.get(page);
  if (frames) return frames;
  const made: SocketHold = { hold: null, held: [], offline: false, open: null };
  pageHolds.set(page, made);
  await page.routeWebSocket(/\/ws\?room=/, (socket) => {
    if (made.offline) {
      void socket.close();
      return;
    }
    const upstream = socket.connectToServer();
    made.open = { page: socket, server: upstream };
    socket.onMessage((message) => {
      const frame = made.spoil ? made.spoil(String(message)) : message;
      if (made.hold?.test(String(frame))) made.held.push(() => upstream.send(frame));
      else upstream.send(frame);
    });
  });
  return made;
}

/** Saves sweeps run back to back on one DM session: the first of them starts a fresh one, so the reconnect and reload each size spends fit its budget. */
let saveSweepSession = false;

/**
 * The group save page's lifecycle states (docs/design/design-v1-undo-scope.md 5
 * and 8), on a Scything Door springing whose save Pat answers for Thorn:
 * Apply waiting for its confirmed status, reopened by Undo from another of
 * the DM's devices, relocked by Redo, Ask again waiting for the server,
 * that replacement refused once Pat answered the request it replaces, and
 * unavailable once another copy of the page applied in its place. The page
 * holds back its own frames where a state would otherwise pass before it is
 * measured. Each state's controls must be whole in reach, toasts and alerts
 * included, and each state is shot.
 */
export function undoSaveAlignmentTests(names: readonly string[]): void {
  for (const [size, scales] of sizesNamed(names, (name) => (SAVE_LANDSCAPE.has(name) ? [1.3] : SCALES))) {
    const name = size.name;
    for (const scale of scales) {
      test(`undo-b-alignment-${name}-${scale}: the group save page offline, checking, reopened, relocked, asking again, refused, stranded and unavailable within ${LIMIT_PX} px, with its controls in reach`, async () => {
        const at = `${name}-${Math.round(scale * 100)}`;
        const sweep = new Sweep(`undo-b-${at}`);
        // One DM session for every size, unlike the Undo history sweep's: a new session per size spent the address's 40 snapshots
        // a minute across the two sweeps run back to back. Undo and Redo come from the op socket, another of the DM's devices.
        if (!saveSweepSession) {
          saveSweepSession = true;
          await newDmSession();
        }
        const page = await dmPageFor(size);
        const frames = await heldFrames(page);
        const release = () => {
          frames.hold = null;
          for (const deliver of frames.held.splice(0)) deliver();
        };
        const goOffline = async () => {
          consoles.dm.expectSocketFailures = true;
          frames.offline = true;
          const open = frames.open;
          frames.open = null;
          await open?.page.close();
          await open?.server.close();
        };
        const goOnline = async () => {
          frames.offline = false;
          await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
          consoles.dm.expectSocketFailures = false;
        };
        await openAt(page, size, scale);
        await settleTraps();
        const isThorn = (target: { characterId?: string; tokenId?: string }) => target.characterId === run.ids.thornChar || target.tokenId === run.ids.thorn;
        const thornAsk = (but: readonly string[]) => Object.values(dmSocket.state?.rolls ?? {}).find((ask) => !but.includes(ask.id) && ask.targets.some(isThorn)) ?? null;
        const answer = async (rollId: string, total: number) => {
          const target = dmSocket.state!.rolls[rollId]!.targets.find(isThorn)!;
          await patOps.send({ t: "roll.answer", rollId, target: target.characterId ? { characterId: target.characterId } : { tokenId: target.tokenId! }, total, tag: uuidv7() });
          await waitFor(`Pat's ${total} on the DM's copy`, () => dmSocket.state?.rolls[rollId]?.targets.some((t) => t.total === total) || null);
        };
        /**
         * Measures the page as `screen` with its spinner still, as reduced motion draws it, then checks `controls` are whole in reach
         * and shoots it once the state's passing toasts are tapped away, as a person does or as their 5 s run out.
         */
        const state = async (host: Locator, screen: string, controls: readonly (string | RegExp)[]) => {
          await page.emulateMedia({ reducedMotion: "reduce" });
          await sweep.measure(page, screen, host);
          await page.emulateMedia({ reducedMotion: null });
          await dismissToasts(page);
          for (const control of controls) {
            const button = host.getByRole("button", { name: control, exact: typeof control === "string" }).last();
            // In reach where some scroll of the page shows it whole: the sticky foot under Apply covers the scroller's last band, and on a short screen that band is most of it.
            let reached = false;
            for (const block of ["nearest", "center", "start"] as const) {
              await button.evaluate((el, at) => el.scrollIntoView({ block: at }), block);
              if ((reached = await wholeInReach(button))) break;
            }
            if (!reached) sweep.lines.push(`${sweep.at} ${screen}: ${control} is not whole in reach`);
          }
          // Shot from the page's top, where its state's line stands.
          await host.locator("[data-save-lifecycle]").evaluate((el) => el.scrollIntoView({ block: "start" }));
          await shots.take(page, `${screen}-${at}`);
        };
        try {
          await spring(run.traps.door);
          const host = await openTrapSave(page, "Scything Door");
          if (typeof host === "string") {
            await sweep.missing(page, "undo-b-checking", host);
            assert.fail(sweep.lines.join("\n"));
          }
          const lifecycle = (check: string) => host.locator(`[data-save-lifecycle="${check}"]`);
          // Thorn has no stat block, so his save is asked of Pat, who answers by his op socket.
          // The door's dice in Damage make one press of it ask and roll the damage too (docs/design/design-v1-qol.md 3, Q8).
          await host.getByRole("button", { name: "Ask 1 player and roll damage", exact: true }).click();
          const first = await waitFor("the save asked of Pat", () => thornAsk([]));

          // The connection drops while Pat's answer is awaited: Thorn's row keeps its bonus field and roll, which wait with their reason.
          await goOffline();
          await host.locator('button[title="Rolling needs a connection."]').first().waitFor();
          await state(host, "undo-b-offline", [/^Roll d20$/]);
          await goOnline();
          await answer(first.id, 5);
          await host.getByText("Asked: typed 5", { exact: true }).waitFor();
          if ((await host.getByRole("group", { name: "Outcome" }).count()) === 0) await host.getByRole("button", { name: "Edit", exact: true }).click();
          await host.getByLabel("Damage", { exact: true }).press("Enter");
          const apply = host.getByRole("button", { name: /^Apply: / });
          await apply.waitFor();

          // Apply's outcome held back: the page waits for its confirmed status.
          frames.hold = /"t":"actor\.outcome"/;
          await apply.click();
          await lifecycle("checking").getByText("Checking this save's outcome…", { exact: true }).waitFor();
          await state(host, "undo-b-checking", []);
          release();
          await lifecycle("applied").waitFor();

          // Undo from another of the DM's devices reopens the page.
          await ops.step("undo");
          await lifecycle("undone").getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
          await state(host, "undo-b-reopened", ["Roll saves again", "Start over…", /^Apply: /]);

          // Redo relocks it.
          await ops.step("redo");
          await lifecycle("applied").getByText(OUTCOME_RESTORED, { exact: true }).waitFor();
          await state(host, "undo-b-relocked", ["Done"]);

          // Undo again, then Ask again twice: the second replaces the first's request, held back while Pat answers that request.
          await ops.step("undo");
          await lifecycle("undone").getByText(OUTCOME_UNDONE, { exact: true }).waitFor();
          const askAgain = host.getByRole("button", { name: "Ask again", exact: true });
          await askAgain.click();
          const again = await waitFor("Pat asked again", () => thornAsk([first.id]));
          await host.getByText("Asking again…", { exact: true }).waitFor({ state: "hidden" });
          frames.hold = /"replaces":\[/;
          await askAgain.click();
          await host.getByText("Asking again…", { exact: true }).waitFor();
          await state(host, "undo-b-pending", ["Roll saves again"]);
          // A passing answer against the door's DC 13, so the row shows its Saved line under the damage, which the centering check reads through its display: contents box (UNDOB-FIN-1).
          await answer(again.id, 20);
          release();
          await host.getByText(/The roll request changed\. Check its answers and ask again\.$/).waitFor();
          await state(host, "undo-b-refusal", ["Ask again", "Roll saves again"]);

          // Apply again, held back, then a reload before the server hears of it: the queue lets go of it with no receipt, so the
          // page offers Start over and Discard rather than checking for good (D-261031-141).
          frames.hold = /"t":"actor\.outcome"/;
          await host.getByRole("button", { name: /^Apply: / }).click();
          await lifecycle("checking").waitFor();
          frames.hold = null;
          frames.held.splice(0);
          await openAt(page, size, scale);
          const dice = await openDice(page);
          await dice.locator("[data-open-group-save]").getByRole("button", { name: "Open", exact: true }).click();
          await lifecycle("unavailable").getByText(OUTCOME_UNAVAILABLE, { exact: true }).waitFor();
          await state(host, "undo-b-stranded", ["Start over…", "Discard…"]);
          // Its way out, which the shot from the page's top leaves below the fold on a phone. Centered, as the scroller's foot is under Apply.
          await host.getByRole("button", { name: "Discard…", exact: true }).last().evaluate((el) => el.scrollIntoView({ block: "center" }));
          await shots.take(page, `undo-b-stranded-actions-${at}`);

          // Another copy of the page applies in its place, so this one cannot be checked.
          const ledger = (dmSocket.state as { saveOutcomes?: Record<string, { state: string; revision: number; seq: number }> } | null)?.saveOutcomes ?? {};
          const [id, record] = Object.entries(ledger).filter(([, r]) => r.state === "undone").sort((a, b) => b[1].seq - a[1].seq)[0]!;
          await ops.send({ t: "actor.outcome", label: "Scything Door", plan: uuidv7(), page: { id, expectRevision: record.revision }, targets: [{ target: { tokenId: run.ids.thorn } }] });
          await lifecycle("unavailable").getByText(OUTCOME_UNAVAILABLE, { exact: true }).waitFor();
          await state(host, "undo-b-unavailable", ["Start over…"]);
          // A size at 130% meets the page's Recent DCs with the DC this file's first size sent, and their known finding (QOL_KNOWN).
          leaveKnown(sweep, 0);
          assert.deepEqual(sweep.lines, [], `group save page alignment at ${sweep.at}`);
        } finally {
          release();
          if (frames.offline) await goOnline();
          // The page goes, then its requests and the springing, so the next size starts from the same room.
          const host = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').or(page.getByRole("tabpanel", { name: /Dice/ }));
          await discardSave(host);
          const open = Object.keys(dmSocket.state?.rolls ?? {});
          if (open.length > 0) await ops.send({ t: "roll.close", rollIds: open });
          await settleTraps();
          sweep.tally();
        }
      });
    }
  }
}

/** The sizes where toasts meet a phone's open Dice sheet, each at 130% (UNDOB-FIN-2). */
const SHEET_TOAST_AT: Size[] = [...["320x568", "390x844", "844x390"].map((name) => SIZES.find((s) => s.name === name)!), COMBAT_SMALL];

type PlainBox = { x: number; y: number; width: number; height: number };

/** Whether two boxes share area, past half a px of rounding. */
function boxesMeet(a: PlainBox, b: PlainBox): boolean {
  return a.x + 0.5 < b.x + b.width && b.x + 0.5 < a.x + a.width && a.y + 0.5 < b.y + b.height && b.y + 0.5 < a.y + a.height;
}

/** Every box of what `locator` matches and shows, in order. */
async function boxesOfAll(locator: Locator): Promise<PlainBox[]> {
  const shown = locator.filter({ visible: true });
  const boxes: PlainBox[] = [];
  for (let i = 0, n = await shown.count(); i < n; i++) {
    const box = await shown.nth(i).boundingBox();
    if (box) boxes.push(box);
  }
  return boxes;
}

/**
 * lk1-toasts: three toasts arrive while the Dice sheet is open, at the
 * phone sizes at 130%. None meets the sheet, and the newest shows as one
 * row over the top bar where the sheet leaves under 44 px. Beside a
 * sideways sheet, with a token selected, the token bar and the alerts keep
 * their boxes as the toasts come. In the very short sheet the slot holds
 * one row, a tap shows it whole, it outlasts its 5 s, and Close and Escape
 * each shrink it with the sheet left open.
 */
export function toastsOverSheetTests(): void {
  test("lk1-toasts. three toasts with the Dice sheet open stay clear of the sheet as one row, the token bar and alerts keep their boxes, and the very short sheet's row shows whole until Close or Escape, at 320 x 568, 390 x 844, 844 x 390 and 480 x 320 at 130%", async () => {
    const dmId = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
    const lines: string[] = [];
    for (const size of SHEET_TOAST_AT) {
      const sweep = new Sweep(atName({ size, scale: 1.3 }));
      const page = await dmPageFor(size);
      page.setDefaultTimeout(10_000);
      await openAt(page, size, 1.3);
      await settleTraps();
      await closeSheets(page);
      await dismissToasts(page);
      const beside = size.name === "844x390";
      const veryShort = size.name === "480x320";
      // A toast drawn below an alert card when the sheet opens takes its place again above the sheet (LOOK1-SOL-002).
      if (!beside && !veryShort) {
        await settleTraps();
        await resetThorn();
        await waitFor("the settled trap cards to leave", async () => ((await page.getByRole("group", { name: /went off$/ }).count()) === 0 ? true : null));
        // Four cards in the column, so the toast stands low, where the sheet's top will be.
        await spring(run.traps.door);
        await spring(run.traps.pit);
        await spring(run.traps.pit);
        await spring(run.traps.needle);
        await patCrosses();
        const underCard = toasts(page, /went off/);
        if (!(await shows(underCard.first()))) lines.push(`${sweep.at}: no toast for the trip wire`);
        else if ((await toastsUnderCards(page)) === 0) lines.push(`${sweep.at}: the toast stood under no alert card, so it does not test the sheet opening over it`);
        else {
          const over = await openDice(page);
          await page.waitForTimeout(400);
          const overBox = await over.boundingBox();
          for (const box of await boxesOfAll(page.locator("[data-toast]"))) if (overBox && boxesMeet(box, overBox)) lines.push(`${sweep.at}: a toast drawn under an alert card meets the sheet it opened under: ${JSON.stringify(box)} against ${JSON.stringify(overBox)}`);
          await shots.take(page, `lk1-toasts-${sweep.at}-under-card`);
        }
        await dismissToasts(page);
        await closeSheets(page);
        await settleTraps();
        await resetThorn();
      }
      // Beside a sideways sheet the token bar docks by the alerts column: their boxes must not move as toasts come.
      if (beside) await selectToken(page, "Thorn", { x: 5, y: 5 });
      const sheet = await openDice(page);
      const held = () => boxesOfAll(page.locator('dialog[data-rvtt-sheet][aria-label="Dice"], [role="dialog"][data-bar-mode], [data-alert]'));
      const before = beside ? await held() : [];
      await dismissToasts(page);
      for (const text of ["The altar hums.", "A door creaks open.", "Cold air spills out."]) await patOps.send({ t: "log.whisper", to: [dmId], text });
      const shown = page.locator("[data-toast]").filter({ visible: true });
      await shown.first().waitFor();
      // A beat for the placement to settle, short of the toasts' 5 s.
      await page.waitForTimeout(400);
      const sheetBox = await sheet.boundingBox();
      const toastBoxes = await boxesOfAll(page.locator("[data-toast]"));
      if (!sheetBox || toastBoxes.length === 0) lines.push(`${sweep.at}: the sheet or its toasts were not drawn`);
      else if (veryShort) {
        // The toasts' place is inside the sheet: one row of 44 chrome px (57.2 px at 130%), never a stack.
        if (toastBoxes.length !== 1) lines.push(`${sweep.at}: the sheet's toasts place holds ${toastBoxes.length} toasts, not one row`);
        else if (toastBoxes[0]!.height > 44 * 1.3 + 1) lines.push(`${sweep.at}: the sheet's row is ${toastBoxes[0]!.height} px tall, over 44 chrome px`);
      } else {
        for (const box of toastBoxes) if (boxesMeet(box, sheetBox)) lines.push(`${sweep.at}: a toast at ${JSON.stringify(box)} meets the sheet at ${JSON.stringify(sheetBox)}`);
        if (beside || size.name === "320x568") if (toastBoxes.length !== 1) lines.push(`${sweep.at}: ${toastBoxes.length} toasts drawn, not the one row`);
      }
      if (beside) {
        const after = await held();
        if (JSON.stringify(after.map((b) => [b.x, b.y, b.width, b.height].map(Math.round))) !== JSON.stringify(before.map((b) => [b.x, b.y, b.width, b.height].map(Math.round)))) lines.push(`${sweep.at}: the token bar, alerts or sheet moved as toasts came: ${JSON.stringify(before)} then ${JSON.stringify(after)}`);
      }
      await sweep.measure(page, "lk1-toasts", shown);
      await shots.take(page, `lk1-toasts-${sweep.at}`);

      if (veryShort) {
        const row = page.locator('[data-toast-form="row"]').filter({ visible: true });
        const whole = page.locator('[data-toast-form="whole"]').filter({ visible: true });
        const gone = async (why: string) => {
          if ((await whole.count()) !== 0) lines.push(`${sweep.at}: ${why}: the toast stayed whole`);
          if ((await row.count()) !== 1) lines.push(`${sweep.at}: ${why}: the toast is not back to its row`);
          if (!(await visible(sheet))) lines.push(`${sweep.at}: ${why}: the sheet closed`);
        };
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        // Held whole it outlasts the 5 s a toast shows for.
        await page.waitForTimeout(5_500);
        assert.equal(await whole.count(), 1, `${sweep.at}: the whole toast did not outlast its 5 s`);
        await shots.take(page, `lk1-toasts-${sweep.at}-whole`);
        await whole.first().getByRole("button", { name: "Close", exact: true }).click();
        await page.waitForTimeout(200);
        await gone("Close");
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        await gone("Escape");
        // Toasts that come while one is held whole wait undrawn, so they were never seen: the sheet closing does not take them, and they show over the map (LOOK1-OPUS-01).
        await dismissToasts(page);
        await patOps.send({ t: "log.whisper", to: [dmId], text: "Over the map zero." });
        await row.first().waitFor({ timeout: 3_000 });
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        for (const text of ["Over the map one.", "Over the map two."]) await patOps.send({ t: "log.whisper", to: [dmId], text });
        await page.waitForTimeout(400);
        if ((await shown.count()) !== 1) lines.push(`${sweep.at}: ${await shown.count()} toasts drawn while one is held whole, not just it`);
        await closeSheets(page);
        const waited = toasts(page, /Over the map two\./);
        if (!(await shows(waited.first()))) lines.push(`${sweep.at}: the toasts that waited behind the whole one were dropped unseen as the sheet closed`);
        await shots.take(page, `lk1-toasts-${sweep.at}-closed`);
      }
      await dismissToasts(page);
      await closeSheets(page);
      sweep.tally();
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "toasts over the Dice sheet");
  });
}

/** Keep LogPanel mounted through blackout so Room's pause screen cannot mask a missing key reset. */
export async function buildLogHistoryFixture(): Promise<string> {
  const entry = path.join(ROOT, "client/fu41-log-fixture.tsx");
  const source = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { RoomProvider } from "./state/view.ts";
import { RoomScope, RoomScopeProvider } from "./state/scope.ts";
import { PreviewContext } from "./features/dm/previewContext.ts";
import LogPanel from "./panels/LogPanel.tsx";
import { createFixtureState, FIXTURE_IDS } from "./dev/fixture.ts";
const mode = new URL(location.href).searchParams.get("mode");
const preview = mode === "preview" ? { memberId: FIXTURE_IDS.thorn, name: "Thorn" } : null;
const view = createFixtureState({ fog: "off", blackout: false });
view.log = [];
view.trapLog = [];
view.trapSeen = [];
const sceneId = view.meta.playerSceneId;
const store = createStore(() => ({ roomId: "FU41LOG1", sceneId, view,
  you: { memberId: mode === "dm" ? FIXTURE_IDS.dm : FIXTURE_IDS.thorn, role: mode === "dm" ? "dm" : "player" } }));
const requests = [];
window.fetch = (url, options) => {
  if (!String(url).includes("/log?") && !String(url).endsWith("/log")) throw new Error("Unexpected fixture request: " + url);
  return new Promise(resolve => requests.push({ url: String(url), signal: options.signal, resolve }));
};
window.fu41Log = {
  requests,
  sceneId,
  blackout(on) {
    const s = store.getState();
    flushSync(() => store.setState({ view: { ...s.view, meta: { ...s.view.meta, view: { ...s.view.meta.view, blackout: on } } } }));
    if (store.getState().sceneId !== sceneId || store.getState().view.meta.playerSceneId !== sceneId) throw new Error("Fixture changed the scene");
  },
  async release(index) {
    const row = { id: "0:" + (900 - index), at: "2026-10-30T19:00:00Z", kind: "event",
      data: { type: "hp", change: "damage", amount: 73, left: { cur: 17, max: 90, temp: 0 } } };
    requests[index].resolve(new Response(JSON.stringify({ entries: [row], nextBefore: row.id, nextAfter: row.id,
      ...(preview ? { as: preview.memberId } : {}) }), { headers: { "content-type": "application/json" } }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
};
createRoot(document.getElementById("fu41-log-root")).render(
  h(RoomScopeProvider, { scope: new RoomScope() },
    h(RoomProvider, { store, actions: { dispatch: () => null }, ui: {} },
      h(PreviewContext.Provider, { value: preview }, h(LogPanel, {}))))
);
`;
  const built = await build({
    configFile: path.join(ROOT, "vite.config.ts"),
    configLoader: "native",
    logLevel: "error",
    plugins: [{ name: "fu41-log-fixture", resolveId: (id) => id === entry ? entry : undefined, load: (id) => id === entry ? source : undefined }],
    build: { write: false, sourcemap: false, minify: false, rollupOptions: { input: entry, output: { format: "iife", codeSplitting: false } } },
  });
  const outputs = Array.isArray(built) ? built : [built];
  const script = outputs.flatMap((output) => "output" in output ? output.output : []).find((output) => output.type === "chunk" && output.isEntry);
  if (!script || script.type !== "chunk") throw new Error("FU41 log fixture produced no entry");
  return script.code;
}

type LogBlackoutFixture = {
  requests: { url: string; signal: { aborted: boolean } }[];
  sceneId: string;
  blackout(on: boolean): void;
  release(index: number): Promise<void>;
};

/** The sizes where the sweep measures the Log's history, its export sheet and the admin Rooms card (docs/design/design-v1-log-history.md 5.4). */
const LOG_AT = new Set(["390x844", "320x568", "1440x900"]);

/** New tabs inherit the context's original size, even after its room tab was resized. */
async function openAdminAt(page: Page, size: { width: number; height: number }): Promise<void> {
  const viewport = { width: size.width, height: size.height };
  await page.setViewportSize(viewport);
  assert.deepEqual(page.viewportSize(), viewport, "fu41-c: requested admin viewport before navigation");
  await page.goto(`${server.origin}/admin`);
}

/** A page of `archive` by the rules of GET /log (docs/design/design-v1-log-history.md 2.2): exclusive bounds, oldest first. */
function archivePage(archive: readonly { id: string }[], q: URLSearchParams): { entries: unknown[]; nextBefore: string | null; nextAfter: string | null } {
  const limit = Number(q.get("limit") ?? 50);
  const index = (id: string) => archive.findIndex((e) => e.id === id);
  const before = q.get("before");
  const after = q.get("after");
  const forward = after !== null;
  // The archive's ids all sort before the live log's, so a bound the archive lacks reads as past its end.
  const got = forward
    ? archive.slice(index(after) + 1, index(after) + 1 + limit)
    : (() => {
        const end = before === null || index(before) === -1 ? archive.length : index(before);
        return archive.slice(Math.max(0, end - limit), end);
      })();
  if (got.length === 0) return { entries: [], nextBefore: null, nextAfter: null };
  const full = got.length === limit;
  const lo = got[0]!.id;
  const hi = got[got.length - 1]!.id;
  return forward ? { entries: got, nextBefore: lo, nextAfter: full ? hi : null } : { entries: got, nextBefore: full ? lo : null, nextAfter: hi };
}

/**
 * logc: the Log's history and its export (docs/design/design-v1-log-history.md
 * 5.4). The live Log, a page on its way, a window parted from the live log
 * with Show newer and Back to latest, a newer page that failed, the export
 * sheet finding its sessions, with Older sessions and a file too large to
 * hold, and the admin Rooms card's size hint, at the phone and computer
 * sizes at 100% and 130%. The page's own routes answer the archive, the
 * sessions, the file and the admin lists, so no step spends the room's
 * page budget or its hourly export limit.
 */
export function logHistoryTests(): void {
  let fixture: Promise<string> | undefined;
  for (const mode of ["player", "preview", "dm"] as const) {
    test(`fu41-c-log-${mode}. delayed HP pages cannot cross blackout or resume for players and previews`, async () => {
      const page = await dmContext.newPage();
      try {
        fixture ??= buildLogHistoryFixture();
        const url = `${server.origin}/fu41-log-fixture?mode=${mode}`;
        await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="fu41-log-root"></div>' }));
        await page.goto(url);
        await page.addScriptTag({ content: await fixture });
        const older = page.getByRole("button", { name: "Show older", exact: true });
        const hp = page.locator("[data-log-id]").filter({ hasText: "73 damage" });
        const request = async (count: number) => {
          await older.click();
          await waitFor(`fu41-c ${mode}: page ${count} requested`, async () => (await page.evaluate(() => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests.length)) === count || null);
        };
        const blackout = (on: boolean) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.blackout(value), on);
        const release = (index: number) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.release(value), index);
        const aborted = (index: number) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests[value]!.signal.aborted, index);
        await request(1);
        const query = new URL(await page.evaluate(() => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests[0]!.url), server.origin).searchParams;
        assert.equal(query.has("sceneId"), mode === "dm", "only a DM's own pages name a scene");
        assert.equal(query.has("as"), mode === "preview", "preview pages name their player");
        await blackout(true);
        assert.equal(await aborted(0), mode !== "dm", "blackout cancels only player and preview pages");
        await release(0);
        assert.equal(await hp.count(), mode === "dm" ? 1 : 0, "the pre-blackout answer belongs only to the DM's unchanged window");
        await request(2);
        await blackout(false);
        assert.equal(await aborted(1), mode !== "dm", "resume cancels a page requested during blackout");
        await release(1);
        assert.equal(await hp.count(), mode === "dm" ? 2 : 0, "a paused answer cannot repopulate a player's resumed window");
        await request(3);
        await release(2);
        assert.equal(await hp.count(), mode === "dm" ? 3 : 1, "a current answer still renders the HP line");
        await blackout(true);
        assert.equal(await hp.count(), mode === "dm" ? 3 : 0, "blackout also resets already loaded player and preview rows");
      } finally {
        await page.close();
      }
    });
  }
  test("fu41-c-admin-viewport. a 320 px admin tab overrides its reused 390 px context", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await context.newPage();
      assert.equal(page.viewportSize()?.width, 390, "the context starts at the wider phone size");
      await page.route(`${server.origin}/admin`, (route) => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><p>Admin viewport fixture</p>' }));
      await openAdminAt(page, { width: 320, height: 568 });
      assert.equal(await page.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth), 320);
    } finally {
      await context.close();
    }
  });
  for (const size of SIZES.filter((s) => LOG_AT.has(s.name))) {
    for (const scale of SCALES) {
      const at = atName({ size, scale });
      test(`logc-${at}. the Log's history, its export sheet and the admin Rooms card within ${LIMIT_PX} px`, async () => {
        const sweep = new Sweep(`logc-${at}`);
        const page = await dmPageFor(size);
        page.setDefaultTimeout(10_000);
        await openAt(page, size, scale);
        const from = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
        const archive = Array.from({ length: 900 }, (_, i) => ({
          id: `0:${i}`,
          at: new Date(Date.UTC(2026, 9, 1, 19) + i * 60_000).toISOString(),
          kind: "chat",
          from,
          text: i % 9 === 0 ? `A line from the archive long enough to wrap on a phone, as the party argued over the map again, ${i}` : `Archived line ${i}`,
        }));
        let hold = false;
        let fail = false;
        const held: (() => void)[] = [];
        const release = () => {
          hold = false;
          for (const deliver of held.splice(0)) deliver();
        };
        const pages = /\/api\/rooms\/[0-9A-Z]{8}\/log\?/;
        const listing = /\/api\/rooms\/[0-9A-Z]{8}\/log\/sessions/;
        const file = /\/api\/rooms\/[0-9A-Z]{8}\/log\/export\?/;
        await page.route(pages, async (route) => {
          if (fail) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "internal" }) });
          const body = archivePage(archive, new URL(route.request().url()).searchParams);
          if (hold) await new Promise<void>((resolve) => held.push(resolve));
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
        const day = Date.UTC(2026, 8, 1);
        const sessions = (newest: number, oldest: number) =>
          Array.from({ length: newest - oldest + 1 }, (_, i) => {
            const k = newest - i;
            return { firstId: `${k * 10}:0`, lastId: `${k * 10 + 5}:0`, from: new Date(day + k * 86_400_000 + 19 * 3_600_000).toISOString(), to: new Date(day + k * 86_400_000 + 22 * 3_600_000 + 48 * 60_000).toISOString(), lines: 412 + k };
          });
        await page.route(listing, async (route) => {
          const before = new URL(route.request().url()).searchParams.get("before");
          if (hold) await new Promise<void>((resolve) => held.push(resolve));
          const body = before === null ? { sessions: sessions(30, 6), lines: 12_345, nextSessionsBefore: "60:0" } : { sessions: sessions(5, 1), lines: 12_345, nextSessionsBefore: null };
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
        await page.route(file, (route) =>
          route.fulfill({ status: 200, headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": 'attachment; filename="big.md"' }, body: `# big\n${"x".repeat(9 * 1024 * 1024)}` }),
        );
        try {
          const log = await openPanel(page, "Chat");
          // The Log's header is measured by fe-source.e2e.ts src-10, so the sweep measures what this work drew: the list, Show older or
          // its spinner, and the row under a parted window with Show newer, Back to latest and a failure's words.
          // The room's own live log may be empty, an empty list drawing nothing: the live screen's list is measured where it shows.
          const logParts = async (screen: string) => {
            await sweep.measure(page, `${screen}-list`, log.getByRole("list", { name: /^Log( history)?$/ }), { optional: screen === "log-live" });
            await sweep.measure(page, `${screen}-older`, log.getByRole("button", { name: "Show older", exact: true }), { optional: true });
            await sweep.measure(page, `${screen}-newer`, log.getByRole("button", { name: "Back to latest", exact: true }).locator(".."), { optional: true });
          };
          await logParts("log-live");
          const older = log.getByRole("button", { name: "Show older", exact: true });
          const latest = log.getByRole("button", { name: "Back to latest", exact: true });

          // A page on its way: Show older turns its spinner and the rows stay. A turning spinner is measured still, as reduced motion draws it.
          hold = true;
          await older.click();
          await log.locator("button[aria-busy]").filter({ hasText: "Show older" }).waitFor();
          await page.emulateMedia({ reducedMotion: "reduce" });
          await logParts("log-older-loading");
          await page.emulateMedia({ reducedMotion: null });
          release();
          await older.waitFor();
          for (let i = 0; i < 14 && !(await visible(latest)); i++) {
            await older.click();
            await log.locator("button[aria-busy]").waitFor({ state: "detached" });
          }
          await log.getByRole("list", { name: "Log history" }).waitFor();
          await logParts("log-history");
          await shots.take(page, `logc-${at}-log-history`);
          // A newer page that fails, which the browser reports as a failed load.
          consoles.dm.allow = [/status of 500 .*\/api\/rooms\/[0-9A-Z]{8}\/log\?after=/];
          fail = true;
          await log.getByRole("button", { name: "Show newer", exact: true }).click();
          await log.getByRole("alert").filter({ hasText: "Could not load newer messages." }).waitFor();
          await logParts("log-history-failed");
          fail = false;
          consoles.dm.allow = [];
          await latest.click();
          await log.getByRole("list", { name: "Log", exact: true }).waitFor();

          // The export sheet: finding the sessions, 25 of them with Older sessions, then the file too large to hold.
          hold = true;
          await log.getByRole("button", { name: "Export…", exact: true }).click();
          const sheet = page.getByRole("dialog", { name: "Export the log" });
          await sheet.getByText("Finding the sessions…", { exact: true }).waitFor();
          await page.emulateMedia({ reducedMotion: "reduce" });
          await sweep.measure(page, "log-export-finding", sheet);
          await page.emulateMedia({ reducedMotion: null });
          release();
          const more = sheet.getByRole("button", { name: "Older sessions", exact: true });
          await more.waitFor();
          await sweep.measure(page, "log-export-sessions", sheet);
          await more.click();
          await more.waitFor({ state: "detached" });
          const everything = sheet.getByRole("listitem").filter({ hasText: /^Everything, / });
          await everything.getByRole("button", { name: /^Export Everything/ }).click();
          await everything.getByText("This file is large. Use Download to save it. Download uses another export request.", { exact: true }).waitFor();
          await sweep.measure(page, "log-export-large", sheet);
          await shots.take(page, `logc-${at}-log-export-large`);
          await escapeAll(page);
          await sheet.waitFor({ state: "detached" });
        } finally {
          release();
          fail = false;
          consoles.dm.allow = [];
          await page.unroute(pages);
          await page.unroute(listing);
          await page.unroute(file);
        }

        // The admin Rooms card: its size hint, and a room whose long name, size and tags wrap.
        const admin = await page.context().newPage();
        try {
          // fu43d-admin-storage: the archive warning (LOG-OPUS-18) at its longest wording, beside the Rooms card.
          // Words added to the room's name move where the id falls in a line (fu44c-admin-id).
          let extra = 0;
          await admin.route("**/api/admin/storage", (route) => route.fulfill({ json: {
            volume: null, databaseBytes: 0, images: { count: 0, bytes: 0 },
            cleanup: { waiting: { count: 0, bytes: 0 }, trash: { files: 0, bytes: 0 } },
            backup: { last: null, lastGood: null, warning: null },
            archiveWarning: `Free space on the database's disk (3.0 GB) is near its 2.1 GB floor. Under it, log lines are not archived in any room. Image uploads stop at the same floor on the image volume, so they stop too when images are stored on this disk. The largest log archive is the room The Sunless Citadel, with a name long enough to wrap${extra > 0 ? ` ${"x".repeat(extra)}` : ""} (ABCD-2345), at 1.2 GB.`,
          } }));
          await admin.route("**/api/admin/rooms", (route) => route.fulfill({ json: { rooms: [
            { id: run.roomId, name: "The Sunless Citadel, with a name long enough to wrap", createdAt: "2026-09-01T19:00:00Z", lastActiveAt: "2026-10-29T22:48:00Z", bytes: 1_234_567_890, images: 42, loaded: true, sockets: 3, pinned: true, readOnly: true },
          ] } }));
          await openAdminAt(admin, size);
          const card = admin.locator("section").filter({ has: admin.getByRole("heading", { name: /^Rooms \(\d+\)$/ }) });
          await card.getByText(/^A room's size is what it takes on disk/).waitFor();
          await admin.evaluate(async () => { await (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready; });
          // The admin page takes no interface size of its own, so 130% is drawn as the room's chrome draws it, by zoom.
          if (scale !== 1) await card.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
          await sweep.measure(admin, "admin-rooms", card);
          await shots.take(admin, `logc-${at}-admin-rooms`);
          const storage = admin.locator("section").filter({ has: admin.getByRole("heading", { name: "Storage", exact: true }) });
          await storage.getByRole("alert").filter({ hasText: /^Free space on the database's disk/ }).waitFor();
          if (scale !== 1) await storage.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
          await sweep.measure(admin, "fu43d-admin-storage", storage);
          await shots.take(admin, `fu43d-${at}-admin-storage`);
          // LP28-B-ADMIN-1: the room's id stays on one line wherever the line would have broken, at its hyphen above all.
          for (extra = 0; extra < 10; extra++) {
            await admin.reload();
            const warning = storage.getByRole("alert").filter({ hasText: /^Free space on the database's disk/ });
            await warning.waitFor();
            if (scale !== 1) await storage.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
            const lines = await warning.evaluate((el) => {
              const doc = (el as unknown as { ownerDocument: { createTreeWalker(root: unknown, what: number): { nextNode(): { data: string; textContent: string } | null }; createRange(): { setStart(n: unknown, o: number): void; setEnd(n: unknown, o: number): void; getClientRects(): { length: number } } } }).ownerDocument;
              const walker = doc.createTreeWalker(el, 4);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const at = node.data.indexOf("ABCD-2345");
                if (at < 0) continue;
                const range = doc.createRange();
                range.setStart(node, at);
                range.setEnd(node, at + 9);
                return range.getClientRects().length;
              }
              return 0;
            });
            assert.equal(lines, 1, `fu44c-admin-id: the room id is on one line at ${at} with ${extra} extra letters`);
          }
        } finally {
          await admin.close();
          sweep.tally();
        }
        assert.deepEqual(sweep.lines, [], `the Log's history at ${at}:\n${sweep.lines.join("\n")}`);
      });
    }
  }
}

/** The panel-size roots' desktop sizes (docs/design/design-v1-panel-size.md 9): each at the default width and at the cap, which is 507 at 1440 x 900 at 130% (layout 1107.7) and 640 at the others. */
const PANEL_WIDTH_AT: { size: Size; scale: number; cap: number }[] = [
  { size: SIZES.find((s) => s.name === "1440x900")!, scale: 1, cap: 640 },
  { size: SIZES.find((s) => s.name === "1440x900")!, scale: 1.3, cap: 507 },
  { size: { name: "1920x1080", width: 1920, height: 1080, touch: false }, scale: 1, cap: 640 },
  { size: { name: "1920x1080", width: 1920, height: 1080, touch: false }, scale: 1.3, cap: 640 },
];
/** The sheet header's arrows with a mouse, under the 900 px layout (5.2). */
const SHEET_MOUSE: Size = { name: "700x900", width: 700, height: 900, touch: false };

/**
 * ps-a and ps-b, the panel-size design's roots (docs/design/design-v1-panel-size.md 9),
 * dark then light: the side panel's tab row with Reset width at its
 * default width and at the cap, its tabs one 44 px line with no name cut
 * and the group gap held only to the other groups' gaps, the edge's grip
 * at the aside's middle on its border, and a sheet's header with the step
 * arrows at 700 x 900 with a mouse, normal and full. The width and the
 * theme change by storage events, as another window's change would, so
 * each size and interface size loads the room once.
 */
export function panelSizeAlignmentTests(): void {
  type Win = { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
  /** Stores a setting and tells the page, as a change in another window of the app would. */
  async function storeLive(page: Page, key: string, value: string): Promise<void> {
    await page.evaluate(({ key, value }) => {
      const win = globalThis as unknown as Win;
      localStorage.setItem(key, value);
      win.dispatchEvent(new win.StorageEvent("storage", { key, newValue: value }));
    }, { key, value });
  }
  async function scheme(page: Page, choice: "dark" | "light"): Promise<void> {
    await storeLive(page, "rvtt.theme", choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }
  /** The disabled look check holds words to dark's textDisabled (helpers/alignment.ts), so in light its lines are left out: light's differs by design. */
  function dropLightDisabled(sweep: Sweep, from: number): void {
    sweep.lines.splice(from, sweep.lines.length - from, ...sweep.lines.slice(from).filter((line) => !line.includes(": disabled look,")));
  }

  test(`ps-a. the side panel's tab row with Reset width and the edge's grip, at the default width and the cap, at 1440 x 900 and 1920 x 1080 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const at of PANEL_WIDTH_AT) {
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale, { "rvtt.sidePanelWidth": "", "rvtt.theme": "dark" });
        await openSideTab(page, "Initiative");
        const edge = page.getByRole("separator", { name: "Side panel width" });
        const aside = page.locator('aside:has([role="tablist"][aria-label="Panels"])');
        const row = aside.locator('div:has(> [role="tablist"][aria-label="Panels"])').first();
        for (const width of [360, at.cap]) {
          await storeLive(page, "rvtt.sidePanelWidth", width === 360 ? "" : String(width));
          await waitFor(`the panel at ${width}`, async () => ((await edge.getAttribute("aria-valuenow")) === String(width) ? true : null), SHOWS_MS);
          for (const choice of ["dark", "light"] as const) {
            await scheme(page, choice);
            const sweep = new Sweep(`ps-${atName(at)}-${width}-${choice}`);
            const reset = aside.getByRole("button", { name: "Reset width", exact: true });
            if ((await reset.count()) !== (width > 360 ? 1 : 0)) sweep.lines.push(`${sweep.at}: Reset width ${width > 360 ? "missing" : "shown at the default"}`);
            const before = sweep.lines.length;
            await sweep.measure(page, "ps-tab-row", row);
            if (choice === "light") dropLightDisabled(sweep, before);
            await sweep.add(page, "ps-tab-row", await tabRowLines(page, `${sweep.at} ps-tab-row`));
            const grip = (await page.locator("[data-edge-grip]").boundingBox())!;
            const box = (await aside.boundingBox())!;
            const offY = Math.abs(grip.y + grip.height / 2 - (box.y + box.height / 2));
            const offX = Math.abs(grip.x + grip.width / 2 - (box.x + 0.5 * at.scale));
            await sweep.add(page, "ps-grip", [
              ...(offY > LIMIT_PX ? [`${sweep.at} ps-grip: ${Math.round(offY * 10) / 10} px off the aside's middle`] : []),
              ...(offX > LIMIT_PX ? [`${sweep.at} ps-grip: ${Math.round(offX * 10) / 10} px off the aside's border`] : []),
            ]);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}`);
            lines.push(...sweep.lines);
          }
          await scheme(page, "dark");
        }
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => {
        localStorage.removeItem("rvtt.sidePanelWidth");
        localStorage.setItem("rvtt.theme", "dark");
      });
    }
    assert.deepEqual(lines, [], "the side panel's tab row or grip out of line");
  });

  test(`ps-b. a sheet's header with Up and Down beside its grabber, normal and full, at 700 x 900 with a mouse at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const scale of SCALES) {
        const page = await dmPageFor(SHEET_MOUSE);
        page.setDefaultTimeout(10_000);
        await openAt(page, SHEET_MOUSE, scale, { "rvtt.theme": "dark" });
        for (const choice of ["dark", "light"] as const) {
          await scheme(page, choice);
          const sheet = await openPanel(page, "Chat");
          const header = sheet.locator("[data-sheet-grab]").first();
          const up = sheet.locator('[data-sheet-step="up"]');
          for (const stand of ["normal", "full"] as const) {
            if (stand === "full") {
              await up.click();
              await waitFor("the sheet full and at rest", async () => ((await sheet.getAttribute("aria-modal")) === "true" && (await sheet.evaluate((el) => (el as unknown as { style: { transform: string } }).style.transform)) === "" ? true : null), SHOWS_MS);
            }
            const sweep = new Sweep(`ps-${atName({ size: SHEET_MOUSE, scale })}-${stand}-${choice}`);
            const before = sweep.lines.length;
            await sweep.measure(page, "ps-sheet-header", header);
            if (choice === "light") dropLightDisabled(sweep, before);
            // The grabber and both arrows' pills on one line, each pill in the middle of its 44 px target.
            const parts = await header.evaluate((el) => {
              type R = { top: number; bottom: number; left: number; right: number };
              const root = el as unknown as { querySelector(s: string): { getBoundingClientRect(): R } | null };
              const r = (s: string) => root.querySelector(s)?.getBoundingClientRect() ?? null;
              return { grabber: r("[data-sheet-grabber]"), up: r('[data-sheet-step="up"]'), upPill: r('[data-sheet-step="up"] > [data-pill]'), down: r('[data-sheet-step="down"]'), downPill: r('[data-sheet-step="down"] > [data-pill]') };
            });
            const strip: string[] = [];
            if (!parts.grabber || !parts.up || !parts.upPill || !parts.down || !parts.downPill) strip.push(`${sweep.at} ps-sheet-header: the grabber or an arrow is missing`);
            else {
              const midY = (b: { top: number; bottom: number }) => (b.top + b.bottom) / 2;
              const midX = (b: { left: number; right: number }) => (b.left + b.right) / 2;
              const line = midY(parts.grabber);
              for (const [name, pill, hit] of [["Up", parts.upPill, parts.up], ["Down", parts.downPill, parts.down]] as const) {
                if (Math.abs(midY(pill) - line) > LIMIT_PX) strip.push(`${sweep.at} ps-sheet-header: ${name}'s pill ${Math.round((midY(pill) - line) * 10) / 10} px off the grabber's line`);
                if (Math.abs(midX(pill) - midX(hit)) > LIMIT_PX || Math.abs(midY(pill) - midY(hit)) > LIMIT_PX) strip.push(`${sweep.at} ps-sheet-header: ${name}'s pill off the middle of its target`);
              }
            }
            await sweep.add(page, "ps-sheet-header", strip);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}`);
            lines.push(...sweep.lines);
          }
          await closeSheets(page);
        }
        await scheme(page, "dark");
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "a sheet's header with its arrows out of line");
  });
}

/** The Library view's and the maker's sizes (docs/design/design-v1-sound-layout.md 10.4), touch ones first: the sweep's two phones and its computer, and 1280 x 720, each at 100% and 130%. */
const MUSIC_AT: { size: Size; scale: number }[] = [
  ...FU30_BASE.filter((at) => at.size.touch),
  ...FU30_BASE.filter((at) => !at.size.touch),
  ...SCALES.map((scale) => ({ size: { name: "1280x720", width: 1280, height: 720, touch: false }, scale })),
];

/** Night watch's three long tracks: four minutes each, so no track ends while one size is measured. */
const NIGHT_WATCH = ["Night watch on the city walls", "Forest chase", "Crypt lament"];

/** Night watch, the playlist these roots play: soundsReady's two tracks, then NIGHT_WATCH's on one file. Made once for the file. */
let nightWatch: { playlist: string; order: string[] } | null = null;

async function nightWatchReady(): Promise<NonNullable<typeof nightWatch>> {
  if (nightWatch) return nightWatch;
  const lib = await soundsReady();
  const ms = 240_000;
  const assetId = await uploadSilence("Night watch", ms, 64);
  const order = [...lib.music];
  for (const name of NIGHT_WATCH) {
    const id = uuidv7();
    await ops.send({ t: "sound.create", id, assetId, name, use: "music", ms });
    order.push(id);
  }
  const playlist = uuidv7();
  await ops.send({ t: "playlist.create", id: playlist, name: "Night watch", sounds: order, repeat: "all", fade: 5 });
  nightWatch = { playlist, order };
  return nightWatch;
}

/**
 * pld-a to pld-c, the Sound panel's Library view and the playlist maker's
 * roots (docs/design/design-v1-sound-layout.md 10.4, from docs/design/design-v1-music-player.md 11.4),
 * at MUSIC_AT's sizes, each in the dark theme and again in the light one:
 * Now playing with nothing playing, with its Library link, Library with no
 * music, with music and with a search that matches nothing, the Playlists
 * heading, Up next open with Played under Repeat off, the switch off, music
 * playing and paused, the maker's pop-up wide and in both narrow tabs, the
 * More menus of a track, a playlist and a row of Up next, Add to
 * playlist's menu and a track's page. pld-a runs before any step makes a
 * sound, and says so where one did. The theme turns as a choice made in
 * another window does (lib/scheme.ts), so each size loads the room once a
 * step, each step on a session of its own.
 */
export function musicPlayerAlignmentTests(): void {
  type Win = { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
  async function scheme(page: Page, choice: "dark" | "light"): Promise<void> {
    await page.evaluate((value) => {
      const win = globalThis as unknown as Win;
      localStorage.setItem("rvtt.theme", value);
      win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }

  /**
   * Measures `root` as `screen` in dark, then as `screen`-light in light,
   * and leaves out light's disabled look lines (the check holds words to
   * dark's textDisabled, helpers/alignment.ts) and any line `skip` names.
   */
  async function both(sweep: Sweep, page: Page, screen: string, root: Locator, skip: (line: string) => boolean = () => false): Promise<void> {
    for (const choice of ["dark", "light"] as const) {
      await scheme(page, choice);
      const before = sweep.lines.length;
      await sweep.measure(page, choice === "dark" ? screen : `${screen}-light`, root);
      const kept = sweep.lines.slice(before).filter((line) => !(choice === "light" && line.includes(": disabled look,")) && !skip(line));
      sweep.lines.splice(before, sweep.lines.length - before, ...kept);
    }
    await scheme(page, "dark");
  }

  /** Whether the maker shows its two columns (a computer's width) rather than its two tabs (docs/design/design-v1-music-player.md 5). */
  async function makerWide(dialog: Locator): Promise<boolean> {
    return (await dialog.getByRole("tablist", { name: "Playlist", exact: true }).count()) === 0;
  }

  /**
   * Under 300 px a Library row drops its tile and wraps its name and
   * detail (4.4), so rows whose names wrap to different line counts differ
   * in height. The same-kind rule groups rows by their lines of words, but
   * a row's words sit inside its button, measured as one box, so it
   * compares a one-line row with a two-line one. Those findings alone are
   * left out, as mu-9 leaves them out, and each row is measured as a root
   * of its own instead.
   */
  function wrappedRows(line: string, at: { size: Size; scale: number }): boolean {
    return at.size.width / at.scale < 300 && /: kind-height [\d.]+ px, ul "(Playlists|Tracks)": li /.test(line);
  }

  async function eachRow(sweep: Sweep, page: Page, library: Locator, at: { size: Size; scale: number }): Promise<void> {
    if (at.size.width / at.scale >= 300) return;
    for (const list of ["Playlists", "Tracks"]) {
      const rows = library.getByRole("list", { name: list, exact: true }).locator(":scope > li");
      for (let i = 0; i < (await rows.count()); i++) await both(sweep, page, "music-library-row", rows.nth(i));
    }
  }

  /** Opens a row's More, measures its menu, and puts it away. */
  async function moreMenu(sweep: Sweep, page: Page, screen: string, more: Locator): Promise<void> {
    await more.scrollIntoViewIfNeeded();
    await more.click();
    const menu = page.getByRole("menu").last();
    await menu.waitFor();
    await both(sweep, page, screen, menu);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  }

  /** One size's page, loaded afresh in the dark theme on this step's session, with the DM's copy of the room in hand. */
  async function sizePage(at: { size: Size; scale: number }): Promise<Page> {
    const page = await dmPageFor(at.size);
    page.setDefaultTimeout(10_000);
    await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
    await waitFor("the DM's snapshot", () => dmSocket.state);
    return page;
  }

  async function putAway(page: Page): Promise<void> {
    await closeMaker(page).catch(() => {});
    await closeSheets(page);
    await escapeAll(page);
  }

  /** Whether the focused element carries the maker opener mark `mark` (docs/design/design-v1-sound-layout.md 4.5: focus returns to what opened the maker). */
  async function focusIsOpener(page: Page, mark: string): Promise<boolean> {
    return page.evaluate((want) => {
      const doc = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null } | null } }).document;
      return doc.activeElement?.getAttribute("data-maker-opener") === want;
    }, mark);
  }

  test(`pld-a. with no music in the room, Sound's Now playing with its Library link, and the Library view empty, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        const page = await sizePage(at);
        assert.equal(Object.values(dmSocket.state?.sounds ?? {}).filter((s) => s.use === "music").length, 0, "pld-a needs a room with no music yet: run it before any step that makes sounds");
        try {
          const panel = await openPanel(page, "Sound");
          await panel.locator("[data-music-idle]").waitFor();
          if ((await panel.getByRole("tablist", { name: "Sound", exact: true }).getByRole("tab", { name: "Now playing", exact: true }).getAttribute("aria-selected")) !== "true") sweep.lines.push(`${sweep.at} music-now-empty: Sound did not open on Now playing`);
          await both(sweep, page, "music-now-empty", panel);
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-music-now-empty`);
          // The Library link moves the view and puts focus on Library's search (4.2).
          await libraryLink(panel).click();
          const library = panel.locator("[data-music-library]");
          await library.getByText("No playlists yet.", { exact: true }).waitFor();
          const focused = await library.locator("[data-music-search] input").evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el);
          if (!focused) sweep.lines.push(`${sweep.at} music-library-empty: the Library link left focus off Library's search`);
          await both(sweep, page, "music-library-empty", library);
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-music-library-empty`);
        } finally {
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Sound with no music out of line");
    withinSnapshotBudget("pld-a");
  });

  test(`pld-b. Sound with the server's switch off, which has no view row, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await soundsReady();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        const page = await dmPageFor(at.size);
        // The switch as a page load reads it.
        await page.route("**/api/config", async (route) => {
          const res = await route.fetch();
          await route.fulfill({ response: res, json: { ...(await res.json()), roomSound: false } });
        });
        try {
          await sizePage(at);
          const panel = await openPanel(page, "Sound");
          await panel.getByText(/^This server doesn't offer sound files\./).waitFor();
          if ((await panel.getByRole("tablist", { name: "Sound", exact: true }).count()) > 0) sweep.lines.push(`${sweep.at} music-sound-off: the view row shows with the switch off`);
          await both(sweep, page, "music-sound-off", panel);
        } finally {
          await page.unroute("**/api/config");
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Sound with the switch off out of line");
    withinSnapshotBudget("pld-b");
  });

  test(`pld-c. Sound playing and paused, Up next open with Played under Repeat off, Library and a search with no match, the Playlists heading, the maker wide and in both tabs, the More menus, Add to playlist and a track's page, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const night = await nightWatchReady();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        await ops.send({ t: "sound.stopAll" });
        const page = await sizePage(at);
        const shot = async (what: string) => {
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-${what}`);
        };
        // Night watch from its third track, so Up next holds the two after it and Played the two before it under Repeat off (music-player 4.3).
        const runId = uuidv7();
        await ops.send({ t: "music.play", run: runId, playlistId: night.playlist, order: night.order, index: 2, repeat: "all", fade: 5 });
        await waitFor("Night watch playing", () => (dmSocket.state?.playing?.music?.run === runId ? true : null));
        try {
          const panel = await openPanel(page, "Sound");
          await panel.locator("[data-music-track]").filter({ hasText: NIGHT_WATCH[0]! }).waitFor();
          await both(sweep, page, "music-sound-playing", panel);
          await shot("music-sound-playing");

          // Up next, open: the count stands over its tracks, and a row's More menu opens (music-player 4.3).
          const fold = panel.getByRole("button", { name: /^Up next/ });
          if ((await fold.getAttribute("aria-expanded")) !== "false") sweep.lines.push(`${sweep.at} music-upnext: Up next is not folded at the start`);
          await fold.click();
          const queue = panel.getByRole("list", { name: "Up next" });
          await queue.waitFor();
          await both(sweep, page, "music-upnext-open", panel);
          await shot("music-upnext-open");
          await moreMenu(sweep, page, "music-more-queue", queue.locator("[data-music-more]").first());

          // Played under Repeat off.
          await ops.send({ t: "music.set", repeat: "off" });
          const upNext = panel.locator("[data-music-upnext]");
          await upNext.getByRole("list", { name: "Played" }).waitFor();
          await both(sweep, page, "music-played", upNext);
          await shot("music-played");
          await ops.send({ t: "music.set", repeat: "all" });
          await fold.click();

          let library = await soundView(panel, "Library");
          await both(sweep, page, "music-library", library, (line) => wrappedRows(line, at));
          await eachRow(sweep, page, library, at);
          await shot("music-library");
          // The Playlists heading with New playlist beside it, which wraps under a narrow width.
          await both(sweep, page, "music-playlists-heading", library.getByRole("list", { name: "Playlists", exact: true }).locator("xpath=preceding-sibling::*[1]"));
          await moreMenu(sweep, page, "music-more-playlist", library.getByRole("list", { name: "Playlists" }).locator("[data-music-more]").first());
          const trackMore = library.getByRole("list", { name: "Tracks" }).locator("[data-music-more]").first();
          await moreMenu(sweep, page, "music-more-track", trackMore);
          await trackMore.click();
          await page.getByRole("menuitem", { name: "Add to playlist…", exact: true }).click();
          const lists = page.getByRole("menu", { name: "Add to playlist…" });
          await lists.getByRole("menuitem", { name: /^Night watch/ }).waitFor();
          await both(sweep, page, "music-add-to-playlist", lists);
          await page.keyboard.press("Escape");
          await lists.waitFor({ state: "detached" });

          const search = library.getByRole("searchbox", { name: "Search music" });
          await search.fill("harbor");
          await library.getByText('No track matches "harbor".', { exact: true }).waitFor();
          await both(sweep, page, "music-search-none", library);
          await shot("music-search-none");
          await search.fill("");

          // A track's page, a Sound subpage (sound-layout 4.5), whose Back returns to Library.
          await trackMore.click();
          await page.getByRole("menuitem", { name: "Rename or delete…", exact: true }).click();
          await page.getByRole("button", { name: /^Back to Sound/ }).first().waitFor();
          await both(sweep, page, "music-track-page", panel);
          await page.getByRole("button", { name: /^Back to Sound/ }).first().click();

          // The maker's pop-up on Night watch, and its Add tracks tab where it has one (music-player 5).
          library = await soundView(panel, "Library");
          const win = await openMakerFrom(page, library.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Night watch/ }));
          await win.getByRole("heading", { name: "Night watch", exact: true }).waitFor();
          const wide = await makerWide(win);
          await both(sweep, page, "music-maker", win);
          await shot("music-maker");
          const add = win.getByRole("tab", { name: "Add tracks", exact: true });
          if (!wide) {
            await add.click();
            await win.getByRole("searchbox", { name: "Search music" }).waitFor();
            await both(sweep, page, "music-maker-add", win);
          } else if ((await add.count()) > 0) sweep.lines.push(`${sweep.at} music-maker: tabs on a computer`);
          await closeMaker(page);

          // New playlist, and focus back on the button that opened it.
          const create = library.getByRole("button", { name: "New playlist", exact: true });
          const fresh = await openMakerFrom(page, create);
          await fresh.getByRole("heading", { name: "New playlist", exact: true }).waitFor();
          await both(sweep, page, "music-maker-new", fresh);
          await closeMaker(page);
          if (!(await focusIsOpener(page, "new"))) sweep.lines.push(`${sweep.at} music-maker-new: focus did not return to New playlist`);

          await soundView(panel, "Now playing");
          await ops.send({ t: "music.pause" });
          await panel.locator("[data-music-now]").getByRole("button", { name: "Play", exact: true }).waitFor();
          await both(sweep, page, "music-sound-paused", panel);
        } finally {
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the Library view or the maker out of line");
    withinSnapshotBudget("pld-c");
  });

  /**
   * The Now playing chip's sizes: MUSIC_AT's, and 700 x 900, where the chip
   * is its compact form and its player opens as a card (docs/design/design-v1-sound-layout.md 5.3).
   */
  const NOW_AT: { size: Size; scale: number }[] = [...MUSIC_AT, ...SCALES.map((scale) => ({ size: { name: "700x900", width: 700, height: 900, touch: false }, scale }))];

  /**
   * The chip's player as it opened: the popover under the chip from 900 px
   * up, else a card or a bottom sheet, whose dialog element is the scrim
   * over the screen, so its own box is measured. Null where none opened.
   */
  async function nowPlayer(page: Page): Promise<{ root: Locator; screen: string } | null> {
    const dialog = page.getByRole("dialog", { name: "Now playing", exact: true });
    if (!(await shows(dialog.locator("[data-now-player]")))) return null;
    if ((await dialog.getAttribute("data-rvtt-popover")) !== null) return { root: dialog, screen: "qe-now-popover" };
    const box = dialogBox(dialog);
    const width = (await box.boundingBox())?.width ?? 0;
    return { root: box, screen: width < (page.viewportSize()?.width ?? 0) - 1 ? "qe-now-card" : "qe-now-sheet" };
  }

  async function shutPlayer(page: Page): Promise<void> {
    const dialog = page.getByRole("dialog", { name: "Now playing", exact: true });
    if ((await dialog.count()) === 0) return;
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }

  /** Opens the chip's player: the name in the full form, the chip itself in the compact one, or the DM menu's Now playing where the chip gave way. */
  async function openNowPlayer(page: Page, chip: Locator): Promise<void> {
    if (await visible(chip)) {
      const full = (await chip.getAttribute("data-chip-form")) === "full";
      await (full ? chip.locator("[data-now-open]") : chip).click();
      return;
    }
    const menu = await openChipMenu(page, "dm", "dm");
    if (menu) await chipItem(menu, "nowPlaying").click();
  }

  test(`qe-n. the DM's Now playing chip, full and compact, playing, paused, with background sounds alone and stopped while its player is open, the bar's row with it, and its player as the popover, the 700 px card, the phone's sheet and the DM menu's sheet where the chip gave way, at 1440 x 900, 1280 x 720, 700 x 900, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px (docs/design/design-v1-sound-layout.md 10.4)`, async () => {
    await newDmSession();
    const lib = await soundsReady();
    const night = await nightWatchReady();
    const lines: string[] = [];
    try {
      for (const at of NOW_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        await ops.send({ t: "sound.stopAll" });
        const page = await sizePage(at);
        const chip = page.locator('header[data-rvtt-topbar] [data-chip="nowPlaying"]');
        const state = (want: string) => waitFor(`the chip ${want}`, async () => ((await chip.getAttribute("data-chip-state")) === want ? true : null), SHOWS_MS);
        try {
          const runId = uuidv7();
          await ops.send({ t: "music.play", run: runId, playlistId: night.playlist, order: night.order, index: 2, repeat: "all", fade: 5 });
          for (const soundId of lib.loops) await ops.send({ t: "loop.start", id: uuidv7(), soundId, volume: 70 });
          await waitFor("music and two loops playing", () => (dmSocket.state?.playing?.music?.run === runId && Object.keys(dmSocket.state.playing.loops ?? {}).length === lib.loops.length ? true : null));
          // At 100% the chip has room from 700 px. On an upright phone the speaker beside it takes its room, since a phone's chip leaves before the gaps tighten (docs/design/design-v1-volume.md 3), and at 130% a bar holding the room's fight may give it way into the DM menu, as at the smallest bars (SL-C, design-v1-qol.md 4, The give-way, step 6).
          const shown = at.scale === 1 && at.size.width >= 700 ? await shows(chip) : await showsWithin(chip, 5_000);
          if (!shown && at.scale === 1 && at.size.width >= 700) sweep.lines.push(`${sweep.at} qe-now-chip: no Now playing chip while music plays`);
          // With the speaker on the bar, an upright phone at 100% gives the chip to the DM menu, which holds Now playing (D-261108-409).
          if (at.size.width === 390 && at.scale === 1 && (await visible(page.locator("header[data-rvtt-topbar] [data-volume-button]")))) {
            if (shown) sweep.lines.push(`${sweep.at} qe-now-chip: the chip is on the bar of an upright phone at 100% with the speaker`);
            const dmMenu = await openChipMenu(page, "dm", "dm");
            if (!dmMenu || (await chipItem(dmMenu, "nowPlaying").count()) === 0) sweep.lines.push(`${sweep.at} qe-now-chip: the DM menu holds no Now playing while the chip is off the bar`);
            if (dmMenu) await shutChipMenu(page, dmMenu);
          }
          if (shown) {
            await both(sweep, page, "qe-now-chip", chip);
            await both(sweep, page, "qe-now-bar", barRow(page));
          }
          await openNowPlayer(page, chip);
          const player = await nowPlayer(page);
          if (player) await both(sweep, page, shown ? player.screen : "qe-now-menu-sheet", player.root);
          else await sweep.missing(page, "qe-now-popover", "the chip opened no player");
          await shutPlayer(page);
          // Only DM devices play's reminder under the player (docs/design/design-v1-sound-dm-only.md 11).
          await ops.send({ t: "room.update", settings: { soundDmOnly: true } });
          await waitFor("the room keeps Only DM devices play", () => (dmSocket.state?.meta.settings.soundDmOnly === true ? true : null));
          await openNowPlayer(page, chip);
          const reminded = await nowPlayer(page);
          if (reminded) {
            await reminded.root.getByText("Only DM devices play the sound.", { exact: true }).waitFor();
            await both(sweep, page, `${shown ? reminded.screen : "qe-now-menu-sheet"}-dmonly`, reminded.root);
          } else await sweep.missing(page, "qe-now-popover-dmonly", "the chip opened no player with Only DM devices play on");
          await shutPlayer(page);
          await ops.send({ t: "room.update", settings: { soundDmOnly: false } });

          if (shown) {
            await ops.send({ t: "music.pause" });
            await state("paused");
            await both(sweep, page, "qe-now-chip-paused", chip);
          }
          // Background sounds alone: no Pause, the count of sounds, and a player of Background with each Stop.
          await ops.send({ t: "music.stop" });
          if (shown) {
            await state("background");
            await both(sweep, page, "qe-now-chip-background", chip);
          }
          await openNowPlayer(page, chip);
          const loops = await nowPlayer(page);
          if (loops) await both(sweep, page, `${shown ? loops.screen : "qe-now-menu-sheet"}-background`, loops.root);
          else await sweep.missing(page, "qe-now-popover-background", "the chip opened no player for background sounds");
          // Stopped while the player is open, the chip stays as Now playing alone until it closes (5.1).
          if (shown && loops) {
            await ops.send({ t: "sound.stopAll" });
            await state("stopped");
            await both(sweep, page, "qe-now-chip-stopped", chip);
          }
          await shutPlayer(page);
        } finally {
          await ops.send({ t: "room.update", settings: { soundDmOnly: false } }).catch(() => {});
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the Now playing chip or its player out of line");
    withinSnapshotBudget("qe-n");
  });

  /** The speaker's Volume as it opened: the popover under it from 900 px up, else a card or a bottom sheet, whose own box is measured. Null where none opened. */
  async function volumeOpened(page: Page): Promise<{ root: Locator; form: "popover" | "card" | "sheet" } | null> {
    const dialog = page.getByRole("dialog", { name: "Volume", exact: true });
    if (!(await shows(dialog.locator("[data-device-sound]")))) return null;
    if ((await dialog.getAttribute("data-rvtt-popover")) !== null) return { root: dialog, form: "popover" };
    const box = dialogBox(dialog);
    const width = (await box.boundingBox())?.width ?? 0;
    return { root: box, form: width < (page.viewportSize()?.width ?? 0) - 1 ? "card" : "sheet" };
  }

  async function shutVolume(page: Page): Promise<void> {
    const dialog = page.getByRole("dialog", { name: "Volume", exact: true });
    if ((await dialog.count()) === 0) return;
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }

  /**
   * vol-b1's screens at one size (docs/design/design-v1-volume.md 11 and
   * 12): Volume as the speaker opens it there, as it stands and with its
   * mute toggle turned, which holds the pressed fill while muted. Where
   * the speaker left the bar, the DM menu with Volume first under This
   * device, and the sheet that row opens.
   */
  async function volumeScreens(sweep: Sweep, page: Page, who: "dm" | "pat"): Promise<void> {
    const speaker = page.locator("header[data-rvtt-topbar] [data-volume-button]");
    const prefix = who === "pat" ? "vol-pat" : "vol";
    const onBar = await visible(speaker);
    if (onBar) await speaker.click();
    else if (who === "dm") {
      const menu = await openChipMenu(page, "dm", "dm");
      if (!menu) return sweep.missing(page, "vol-dm-menu", "the speaker left the bar and the DM chip opened no menu");
      if ((await menu.locator('[data-chip-item]:not([data-chip-item="redo"])').first().getAttribute("data-chip-item")) !== "volume") sweep.lines.push(`${sweep.at} vol-dm-menu: Volume is not the first row under This device`);
      await both(sweep, page, "vol-dm-menu", menu);
      await chipItem(menu, "volume").click();
    } else return sweep.missing(page, `${prefix}-popover`, "Pat's bar has no speaker");
    const opened = await volumeOpened(page);
    if (!opened) return sweep.missing(page, `${prefix}-popover`, "the speaker opened no Volume");
    const screen = onBar ? `${prefix}-${opened.form}` : "vol-dm-sheet";
    const toggle = opened.root.getByRole("button", { name: "Mute", exact: true });
    const pressed = async () => (await toggle.getAttribute("aria-pressed")) === "true";
    const flip = async () => {
      const was = await pressed();
      await toggle.click();
      await waitFor("the mute toggle turned", async () => ((await pressed()) !== was ? true : null), SHOWS_MS);
    };
    // A player's device not asked yet starts muted: each state is measured under its own name either way, and the stored choice is put back, so a later step's ask still comes.
    const choice = await page.evaluate(() => localStorage.getItem("rvtt.roomSound"));
    try {
      const mutedFirst = await pressed();
      await both(sweep, page, mutedFirst ? `${screen}-muted` : screen, opened.root);
      await flip();
      await both(sweep, page, mutedFirst ? screen : `${screen}-muted`, opened.root);
      await flip();
    } finally {
      await shutVolume(page);
      await page.evaluate((v) => (v === null ? localStorage.removeItem("rvtt.roomSound") : localStorage.setItem("rvtt.roomSound", v)), choice);
    }
  }

  test(`vol-b1. this device's Volume from the top bar's speaker, as the popover from 900 px up, the 700 px card and the phone's sheet, muted and not, and on the DM's 320 x 568 phone at 130% the DM menu with This device first and its sheet, at 1440 x 900, 1280 x 720, 700 x 900, 390 x 844 and 320 x 568 at 100% and 130%, and Pat's at 1440 x 900 and 390 x 844 with Only DM devices play off and on, dark and light, within ${LIMIT_PX} px (docs/design/design-v1-volume.md 11)`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const at of NOW_AT) {
        const sweep = new Sweep(`vol-${atName(at)}`);
        const page = await sizePage(at);
        try {
          await volumeScreens(sweep, page, "dm");
        } finally {
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
      for (const at of FU30_AT.filter((a) => a.scale === 1 && (a.size.width === 1440 || a.size.width === 390))) {
        for (const dmOnly of [false, true]) {
          // A room that never set it reads it as off.
          if ((dmSocket.state?.meta.settings.soundDmOnly === true) !== dmOnly) await ops.send({ t: "room.update", settings: { soundDmOnly: dmOnly } });
          await waitFor(`Only DM devices play ${dmOnly ? "on" : "off"}`, () => ((dmSocket.state?.meta.settings.soundDmOnly === true) === dmOnly ? true : null));
          const sweep = new Sweep(`vol-pat-${atName(at)}${dmOnly ? "-dmonly" : ""}`);
          await openAt(pat, at.size, at.scale, { "rvtt.theme": "dark" });
          try {
            await volumeScreens(sweep, pat, "pat");
          } finally {
            await closeSheets(pat);
            await escapeAll(pat);
          }
          console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
          lines.push(...sweep.lines);
        }
      }
    } finally {
      await ops.send({ t: "room.update", settings: { soundDmOnly: false } }).catch(() => {});
      for (const page of [dm, pat]) if (page && !page.isClosed()) await page.evaluate(() => localStorage.setItem("rvtt.theme", "dark")).catch(() => {});
    }
    assert.deepEqual(lines, [], "this device's Volume, its menu row or its sheet out of line");
    withinSnapshotBudget("vol-b1");
  });
}

/*
 * The QOL pass's roots (docs/design/design-v1-qol.md 4, 7 and 8, as the lanes'
 * reports name them): the top bar's chips and the menus they open in each
 * state, the search's sheet and its ways in, the bar in a fight and at its most
 * crowded, Pat's chip and bar, and the controls the audit put where the DM
 * already looks. The Now playing chip's roots are qe-n, beside the music
 * player's (musicPlayerAlignmentTests).
 */

/** The top bar's own row. Where the turn strip stands as a band under it, the header holds both, so the row is measured apart from it. */
function barRow(page: Page): Locator {
  return page.locator("header[data-rvtt-topbar] > div:first-child");
}

/** The turn band under the row, where the strip stands below the bar: the header's part that holds the DM's Next or a player's End turn, not the row. */
function turnBand(page: Page): Locator {
  return page.locator("header[data-rvtt-topbar] > *:not(:first-child)").filter({ has: page.getByRole("button", { name: /^(Next turn|Start|End turn)$/ }) });
}

function barChip(page: Page, kind: string): Locator {
  return page.locator(`header[data-rvtt-topbar] [data-chip="${kind}"]`);
}

function chipMenuOf(page: Page, mark: "dm" | "blackout" | "you"): Locator {
  return page.locator(`[role="menu"][data-chip-menu="${mark}"]`);
}

function chipItem(menu: Locator, id: string): Locator {
  return menu.locator(`[data-chip-item="${id}"]`);
}

/** A chip's menu, opened by a click on the chip, or null where the chip is not drawn or opened nothing. */
async function openChipMenu(page: Page, kind: string, mark: "dm" | "blackout" | "you"): Promise<Locator | null> {
  const menu = chipMenuOf(page, mark);
  if (await visible(menu)) return menu;
  const chip = barChip(page, kind).first();
  if (!(await visible(chip))) return null;
  await chip.click();
  return (await shows(menu)) ? menu : null;
}

async function shutChipMenu(page: Page, menu: Locator): Promise<void> {
  if ((await menu.count()) === 0) return;
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
}

function releaseHeld(frames: SocketHold): void {
  frames.hold = null;
  for (const send of frames.held.splice(0)) send();
}

/** A dialog's own box: a sheet dialog's element is the scrim over the whole screen, and its card or sheet is its first child. */
function dialogBox(dialog: Locator): Locator {
  return dialog.locator(":scope > *").first();
}

let openFieldId: string | null = null;

/** A scene with fog off and no vision, so moving the players there asks first (vision/moveWarning.ts). Made once for the run. */
async function openFieldScene(): Promise<string> {
  if (openFieldId) return openFieldId;
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Open field", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: false, autoWalls: "floor", blockMovement: true, vision: { on: false, light: "bright" } } });
  openFieldId = id;
  return id;
}

/** The players on their own scene, in sight. */
async function playersHome(): Promise<void> {
  if (dmSocket.state?.meta.view.blackout) await ops.send({ t: "view.blackout", blackout: false });
  if (dmSocket.state?.meta.playerSceneId !== run.sceneId) await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
  await waitFor("the players on their scene, in sight", () => (dmSocket.state?.meta.playerSceneId === run.sceneId && !dmSocket.state.meta.view.blackout ? true : null));
}

/**
 * The search's sheet, opened by Ctrl+K from the map, with `text` typed when
 * given, or null where it did not open. Ctrl+K opens it on a Mac too while
 * no field has focus (shortcuts.ts), so one key serves every runner.
 */
async function openSearch(page: Page, text?: string): Promise<Locator | null> {
  await escapeAll(page);
  await page.keyboard.press("Control+k");
  const sheet = page.locator("[data-search-sheet]");
  if (!(await shows(sheet))) return null;
  if (text !== undefined) await sheet.locator("[data-search-field]").fill(text);
  return sheet;
}

async function shutSearch(page: Page): Promise<void> {
  const sheet = page.locator("[data-search-sheet]");
  if ((await sheet.count()) === 0) return;
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
}

/** The Menu panel's own page, back from any of its pages a step before left it on. */
async function menuHome(page: Page): Promise<Locator> {
  const menu = await openMenu(page);
  const back = page.getByRole("button", { name: /^Back to Menu/ });
  if (await visible(back)) await back.click();
  return menu;
}

/**
 * The DM's top bar and menus at rest on the players' scene (qe-a): the row,
 * the DM chip in its form, Search on the bar, the DM menu, Show a handout…'s
 * dialog, the clock chip and its popover (from 900 px up) or the menu's Time
 * sheet, the search's sheet empty and full, the Panels list's field on a
 * phone, and Members' Your color, whose swatches stand flush (PE1).
 */
async function qolRestScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const wide = layoutWidth(at) >= theme.layout.wideMinWidth;
  await closeSheets(page);
  await escapeAll(page);
  await sweep.measure(page, "qe-bar", barRow(page));
  await sweep.measure(page, "qe-chip-dm", barChip(page, "dm"));
  // Search stands after the chips: its field, its icon where the row is short, and the Panels list's field once even that has no room (design-v1-qol.md 4, The top bar's order). It never leaves a bar 900 px wide.
  const search = page.locator('header[data-rvtt-topbar] [data-search-open="bar"]');
  // With the speaker on the bar, an upright phone at 100% gives Search to the Panels list's field, and the check below holds the field (D-261108-409, docs/design/design-v1-volume.md 3).
  const phoneGivesSearch = at.size.width === 390 && at.scale === 1 && (await visible(page.locator("header[data-rvtt-topbar] [data-volume-button]")));
  if (phoneGivesSearch) {
    if (await visible(search)) sweep.lines.push(`${sweep.at} qe-search-bar: Search is on the bar of an upright phone at 100% with the speaker, not in the Panels field`);
  } else if (await visible(search)) await sweep.measure(page, "qe-search-bar", search);
  else if (wide) sweep.lines.push(`${sweep.at} qe-search-bar: Search is not on the bar`);

  let menu = await openChipMenu(page, "dm", "dm");
  if (!menu) return sweep.missing(page, "qe-dm-menu", "the DM chip opened no menu");
  await sweep.measure(page, "qe-dm-menu", menu);
  await chipItem(menu, "showHandout").click();
  const handout = page.getByRole("dialog", { name: "Show a handout", exact: true });
  if (await shows(handout)) {
    await handout.getByText("Loading the library…").waitFor({ state: "detached" });
    await sweep.measure(page, "qe-handout-dialog", dialogBox(handout));
    await page.keyboard.press("Escape");
    await handout.waitFor({ state: "detached" });
  } else await sweep.missing(page, "qe-handout-dialog", "Show a handout… opened no dialog");

  // The clock: its chip's four steps from 900 px up, else the DM menu's Time, which holds the chip that gave way (C5).
  const clock = barChip(page, "clock");
  if (await visible(clock)) {
    await sweep.measure(page, "qe-chip-clock", clock);
    await clock.click();
    const popover = page.getByRole("dialog", { name: "Time", exact: true }).filter({ has: page.locator("[data-chip-time]") });
    if (await shows(popover)) await sweep.measure(page, "qe-clock-popover", popover);
    else await sweep.missing(page, "qe-clock-popover", "the clock chip opened no steps");
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
  } else {
    if (layoutWidth(at) >= DESK_BAR_PX) sweep.lines.push(`${sweep.at} qe-chip-clock: the clock chip gave way on a bar at rest`);
    menu = await openChipMenu(page, "dm", "dm");
    const time = menu ? chipItem(menu, "time") : null;
    if (menu && time && (await visible(time))) {
      await time.click();
      const steps = page.getByRole("dialog", { name: "Time", exact: true });
      if (await shows(steps.locator("[data-chip-time]"))) await sweep.measure(page, "qe-time-sheet", dialogBox(steps));
      else await sweep.missing(page, "qe-time-sheet", "the DM menu's Time opened no steps");
      await page.keyboard.press("Escape");
      await steps.waitFor({ state: "detached" });
    } else {
      if (menu) await shutChipMenu(page, menu);
      await sweep.missing(page, "qe-time-sheet", "the clock chip is off the bar and the DM menu has no Time");
    }
  }

  // The search, empty with Recent and Suggested, then with many rows (design-v1-qol.md 5, The results).
  const sheet = await openSearch(page);
  if (sheet) {
    await sweep.measure(page, "qe-search-empty", dialogBox(sheet));
    await sheet.locator("[data-search-field]").fill("show");
    await waitFor("the search's rows for show", async () => ((await sheet.locator("[data-search-row]").count()) >= 4 ? true : null), SHOWS_MS);
    await sweep.measure(page, "qe-search-full", dialogBox(sheet));
    await shutSearch(page);
  } else await sweep.missing(page, "qe-search-empty", "Ctrl+K opened no search");

  // Below 900 px the Panels list holds the search's field atop its list (design-v1-qol.md 5, Opening).
  if (!wide) {
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    const region = page.getByRole("region", { name: "Panels" });
    const field = region.locator('[data-search-open="panels"]');
    // The field, then the room over each of the list's headings: the first under the field, the others under a row (QE2-OLD).
    if (await shows(field)) {
      await sweep.measure(page, "qe-panels-search", field);
      await sweep.add(page, "qe-panels-headings", await headingRoomLines(field, region.getByRole("list", { name: "Panels" }), `${sweep.at} qe-panels-headings`, at.scale));
    } else await sweep.missing(page, "qe-panels-search", "the Panels list has no search field");
    await region.getByRole("button", { name: "Close Panels" }).click();
    await region.waitFor({ state: "detached" });
  }

  // Members' Your color: its name and the swatches, which stand flush with the picker's edge (PE1, Swatches flush), and the whole picker down to its help and Done (QE2-OLD).
  const members = await menuHome(page);
  await members.getByRole("button", { name: /^Members/ }).click();
  const change = members.getByRole("button", { name: "Change your color", exact: true });
  await change.click();
  const swatches = members.getByRole("radiogroup", { name: "Your color" });
  if (await shows(swatches)) {
    await swatches.scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-your-color", swatches.locator("xpath=ancestor::div[span[normalize-space()='Your color']][1]"));
    const picker = members.locator(`[id="${await change.getAttribute("aria-controls")}"]`);
    await picker.getByRole("button", { name: "Done", exact: true }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-color-picker", picker);
    await members.getByRole("button", { name: "Done", exact: true }).click();
  } else await sweep.missing(page, "qe-your-color", "Change your color opened no swatches");
  await menuHome(page);
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * The room over each heading of a DM's Panels list, in layout px, from the
 * foot of what stands above it (the search field over the first, else the
 * row before) to the heading's box: one room for every heading. The first
 * had 12 px under the field where the others had 16 under a row (QE2-OLD).
 */
async function headingRoomLines(field: Locator, list: Locator, screen: string, scale: number): Promise<string[]> {
  const box = await field.boundingBox();
  if (!box) return [`${screen}: the search field has no box`];
  const rooms = await list.evaluate((ul, fieldFoot) => {
    type El = { children: ArrayLike<El>; textContent: string | null; querySelector(s: string): El | null; getBoundingClientRect(): { top: number; bottom: number } };
    const found: { words: string; room: number }[] = [];
    let above = fieldFoot;
    for (const li of Array.from((ul as unknown as El).children)) {
      const heading = li.querySelector("[data-section-label]");
      if (heading) found.push({ words: (heading.textContent ?? "").trim(), room: heading.getBoundingClientRect().top - above });
      above = li.getBoundingClientRect().bottom;
    }
    return found;
  }, box.y + box.height);
  if (rooms.length < 3) return [`${screen}: ${rooms.length} headings, a DM's list has three`];
  const layout = rooms.map((r) => ({ ...r, room: Math.round((r.room / scale) * 10) / 10 }));
  const least = Math.min(...layout.map((r) => r.room));
  const most = Math.max(...layout.map((r) => r.room));
  return most - least > LIMIT_PX ? [`${screen}: the room over each heading differs by ${Math.round((most - least) * 10) / 10} px: ${layout.map((r) => `${r.words} ${r.room}`).join(", ")}`] : [];
}

/**
 * Findings of the product's that the QOL pass's roots meet, left to the
 * coordinator and named here so nothing else hides with them: each matches
 * one check of one item, and every line one leaves out is logged. None is
 * known now.
 */
const QOL_KNOWN: { what: string; line: RegExp }[] = [];
const qolKnownOut: string[] = [];

/** Takes the known findings out of what `sweep` gathered since `before`, into qolKnownOut. */
function leaveKnown(sweep: Sweep, before: number): void {
  const fresh = sweep.lines.slice(before);
  const known = fresh.filter((line) => QOL_KNOWN.some((k) => k.line.test(line)));
  qolKnownOut.push(...known);
  for (const line of known) console.log(`left out, a known finding of the product's (QOL_KNOWN): ${line}`);
  sweep.lines.splice(before, fresh.length, ...fresh.filter((line) => !known.includes(line)));
}

/**
 * The DM menu away from the players' scene (qe-b): on the crypt, with Follow
 * me's "only on" note and Map phase, a move held on the wire past its 200 ms
 * ("Moving players…"), a move the server refuses, and on the open field a
 * move that asks first, armed in the menu and in the search's row. Then the
 * blackout: Players see black and its menu where the bar has room, else the
 * crossed eye and the DM menu it opens, End the blackout first. Each size
 * starts where the one before left the DM, on the open field, so it spends
 * two scene changes and its load.
 */
async function qolElsewhereScreens(sweep: Sweep, page: Page, frames: SocketHold, scenes: { crypt: string; field: string }): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await dmOnScene(page, scenes.crypt);
  let menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    if (!/only on /.test(await chipItem(menu, "follow").innerText())) sweep.lines.push(`${sweep.at} qe-dm-menu-elsewhere: Follow me has no "only on" note`);
    await sweep.measure(page, "qe-dm-menu-elsewhere", menu);
    const move = chipItem(menu, "movePlayers");
    frames.hold = /"room\.setPlayerScene"/;
    try {
      await move.click();
      if (await showsWithin(move.getByText("Moving players…"), 5_000)) {
        // The spinner is measured still, as reduced motion draws it: turning, its box grows and shrinks with each frame.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await sweep.measure(page, "qe-dm-menu-waiting", menu);
        await page.emulateMedia({ reducedMotion: null });
      } else await sweep.missing(page, "qe-dm-menu-waiting", "a held move never said Moving players…");
    } finally {
      releaseHeld(frames);
    }
    await waitFor("the players on the crypt", () => (dmSocket.state?.meta.playerSceneId === scenes.crypt ? true : null));
    await menu.waitFor({ state: "detached" });
    await playersHome();
  } else await sweep.missing(page, "qe-dm-menu-elsewhere", "the DM chip opened no menu on the crypt");

  menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    // A scene id the server has never had makes it refuse the move, so the item says why in its place.
    const nowhere = uuidv7();
    frames.spoil = (frame) => (frame.includes('"room.setPlayerScene"') ? frame.split(scenes.crypt).join(nowhere) : frame);
    try {
      const move = chipItem(menu, "movePlayers");
      await move.click();
      if (await shows(menu.getByText(/^Players not moved\./).first())) await sweep.measure(page, "qe-dm-menu-refused", menu);
      else await sweep.missing(page, "qe-dm-menu-refused", "a refused move said nothing in its item");
    } finally {
      frames.spoil = null;
    }
    await shutChipMenu(page, menu);
  }

  await dmOnScene(page, scenes.field);
  menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    await chipItem(menu, "movePlayers").click();
    if (await shows(chipItem(menu, "movePlayers:anyway"))) await sweep.measure(page, "qe-dm-menu-armed", menu);
    else await sweep.missing(page, "qe-dm-menu-armed", "a move to a scene with fog off did not ask");
    await shutChipMenu(page, menu);
  }
  // The same ask in the search's row: the first Enter arms it with the warning under it, and nothing is sent (design-v1-qol.md 5, Acting).
  const sheet = await openSearch(page, "move players here");
  if (sheet) {
    const row = sheet.locator('[data-search-row="item:movePlayers"]');
    if (await shows(row)) {
      await row.click();
      if (await shows(sheet.getByText("Fog is off here, so players will see the whole scene.").first())) await sweep.measure(page, "qe-search-warning", dialogBox(sheet));
      else await sweep.missing(page, "qe-search-warning", "the row's move did not ask");
    } else await sweep.missing(page, "qe-search-warning", "no Move players here row");
    await shutSearch(page);
  } else await sweep.missing(page, "qe-search-warning", "Ctrl+K opened no search");
  if (dmSocket.state?.meta.playerSceneId !== run.sceneId) sweep.lines.push(`${sweep.at} qe-dm-menu-armed: an armed move sent the players away`);

  await ops.send({ t: "view.blackout", blackout: true });
  try {
    const black = barChip(page, "blackout");
    const eye = page.locator('header[data-rvtt-topbar] [data-chip="dm"][data-chip-form="eye"]');
    await waitFor("Players see black or the crossed eye", async () => ((await visible(black)) || (await visible(eye)) ? true : null), SHOWS_MS).catch(() => null);
    if (await visible(black)) {
      await sweep.measure(page, "qe-chip-blackout", black);
      const own = await openChipMenu(page, "blackout", "blackout");
      if (own) {
        await sweep.measure(page, "qe-blackout-menu", own);
        await shutChipMenu(page, own);
      } else await sweep.missing(page, "qe-blackout-menu", "Players see black opened no menu");
    } else if (await visible(eye)) {
      await sweep.measure(page, "qe-chip-eye", eye);
      const own = await openChipMenu(page, "dm", "dm");
      if (own) {
        await sweep.measure(page, "qe-dm-menu-blackout", own);
        await shutChipMenu(page, own);
      } else await sweep.missing(page, "qe-dm-menu-blackout", "the crossed eye opened no menu");
    } else sweep.lines.push(`${sweep.at} qe-chip-blackout: a blackout shows neither Players see black nor the crossed eye`);
    await sweep.measure(page, "qe-bar-blackout", barRow(page));
  } finally {
    await ops.send({ t: "view.blackout", blackout: false });
  }
}

/** The bar in a fight on Thorn's turn (qe-c): the row with the turn chip's next faces and the DM's Next where the strip is in the row, else the band with Next at its end. */
async function qolFightScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const next = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
  if (!(await shows(next))) return sweep.missing(page, "qe-next", "a fight showed the DM no Next");
  await sweep.measure(page, "qe-next", next);
  const band = turnBand(page);
  if (await visible(band)) await sweep.measure(page, "qe-band", band);
  else {
    await sweep.measure(page, "qe-bar-fight", barRow(page));
    // Four in the fight leave three next faces, which a 1440 px bar at 100% has room for (design-v1-qol.md 4, The give-way).
    if (at.size.width === 1440 && at.scale === 1 && !(await visible(page.locator("header[data-rvtt-topbar] [data-turn-faces]")))) sweep.lines.push(`${sweep.at} qe-bar-fight: the turn chip shows no next faces at 1440 px`);
  }
  if (bandOnlyLayout(at) && !(await visible(band))) sweep.lines.push(`${sweep.at} qe-band: a phone's fight has no band with Next`);
}

/**
 * The words a box cuts: a text that an ellipsis shortens, or one that lies
 * past the edge of an ancestor that clips across. The alignment sweep
 * measures positions, which a cut word keeps, so a band that reads
 * "Your t…" needs this check beside it (LP32-POLISH e).
 */
async function cutWords(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    type Box = { left: number; right: number };
    type El = { children: { length: number }; textContent: string | null; scrollWidth: number; clientWidth: number; parentElement: El | null; getBoundingClientRect(): Box; querySelectorAll(s: string): ArrayLike<El> };
    const g = globalThis as unknown as { getComputedStyle(e: El): { textOverflow: string; overflowX: string } };
    const top = root as unknown as El;
    const cut: string[] = [];
    for (const el of Array.from(top.querySelectorAll("*"))) {
      if (el.children.length > 0 || !(el.textContent ?? "").trim()) continue;
      if (g.getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) cut.push(`${el.textContent} (ellipsis)`);
      const box = el.getBoundingClientRect();
      for (let up = el.parentElement; up && up !== top.parentElement; up = up.parentElement) {
        const x = g.getComputedStyle(up).overflowX;
        if (x !== "hidden" && x !== "clip") continue;
        const edge = up.getBoundingClientRect();
        if (box.right > edge.right + 1 || box.left < edge.left - 1) cut.push(`${el.textContent} (past its box)`);
        break;
      }
    }
    return cut;
  });
}

/** Waits out a turn notice's flare, a pill that stands in the row for TURN_NOTICE_MS and is not this sweep's (see the qe-d step). */
async function afterFlare(page: Page): Promise<void> {
  await waitFor("the turn notice's flare to settle", async () => ((await page.locator("header[data-rvtt-topbar] .rvtt-turn-notice").count()) === 0 ? true : null), SHOWS_MS);
}

/**
 * Pat's page on his turn (qe-d): his bar's row with his chip, the You menu,
 * the X-card's sheet, the search's sheet as a player has it, and his bar as
 * Find my token opens it, with End turn at its right end on a phone and in
 * the expanded bar (audit Q5 and Q6).
 */
async function qolPatScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await afterFlare(page);
  await sweep.measure(page, "qe-pat-bar", barRow(page));
  const band = turnBand(page);
  if (await visible(band)) {
    await sweep.measure(page, "qe-pat-band", band);
    for (const words of await cutWords(band)) sweep.lines.push(`${sweep.at} qe-pat-band: ${words} is cut on his own turn`);
  }
  await sweep.measure(page, "qe-chip-you", barChip(page, "you"));
  const menu = await openChipMenu(page, "you", "you");
  if (menu) {
    await sweep.measure(page, "qe-you-menu", menu);
    await chipItem(menu, "xcard").click();
    const card = page.getByRole("dialog", { name: "X-card", exact: true });
    if (await shows(card)) await sweep.measure(page, "qe-xcard", dialogBox(card));
    else await sweep.missing(page, "qe-xcard", "the You menu's X-card opened nothing");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
  } else await sweep.missing(page, "qe-you-menu", "Pat's chip opened no menu");

  const sheet = await openSearch(page);
  if (sheet) {
    await sweep.measure(page, "qe-pat-search", dialogBox(sheet));
    await shutSearch(page);
  } else await sweep.missing(page, "qe-pat-search", "Ctrl+K opened no search for Pat");

  await page.getByRole("button", { name: "Find my token", exact: true }).first().click();
  const bar = page.getByRole("dialog", { name: "Thorn actions" });
  if (!(await shows(bar))) return sweep.missing(page, "qe-pat-find", "Find my token opened no bar for Thorn");
  await sweep.measure(page, "qe-pat-find", bar);
  // An upright phone's strip holds End turn: in its quick row where it fits, else in its play row (endTurnInBar), where 320 x 568 at 130% and a 390 px phone at 150% have it (D-261221-006).
  if (uprightLayout(at)) {
    const expands = (await bar.getAttribute("data-bar-state")) === "rest" && (await bar.getByRole("button", { name: "Expand", exact: true }).count()) > 0;
    const found = await endTurnInBar(bar, { restore: true });
    console.log(`${sweep.at} qe-pat-find: End turn in ${found.place ?? "neither row"}`);
    if (found.place === null) sweep.lines.push(`${sweep.at} qe-pat-find: Thorn's own bar has no End turn on his turn`);
    else if (!found.reached) sweep.lines.push(`${sweep.at} qe-pat-find: Thorn's End turn in ${found.place} takes no tap once scrolled into view`);
    if (expands) {
      await expandBar(bar);
      await sweep.measure(page, "qe-pat-bar-expanded", bar);
      const opened = await endTurnInBar(bar);
      console.log(`${sweep.at} qe-pat-bar-expanded: End turn in ${opened.place ?? "neither row"}`);
      if (opened.place === null) sweep.lines.push(`${sweep.at} qe-pat-bar-expanded: the expanded bar has no End turn on his turn`);
      else if (!opened.reached) sweep.lines.push(`${sweep.at} qe-pat-bar-expanded: the expanded bar's End turn takes no tap once scrolled into view`);
    }
  }
  await closeBar(bar);
}

/**
 * A DM session of its own (newDmSession) with its page open at the desk,
 * so the DM's copy of the room is the new page's before a step reads it:
 * the page newDmSession closed hears nothing more.
 */
async function freshDm(): Promise<void> {
  await newDmSession();
  const desk = SIZES.find((s) => s.width === 1440)!;
  const page = await dmPageFor(desk);
  await openAt(page, desk, 1);
  await waitFor("the DM's snapshot", () => dmSocket.state);
}

/**
 * How far the row's parts are laid out past either side of the row, in
 * screen px, by their margin boxes: the last button's 44 px target reaches
 * 8 px past the row by design, into the bar's padding, by a margin that
 * takes those px back (RoomChrome.tsx FitButton), so the row's scroll
 * width always runs over its client width there. A part whose margin box
 * runs past is the bar out of room.
 */
async function rowOverrun(row: Locator, scale: number): Promise<{ px: number; what: string }> {
  return row.evaluate((el, scale) => {
    type Box = { left: number; right: number; width: number; height: number };
    type Node = { getBoundingClientRect(): Box; children: ArrayLike<Node>; textContent: string | null; tagName: string; getAttribute(n: string): string | null; ownerDocument: { defaultView: { getComputedStyle(n: Node): { position: string; visibility: string; display: string; marginLeft: string; marginRight: string } } } };
    const node = el as unknown as Node;
    const view = node.ownerDocument.defaultView;
    const box = node.getBoundingClientRect();
    let most = { px: 0, what: "" };
    for (const part of Array.from(node.children)) {
      const cs = view.getComputedStyle(part);
      const r = part.getBoundingClientRect();
      // Laid out apart or not drawn: a live region placed out of sight is no part of the row.
      if (cs.position === "absolute" || cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none" || r.width < 1.5 || r.height < 1.5) continue;
      const past = Math.max(box.left - (r.left - parseFloat(cs.marginLeft) * scale), r.right + parseFloat(cs.marginRight) * scale - box.right);
      if (past > most.px) most = { px: Math.round(past * 10) / 10, what: `${part.tagName.toLowerCase()} "${(part.getAttribute("aria-label") ?? part.textContent ?? "").trim().slice(0, 40)}"` };
    }
    return most;
  }, scale);
}

/** design-v1-qol.md 4's worst case: 900 x 900 at 100% and 1170 x 900 at 130%, both a 540 layout px bar wide enough to keep the wide row. */
const QOL_WORST: { size: Size; scale: number }[] = [
  { size: { name: "900x900", width: 900, height: 900, touch: false }, scale: 1 },
  { size: { name: "1170x900", width: 1170, height: 900, touch: false }, scale: 1.3 },
];

export function qolBarTests(): void {
  test(`qe-a. the DM's top bar at rest: the row, the DM chip, Search on the bar, the DM menu, Show a handout…'s dialog, the clock chip and its steps or the menu's Time, the search empty and full, the Panels list's field and Members' Your color, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await ops.endFight();
    await playersHome();
    await ops.send({ t: "clock.start", id: uuidv7(), at: 20 * 3_600, shown: true, calendar: { kind: "days" } });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await qolRestScreens(sweep, page, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "clock.stop" }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the DM's top bar, its menu or the search out of line");
    withinSnapshotBudget("qe-a");
  });

  test(`qe-b. the DM menu on another scene with Follow me's note, a move waiting, refused and asking first, the search's row asking, and the blackout's chip and menu or the crossed eye, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const scenes = { crypt: await cryptScene(), field: await openFieldScene() };
    await playersHome();
    const lines: string[] = [];
    try {
      // A session for the phones and one for the desk: each size spends its load and two scene changes.
      for (const group of [FU30_AT.filter((at) => at.size.touch), FU30_AT.filter((at) => !at.size.touch)]) {
        await newDmSession();
        for (const at of group) {
          const sweep = new Sweep(`qe-${atName(at)}`);
          const page = await dmPageFor(at.size);
          page.setDefaultTimeout(10_000);
          const frames = await heldFrames(page);
          await openAt(page, at.size, at.scale);
          await waitFor("the DM's snapshot", () => dmSocket.state);
          try {
            await qolElsewhereScreens(sweep, page, frames, scenes);
          } finally {
            releaseHeld(frames);
            frames.spoil = null;
            await playersHome();
          }
          console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
          lines.push(...sweep.lines);
        }
        withinSnapshotBudget("qe-b");
      }
    } finally {
      await playersHome();
      if (dm && !dm.isClosed()) await dmOnScene(dm, run.sceneId).catch(() => {});
    }
    assert.deepEqual(lines, [], "the DM menu elsewhere, a move's states or the blackout out of line");
  });

  test(`qe-c. the DM's bar in a fight on Thorn's turn: the turn chip with its next faces and Next in the row, or the band with Next at its end, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await playersHome();
    await restartFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`qe-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dmOnScene(page, run.sceneId);
      await closeSheets(page);
      await escapeAll(page);
      await qolFightScreens(sweep, page, at);
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the DM's bar or band in a fight out of line");
    withinSnapshotBudget("qe-c");
  });

  test(`qe-d. Pat's page on his turn: his bar's row and chip, the You menu, the X-card's sheet, his search, and Thorn's bar from Find my token with End turn at its end on a phone and in the expanded bar, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await restartFight();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-pat-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await qolPatScreens(sweep, pat, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
    }
    assert.deepEqual(lines, [], "Pat's bar, his menu or his token's bar out of line");
  });

  test(`qe-e. the bar at its most crowded, design-v1-qol.md 4's worst case at 900 x 900 and 1170 x 900 at 130%: for the DM a fight on the long-named boss's turn with its timer run over, a blackout, two map phases, the clock and music, and for Pat his own turn with its timer run over, within ${LIMIT_PX} px`, async () => {
    const crypt = await cryptScene();
    const lib = await soundsReady();
    await freshDm();
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 20 * 3_600, shown: true, calendar: { kind: "days" } });
      await ops.send({ t: "music.play", run: uuidv7(), playlistId: lib.playlist, order: lib.music, index: 0, repeat: "all", fade: 5 });
      await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
      await fightSeen(await restartFight());
      const boss = await waitFor("the boss's row in the fight", () => (dmSocket.state?.encounter?.activeEntryId ? dmSocket.state.encounter.entries.find((e) => e.tokenId === run.ids.boss)?.id ?? null : null));
      await turnTo(boss);
      await ops.send({ t: "view.blackout", blackout: true });
      for (const at of QOL_WORST) {
        const sweep = new Sweep(`qe-worst-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, crypt);
        // The timer runs over two seconds into the turn, and the bar steps again for its short form (design-v1-qol.md 4, The give-way, step 12).
        await page.locator('header[data-rvtt-topbar] [role="timer"]').filter({ hasText: /^\+/ }).first().waitFor({ timeout: 10_000 }).catch(() => {});
        await page.waitForTimeout(500);
        await sweep.measure(page, "qe-worst-dm", barRow(page));
        const overflow = await rowOverrun(barRow(page), at.scale);
        if (overflow.px > LIMIT_PX) sweep.lines.push(`${sweep.at} qe-worst-dm: ${overflow.what} runs ${overflow.px} px past the row's edge`);
        lines.push(...sweep.lines);
      }
      await ops.send({ t: "view.blackout", blackout: false });
      await ops.send({ t: "music.stop" });
      await restartFight();
      for (const at of QOL_WORST) {
        const sweep = new Sweep(`qe-worst-pat-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await pat.locator('header[data-rvtt-topbar] [role="timer"]').filter({ hasText: /^\+/ }).first().waitFor({ timeout: 10_000 }).catch(() => {});
        await afterFlare(pat);
        await sweep.measure(pat, "qe-worst-pat", barRow(pat));
        const overflow = await rowOverrun(barRow(pat), at.scale);
        if (overflow.px > LIMIT_PX) sweep.lines.push(`${sweep.at} qe-worst-pat: ${overflow.what} runs ${overflow.px} px past the row's edge`);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } }).catch(() => {});
      await ops.send({ t: "view.blackout", blackout: false }).catch(() => {});
      await ops.send({ t: "sound.stopAll" }).catch(() => {});
      await ops.send({ t: "clock.stop" }).catch(() => {});
      if (dm && !dm.isClosed()) await dmOnScene(dm, run.sceneId).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "the crowded bar out of line or past its box");
    withinSnapshotBudget("qe-e");
  });
}

type QolWarrior = { id: string; readonly at: { readonly x: number; readonly y: number } };
/** Two of the SRD's Goblin Warriors beside Thorn, for the turn card's attacks, Apply to, All of a kind and the group save (audit Q1, Q2, Q7, Q8). They read the numbers the table gives them (dmName). Each test that puts them on the map gives them new ids first, since a room takes an id once. */
const QOL_WARRIORS: readonly [QolWarrior, QolWarrior] = [
  { id: uuidv7(), at: { x: 8, y: 6 } },
  { id: uuidv7(), at: { x: 9, y: 5 } },
];

/** Three handout pictures for Handouts' Recent, uploaded once for the run: Recent keeps one entry for each picture. */
let qolHandouts: [string, string, string] | null = null;

async function qolHandoutPictures(): Promise<[string, string, string]> {
  if (qolHandouts) return qolHandouts;
  const upload = async (rgb: [number, number, number]) => {
    const data = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `the handout upload answered ${res.status()}`);
    return ((await res.json()) as { id: string }).id;
  };
  qolHandouts = [await upload([120, 90, 60]), await upload([60, 90, 120]), await upload([90, 120, 60])];
  return qolHandouts;
}

/** What this device remembers as the DM's recent picks: three save DCs, three conditions and three handouts, one to Pat alone and two to everyone. */
function qolStore(pictures: [string, string, string]): Record<string, string> {
  return {
    [`rvtt.saveDcs.${run.roomId}`]: JSON.stringify([13, 15, 17]),
    "rvtt.recentConditions": JSON.stringify(["prone", "poisoned", "frightened"]),
    [`rvtt.handoutsRecent.${run.roomId}`]: JSON.stringify([
      { kind: "image", assetId: pictures[0], title: "The map of the Sunless Citadel's lower halls", to: [run.patId], at: 2 },
      { kind: "image", assetId: pictures[1], title: "Belak's letter", to: "all", at: 1 },
      // A short title beside long ones, which once put its button on the title's line and made its row shorter (LP32-POLISH b).
      { kind: "image", assetId: pictures[2], title: "Map", to: "all", at: 0 },
    ]),
  };
}

/**
 * The audit's surfaces on the DM's page (qe-f), in a fight on Goblin Warrior
 * 1's turn: the turn card's attacks with their results and Apply to, the
 * Dice panel's newest roll with its chips, Pat's damage toast with its
 * chips (whole where its one row hides them), the warrior's bar with All of
 * a kind and Conditions' Recent row, the token panel's picker with Recent,
 * the group bar's Save, its group save with Recent DCs and the ask to
 * replace a rolled page, Request a roll's Recent DCs, Handouts' Recent, the
 * Tab row (a computer's, at every size), and Start a fight with Roll monsters' Initiative.
 */
async function qolAuditScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const wide = at.size.width / at.scale >= 900;
  const [w1, w2] = QOL_WARRIORS;
  await closeSheets(page);
  await escapeAll(page);

  // The turn card: folded to its row under 600 px, opened by Show (audit Q1).
  let card = await alertCard(page, `${dmName(w1.id)}'s turn`);
  if (card && (await card.getAttribute("data-turn-folded")) !== null) {
    await card.getByRole("button", { name: `Show ${dmName(w1.id)}'s turn` }).click();
    card = await alertCard(page, `${dmName(w1.id)}'s turn`);
  }
  if (card) {
    const attacks = card.locator("[data-card-attacks]");
    if (await shows(attacks)) {
      if ((await card.locator("[data-apply-to]").count()) === 0) {
        await attacks.getByRole("button", { name: "Attack, Scimitar", exact: true }).click();
        await attacks.getByRole("button", { name: /^Damage, Scimitar/ }).click();
      }
      await card.locator("[data-card-result]").first().waitFor();
      await card.locator("[data-apply-to]").first().waitFor();
      await sweep.measure(page, "qe-card-attacks", card);
    } else await sweep.missing(page, "qe-card-attacks", "the warrior's turn card lists no attacks");
    const collapse = card.getByRole("button", { name: `Collapse ${dmName(w1.id)}'s turn` });
    if (await visible(collapse)) await collapse.click();
  } else await sweep.missing(page, "qe-card-attacks", "the warrior's turn showed no turn card");
  await escapeAll(page);

  // The Dice panel's newest roll: a formula with the warrior selected offers the selection (audit Q2).
  if (await clearAt(page, { x: w2.at.x + 0.5, y: w2.at.y + 0.5 })) {
    const bar = await selectToken(page, dmName(w2.id), w2.at);
    if (bar) {
      const dice = await openDice(page);
      const field = dice.getByLabel("Dice formula", { exact: true });
      await field.fill("2d6");
      await field.press("Enter");
      const last = dice.locator("[data-dice-last]");
      // The whole box with the chips at its foot, which keeps its line and chips in its middle (Roller.tsx LastResult).
      if (await shows(last.locator("[data-apply-to]"))) await sweep.measure(page, "qe-dice-last", last);
      else await sweep.missing(page, "qe-dice-last", "a roll with the warrior selected offered no chips");
      await closeSheets(page);
      await escapeAll(page);
    } else await sweep.missing(page, "qe-dice-last", "a tap on the second warrior opened no bar");
  } else await sweep.missing(page, "qe-dice-last", "the second warrior's cell is under the page's chrome");

  // Pat's damage roll toasts on the DM's page while Dice is not on screen, with chips for Thorn's enemies (audit Q2).
  if (wide) await openPanel(page, "Initiative");
  await dismissToasts(page);
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d8+3", label: "Longsword damage", creature: { tokenId: run.ids.thorn } }] });
  const toast = page.locator("[data-toast]").filter({ hasText: /^Pat rolled \d+/ }).filter({ visible: true });
  if (await shows(toast.first())) {
    const sends = toast.first().locator("[data-toast-sends]");
    if (await visible(sends)) await sweep.measure(page, "qe-toast-apply", toast.first());
    else {
      // Where the toast stands as one row its chips are hidden, and a tap on its words shows it whole (L1).
      await sweep.measure(page, "qe-toast-apply-row", toast.first());
      await toast.first().getByRole("button", { name: /^Pat rolled/ }).click();
      const whole = page.locator('[data-toast-form="whole"]');
      if (await shows(whole.locator("[data-toast-sends]"))) await sweep.measure(page, "qe-toast-apply", whole);
      else await sweep.missing(page, "qe-toast-apply", "a tap on the toast's row showed no chips");
    }
  } else await sweep.missing(page, "qe-toast-apply", "Pat's damage roll toasted nothing on the DM's page");
  await dismissToasts(page);
  await closeSheets(page);
  await escapeAll(page);

  // The warrior's bar: All of a kind and Conditions with Recent first (audit Q7, Q13), then the token panel's picker.
  if (await clearAt(page, { x: w1.at.x + 0.5, y: w1.at.y + 0.5 })) {
    const bar = await selectToken(page, dmName(w1.id), w1.at);
    if (bar) {
      const all = await barControl(bar, "All 2 Goblin Warriors");
      if (await visible(all)) await sweep.measure(page, "qe-bar-all-of-kind", bar);
      else sweep.lines.push(`${sweep.at} qe-bar-all-of-kind: the warrior's bar has no All 2 Goblin Warriors`);
      const conditions = await barControl(bar, "Conditions");
      await conditions.click();
      const recent = bar.getByRole("group", { name: "Recent", exact: true });
      // The Recent row alone: the Statuses grid under it is older than it and not its.
      if (await shows(recent)) await sweep.measure(page, "qe-bar-conditions", recent);
      else await sweep.missing(page, "qe-bar-conditions", "the bar's Conditions have no Recent row");
      // The Statuses grid on its own, where a two-word name wraps to a second line (QE2-OLD).
      const statuses = bar.getByRole("group", { name: "Other statuses", exact: true });
      await statuses.scrollIntoViewIfNeeded().catch(() => {});
      await sweep.measure(page, "qe-bar-statuses", statuses);
      await conditions.click();
      // The Token panel's picker opens with the same Recent row: the list is this device's, not the bar's (L2).
      const details = await barControl(bar, "Details");
      if (await visible(details)) {
        await details.click();
        const token = page.locator('dialog[data-rvtt-sheet][aria-label="Token"]').or(page.getByRole("tabpanel", { name: sideTabName("Token") }));
        await token.first().waitFor();
        await token.first().getByRole("button", { name: "Add a condition", exact: true }).first().click();
        const picked = token.first().getByRole("group", { name: "Recent", exact: true });
        if (await shows(picked)) {
          await picked.scrollIntoViewIfNeeded();
          await sweep.measure(page, "qe-panel-conditions", picked);
        } else await sweep.missing(page, "qe-panel-conditions", "the Token panel's picker has no Recent row");
        await token.first().getByRole("button", { name: "Close", exact: true }).first().click();
        await closeSheets(page);
        await escapeAll(page);
      } else await sweep.missing(page, "qe-panel-conditions", "the warrior's bar has no Details");
      if (!(await visible(bar))) {
        if (!(await selectToken(page, dmName(w1.id), w1.at))) sweep.lines.push(`${sweep.at} qe-group-bar: the warrior's bar did not open again`);
      }
      if (await visible(bar)) await barControl(bar, "All 2 Goblin Warriors");
      if (await visible(all)) {
        await all.click();
        const group = page.locator('[role="dialog"][data-bar-mode]');
        await group.getByText("2 selected").waitFor();
        await sweep.measure(page, "qe-group-bar", group);
        await qolGroupSave(sweep, page, group);
        const clear = group.getByRole("button", { name: "Deselect all", exact: true });
        if (await visible(clear)) await clear.click();
      }
    } else await sweep.missing(page, "qe-bar-all-of-kind", "a tap on the first warrior opened no bar");
  } else await sweep.missing(page, "qe-bar-all-of-kind", "the first warrior's cell is under the page's chrome");
  await closeSheets(page);
  await escapeAll(page);

  // Request a roll for a save: the DCs this device sent last, under Recent (audit Q9).
  const askButton = page.getByRole("button", { name: "Ask the party" }).filter({ visible: true });
  if (!(await visible(askButton))) {
    const party = await openPanel(page, "Party").catch(() => null);
    if (!party) sweep.lines.push(`${sweep.at} qe-request-dcs: no Ask the party and no Party panel`);
  }
  if (await visible(askButton)) {
    await askButton.first().click();
    const ask = page.getByRole("dialog", { name: "Request a roll" });
    await ask.waitFor();
    await ask.getByRole("radiogroup", { name: "Saving throw" }).getByRole("radio", { name: "Wisdom" }).click();
    if (await shows(ask.getByRole("group", { name: "Recent DCs", exact: true }))) await sweep.measure(page, "qe-request-dcs", ask);
    else await sweep.missing(page, "qe-request-dcs", "a save's DC has no Recent DCs");
    await page.keyboard.press("Escape");
    await ask.waitFor({ state: "detached" });
  }
  await closeSheets(page);
  await escapeAll(page);

  // Recent handouts: the button under the title where the row is short (audit Q11).
  const dmPanel = await openDmPanel(page, "DM");
  const recentList = dmPanel.getByRole("list", { name: "Recent handouts" });
  if (await shows(recentList)) {
    await recentList.scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-recent-handouts", recentList.locator("xpath=ancestor::section[1]"));
  } else await sweep.missing(page, "qe-recent-handouts", "the DM panel lists no recent handouts");
  // A picked image: View and Change stay one group beside the thumbnail, or go down together (LP32-POLISH a).
  await dmPanel.getByRole("button", { name: "Show a handout…", exact: true }).click();
  const showForm = page.getByRole("dialog", { name: "Show a handout", exact: true });
  const tile = showForm.getByRole("button", { name: "Use this image" }).first();
  if (await shows(tile)) {
    await tile.click();
    await showForm.getByRole("button", { name: "Change…", exact: true }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-handout-picked", dialogBox(showForm));
    await showForm.getByRole("button", { name: "Change…", exact: true }).click();
    await showForm.getByRole("button", { name: "Cancel", exact: true }).click();
  } else await sweep.missing(page, "qe-handout-picked", "the library offered no image to pick");
  await closeSheets(page);
  await escapeAll(page);

  // This device's Tab row, on every window a smaller interface size gives the side panel (audit Q10), so a computer's at 200% too, with its line.
  if (tabRowOffered(at.size.width)) {
    const menu = await menuHome(page);
    await menu.getByRole("button", { name: /^This device/ }).click();
    const tabRow = foldLine(menu, "Tab row");
    if (await shows(tabRow)) {
      await openGroup(menu, "Tab row");
      await tabRow.scrollIntoViewIfNeeded();
      await sweep.measure(page, "qe-tab-row", foldPart(menu, "Tab row"));
    } else sweep.lines.push(`${sweep.at} qe-tab-row: This device has no Tab row on a computer`);
    await menuHome(page);
    await closeSheets(page);
    await escapeAll(page);
  }
}

/** Discards the group save open in `host`, if one is: at once while it holds no rolls, else by the step its "Discard…" opens. */
async function discardSave(host: Locator): Promise<void> {
  const opens = host.getByRole("button", { name: "Discard…", exact: true }).first();
  const deed = host.getByRole("button", { name: "Discard", exact: true }).first();
  if (await visible(opens)) {
    await opens.click();
    await deed.waitFor();
    await pressSettled();
  }
  if (await visible(deed)) await deed.click();
}

/** The group save the group bar's Save opens, with Recent DCs, then the bar's ask before it replaces that page once it holds rolls (audit Q8, L2). */
async function qolGroupSave(sweep: Sweep, page: Page, group: Locator): Promise<void> {
  await group.getByRole("button", { name: "Save", exact: true }).click();
  // A phone's Dice sheet, or the side panel's Dice pane, which a computer's group save takes under its own title.
  const host = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').or(page.locator('[data-pane-panel="dice"]')).filter({ visible: true }).first();
  if (!(await shows(host.getByText("Dexterity save for 2").first()))) return sweep.missing(page, "qe-group-save-dcs", "Save opened no group save for the two");
  if (await shows(host.getByRole("group", { name: "Recent DCs", exact: true }))) {
    const before = sweep.lines.length;
    await sweep.measure(page, "qe-group-save-dcs", host);
    leaveKnown(sweep, before);
  } else await sweep.missing(page, "qe-group-save-dcs", "the group save's DC has no Recent DCs");
  await host.getByRole("group", { name: "Recent DCs", exact: true }).getByRole("button", { name: "DC 15", exact: true }).click();
  await host.getByRole("button", { name: /^Roll 2 saves/ }).first().click();
  await host.getByRole("button", { name: "Discard…", exact: true }).first().waitFor();
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (await visible(sheet)) {
    await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
  }
  if (!(await visible(group))) return sweep.missing(page, "qe-group-replace", "the group bar left with the Dice sheet");
  await group.getByRole("button", { name: "Save", exact: true }).click();
  const replace = group.getByRole("group", { name: "Discard the Dexterity save for 2?" });
  if (await shows(replace)) {
    const before = sweep.lines.length;
    await sweep.measure(page, "qe-group-replace", group);
    leaveKnown(sweep, before);
    await pressSettled();
    await replace.getByRole("button", { name: "Discard", exact: true }).click();
  } else await sweep.missing(page, "qe-group-replace", "Save over a rolled page did not ask");
  // The fresh page goes as the trap sweep's does, by its Discard.
  const fresh = host.getByRole("button", { name: "Discard", exact: true }).first();
  if (await showsWithin(fresh, 3_000)) await fresh.click();
  if (await visible(sheet)) {
    await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
  }
}

/** Thorn's two weapons, so his turn card lists two attacks whose damage rows each show a result with Fill chips (as playerphone.e2e.ts LP32-B-CARD-1 does). */
const FU52_WEAPONS = {
  abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
  saves: [],
  skills: {},
  adjust: {},
  defenses: {},
  rolls: [
    { id: "r-longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] },
    { id: "r-handaxe", name: "Handaxe", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", type: "slashing", mod: true }] },
  ],
};

/**
 * Pat's own turn card with results and Fill chips, and the bar a Fill opened
 * (LP32-POLISH e, f, g and j): at the phone sizes at 100% and 130% he opens
 * the card, rolls both weapons' damage, and the newest result and its chips
 * stand whole where a tap lands, not under the card's fold.
 */
export function fu52Tests(): void {
  test(`fu52-values. Type several values in the Initiative panel, its rows with a portrait, Split, the sign and the box, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    const twins = [uuidv7(), uuidv7()];
    for (const [i, id] of twins.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", x: 8 + i, y: 6, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    try {
      await ops.endFight();
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.ids.thorn, value: 12 }, ...twins.map((id) => ({ id: uuidv7(), tokenId: id, value: 7 }))] });
      for (const at of FU30_AT) {
        const sweep = new Sweep(`fu52-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        const tracker = await openPanel(page, "Initiative");
        await (await trackerFold(tracker, "Initiative values")).getByRole("button", { name: "Type several values" }).click();
        const form = tracker.locator("form").filter({ hasText: "Type each roll as rolled" });
        await form.waitFor();
        await form.scrollIntoViewIfNeeded();
        await sweep.measure(page, "fu52-values", form);
        await form.getByRole("button", { name: "Cancel", exact: true }).click();
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      for (const id of twins) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "Type several values out of line");
  });

  test(`fu52-card. Pat's own turn card with its results and Fill chips, and the bar a Fill opens, at 390 x 844 and 320 x 568 at 100% and 130%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    const warrior = QOL_WARRIORS[0];
    warrior.id = uuidv7();
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 5, stats: FU52_WEAPONS } });
    await ops.send({ t: "token.create", token: { id: warrior.id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", ...warrior.at, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      await restartFight();
      for (const at of FU30_AT.filter((a) => a.size.touch)) {
        const sweep = new Sweep(`fu52-card-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await afterFlare(pat);
        const card = pat.locator('[data-alert="turn"]');
        const show = card.getByRole("button", { name: "Show Thorn's turn" });
        if (await showsWithin(show, 3_000)) await show.tap();
        const attacks = card.getByRole("group", { name: "Thorn's attacks" });
        for (const weapon of ["Handaxe", "Longsword"]) {
          const before = (dmSocket.state?.log ?? []).length;
          await attacks.getByRole("button", { name: new RegExp(`^Damage, ${weapon}`) }).tap();
          await waitFor(`${weapon} damage in the log`, () => ((dmSocket.state?.log ?? []).slice(before).some((l) => l.data?.type === "dice" && l.data.by === run.patId) ? true : null));
          await pat.waitForTimeout(400);
          // The row's own result: the one under the weapon's damage press, then its Apply to chips, whole where a tap lands (LP32-POLISH f).
          const row = attacks.locator("[data-card-result]").nth(weapon === "Handaxe" ? 0 : 1);
          const chip = row.locator("xpath=following-sibling::*[1][@data-apply-to]").getByRole("button").first();
          if (!(await wholeInReach(row))) lines.push(`${sweep.at} fu52-card: ${weapon}'s result is under the card's fold after its Damage`);
          if (!(await wholeInReach(chip))) lines.push(`${sweep.at} fu52-card: ${weapon}'s first Apply to chip is under the card's fold after its Damage`);
        }
        // The card with both results and their chips (j), then the bar a Fill opens, and the chip checked once that fill was applied (g).
        await sweep.measure(pat, "fu52-card-rolled", card);
        const chips = attacks.locator("[data-card-result]").nth(1).locator("xpath=following-sibling::*[1][@data-apply-to]");
        const chip = chips.getByRole("button", { name: /^Fill \d+ Slashing damage for / }).first();
        const target = /for (.+)$/.exec((await chip.getAttribute("aria-label")) ?? "")?.[1] ?? "";
        // A chip takes no press for half a second after it came (ApplyTo.tsx), which measuring the card may not fill.
        await pressSettled();
        await chip.tap();
        const bar = pat.getByRole("dialog", { name: `${target} actions` });
        await bar.waitFor();
        await waitFor(`the entry filled at ${at.size.name}`, async () => (/^\d+$/.test(await bar.getByLabel("HP change", { exact: true }).first().inputValue()) ? true : null));
        await sweep.measure(pat, "fu52-fill-bar", bar);
        await hpApply(bar).tap();
        await chips.getByRole("button", { name: new RegExp(`^Applied \\d+ Slashing damage to ${target}$`) }).waitFor();
        await sweep.measure(pat, "fu52-card-applied", card);
        if (!(await chips.getByText(`Applied to ${target}.`).count())) lines.push(`${sweep.at} fu52-card: the row does not say it applied to ${target}`);
        await bar.getByRole("button", { name: "Close", exact: true }).first().dispatchEvent("click");
        lines.push(...sweep.lines);
        await escapeAll(pat);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: warrior.id }).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "Pat's turn card out of line");
  });
}

/**
 * The creature numbers' token panel headers on the DM's page: two Goblins
 * the party has not seen, whose names read "Goblin (n)" and "Goblin (n+1)"
 * with their initials outlined and the help line under the name, and an
 * Orc shown to players as a Goblin, which reads "Orc (as Goblin (n+2))".
 * All three are hidden from players, so the party meets none of them. The
 * scene's other Goblins the party has not seen take the brackets before
 * them, so n is what the DM's board gives (dmName).
 */
const NUMC1_CREATURES = [
  { id: uuidv7(), name: "Goblin", at: { x: 17, y: 11 }, shape: /^Goblin \((\d+)\)$/ },
  { id: uuidv7(), name: "Goblin", at: { x: 18, y: 11 }, shape: /^Goblin \((\d+)\)$/ },
  { id: uuidv7(), name: "Orc", publicName: "Goblin", at: { x: 18, y: 12 }, shape: /^Orc \(as Goblin \((\d+)\)\)$/ },
] as const;

function creatureNumberTests(): void {
  test(`numc1-a. the token panel's header for a creature the party has not seen and for a disguise, on the DM's page, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    // Ids in order, so the brackets count the Goblins first and the disguise last, as the board ranks them.
    const ids = NUMC1_CREATURES.map(() => uuidv7()).sort();
    for (const [i, c] of NUMC1_CREATURES.entries()) {
      const hidden = "publicName" in c ? { nameHidden: true, publicName: c.publicName } : {};
      await ops.send({ t: "token.create", token: { id: ids[i]!, sceneId: run.sceneId, kind: "monster", name: c.name, ...hidden, size: "medium", ...c.at, visibility: "dm", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    }
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`numc1-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await waitFor("the creatures in the DM's snapshot", () => (ids.every((id) => dmSocket.state?.tokens[id]) ? true : null));
        const creatures = NUMC1_CREATURES.map((c, i) => ({ ...c, reads: dmName(ids[i]!) }));
        // Bracketed, and one after another in id order, as the meeting would number them.
        const first = Number(creatures[0]!.shape.exec(creatures[0]!.reads)?.[1]);
        for (const [i, c] of creatures.entries()) if (Number(c.shape.exec(c.reads)?.[1]) !== first + i) lines.push(`${sweep.at} numc1-header-${i}: the DM's board reads "${c.reads}"`);
        for (const [i, c] of creatures.entries()) {
          await closeSheets(page);
          await escapeAll(page);
          await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
          await tapCell(page, BOUNDS, c.at);
          const bar = page.getByRole("dialog", { name: new RegExp(`^${c.name}\\b.* actions$`) });
          if (!(await shows(bar))) {
            await sweep.missing(page, `numc1-header-${i}`, `a tap on ${c.reads} opened no bar`);
            continue;
          }
          await (await barControl(bar, "Details")).click();
          const panel = page.getByRole("tabpanel", { name: sideTabName("Token") }).or(page.getByRole("region", { name: "Token", exact: true }));
          const header = panel.locator("[data-creature-header]").first();
          await header.waitFor();
          // The shown words: the heading's text where it reads the same aloud, its hidden-from-readers part where it does not. A name that renames holds its pencil too, hidden and wordless.
          const heading = header.locator("h3").first();
          const unspoken = heading.locator("span[aria-hidden]");
          const name = ((await unspoken.count()) > 0 ? await unspoken.first().textContent() : await heading.textContent()) ?? "";
          if (name !== c.reads) lines.push(`${sweep.at} numc1-header-${i}: the name reads "${name}", not "${c.reads}"`);
          if ((await header.locator("[data-name-help]").count()) !== 1) lines.push(`${sweep.at} numc1-header-${i}: no help line under the name`);
          // The picture's initials outlined, in the box filled ones take.
          const stroke = await header.locator("[data-initials]").first().evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { webkitTextStrokeWidth: string } }).getComputedStyle(el).webkitTextStrokeWidth);
          if (stroke !== "1px") lines.push(`${sweep.at} numc1-header-${i}: the initials are not outlined (${stroke})`);
          await sweep.measure(page, `numc1-header-${i}`, header);
        }
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      for (const id of ids) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the creature numbers' headers out of line");
  });
}

export function qolPanelTests(): void {
  fu52Tests();
  creatureNumberTests();
  test(`qe-f. the audit's surfaces on the DM's page in a fight on a Goblin Warrior's turn: its turn card's attacks with results and Apply to, the Dice panel's newest roll and Pat's damage toast with their chips, All of a kind, Conditions' Recent, the group bar's Save, its Recent DCs and its ask, Request a roll's Recent DCs, Handouts' Recent and the Tab row, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await playersHome();
    const pictures = await qolHandoutPictures();
    const fightId = uuidv7();
    const lines: string[] = [];
    try {
      await ops.endFight();
      for (const w of QOL_WARRIORS) w.id = uuidv7();
      for (const w of QOL_WARRIORS) await ops.send({ t: "token.create", token: { id: w.id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", ...w.at, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      await ops.send({ t: "encounter.start", entries: [{ id: fightId, tokenId: QOL_WARRIORS[0].id, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }, { id: uuidv7(), tokenId: QOL_WARRIORS[1].id, value: 5 }] });
      await ops.send({ t: "encounter.next" });
      await waitFor("the warrior's turn", () => (dmSocket.state?.encounter?.activeEntryId === fightId ? true : null));
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale, qolStore(pictures));
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await qolAuditScreens(sweep, page, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.endFight().catch(() => {});
      for (const w of QOL_WARRIORS) await ops.send({ t: "token.delete", tokenId: w.id }).catch(() => {});
      await restartFight();
    }
    console.log(`qe-f: the product's known findings, left out (QOL_KNOWN): ${qolKnownOut.length ? qolKnownOut.join(" ; ") : "none at this runner's sizes"}`);
    // Both were measured with macOS's fonts, so there each must still show: once fixed, its entry leaves the list rather than hide what comes next. Linux draws them narrower and may meet neither.
    if (process.platform === "darwin") for (const k of QOL_KNOWN) assert.ok(qolKnownOut.some((line) => k.line.test(line)), `qe-f no longer meets ${k.what}: take it out of QOL_KNOWN`);
    assert.deepEqual(lines, [], "the audit's surfaces out of line");
    withinSnapshotBudget("qe-f");
  });

  test(`qe-g. Start a fight with Roll monsters' Initiative, with no fight, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const lines: string[] = [];
    try {
      await ops.endFight();
      await waitFor("no fight", () => (dmSocket.state?.encounter ? null : true));
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        const tracker = await openPanel(page, "Initiative");
        const start = tracker.getByRole("switch", { name: /^Roll monsters' Initiative/ });
        if (await shows(start)) await sweep.measure(page, "qe-start-switch", soundSection(tracker, "New fight"));
        else await sweep.missing(page, "qe-start-switch", "Start a fight has no Roll monsters' Initiative");
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      await restartFight();
    }
    assert.deepEqual(lines, [], "Start a fight out of line");
    withinSnapshotBudget("qe-g");
  });
}

/**
 * The 3D model sheet (docs/design/design-v1-token-models.md 8), on Thorn's
 * page in the DM's Characters panel: empty, reading a file, with its
 * preview and options, and with a stored model and Remove model armed.
 * The model worker's first message is held while the reading screen is
 * measured, so the wait shows however fast the worker would answer.
 */
export function modelSheetTests(): void {
  test(`md-a. the 3D model sheet empty, reading a file, with its preview and with Remove model armed, the picture's buttons on Thorn's page, a token's panel and a monster's, and with Isometric view hidden those with the line in place of 3D model and the Library's 3D models with theirs, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const was = dmSocket.state!.characters[run.ids.thornChar]!.defaultImage;
    const stl = Buffer.from(binaryStl(zUp(figure(24))));
    const put = async (kind: "token" | "model", data: Buffer) => {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
      assert.ok(res.ok(), `the ${kind} upload answered ${res.status()}`);
      return ((await res.json()) as { id: string }).id;
    };
    const blocks = Array.from({ length: 8 }, (_, f) => `<rect x="${(f % 4) * 512 + 174}" y="${Math.floor(f / 4) * 512 + 184}" width="164" height="256" fill="#8a8478"/>`).join("");
    const sheetId = await put("model", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">${blocks}</svg>`)).png().toBuffer());
    const faceId = await put("token", await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 60, g: 120, b: 160 } } }).png().toBuffer());
    const stored = { assetId: faceId, crop: { cx: 0.5, cy: 0.5, zoom: 1 }, model: { assetId: sheetId, side: 1.4, anchorY: 0.85, boxes: Array.from({ length: 8 }, () => [30, 20, 70, 90]) } };
    const lines: string[] = [];
    // The Goblin Warrior wears the same picture and model, so its page holds Crop, 3D model and Use default icon.
    await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: stored });
    // A statue on fu32-a's free cell wears them too, so its token panel's Image row holds the pair, then Crop, 3D model and Remove (LP59-ALIGN-1).
    const statue = uuidv7();
    await ops.send({ t: "token.create", token: { id: statue, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name: "Statue", ...HOUND_AT, disposition: "neutral", image: stored, actor: { inline: actor() } } });
    await waitFor("the statue", () => dmSocket.state?.tokens[statue]);
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`md-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(15_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: null } });
        const sheet = page.getByRole("dialog", { name: "3D model", exact: true });
        /** The statue's token panel: its Image row, the picture with its button column. */
        const statueRow = async () => {
          const panel = await ic2TokenPanel(page, "Statue", "Statue", HOUND_AT);
          if (!panel) return null;
          await openGroup(panel, "Image");
          const pair = panel.locator("[data-image-pair]").first();
          await pair.scrollIntoViewIfNeeded();
          return pair.locator("xpath=ancestor::div[2]");
        };
        /** The Goblin Warrior's page in Monsters: its picture with the picture's buttons. */
        const goblinRow = async () => {
          const monsters = await openDmPanel(page, "Monsters");
          const change = monsters.getByRole("button", { name: "Change image…", exact: true });
          if (!(await shows(change))) {
            await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("goblin warrior");
            await monsters.getByRole("button", { name: /^Goblin Warrior/ }).first().click();
          }
          await change.waitFor();
          await change.scrollIntoViewIfNeeded();
          return change.locator("xpath=ancestor::div[4]");
        };
        const open = async () => {
          const panel = await thornsPage(page);
          await openGroup(panel, "Image");
          await panel.getByRole("button", { name: "3D model…", exact: true }).click();
          await sheet.waitFor();
        };
        await open();
        await sheet.getByText("Stands in Isometric in place of the picture. STL, OBJ or GLB.").waitFor();
        await sweep.measure(page, "md-sheet-empty", sheet);
        // The worker's messages wait until the reading screen is measured.
        await page.evaluate(() => {
          type W = new (url: string | URL, options?: { name?: string; type?: string }) => { postMessage(m: unknown): void };
          const g = globalThis as unknown as { Worker: W; __realWorker?: W; __heldModel: (() => void)[] | null };
          const Real = (g.__realWorker ??= g.Worker);
          g.__heldModel = [];
          g.Worker = class extends (Real as unknown as new (url: string | URL, options?: { name?: string }) => { postMessage(m: unknown): void }) {
            constructor(url: string | URL, options?: { name?: string }) {
              super(url, options);
              if (options?.name !== "model-draw") return;
              const post = this.postMessage.bind(this);
              this.postMessage = (m: unknown) => (g.__heldModel ? g.__heldModel.push(() => post(m)) : post(m));
            }
          } as unknown as W;
        });
        await sheet.locator('input[type="file"]').setInputFiles({ name: "knight.stl", mimeType: "application/octet-stream", buffer: stl });
        await sheet.getByText("Reading the file…").waitFor();
        await sweep.measure(page, "md-sheet-reading", sheet);
        await page.evaluate(() => {
          const g = globalThis as unknown as { Worker: unknown; __realWorker?: unknown; __heldModel: (() => void)[] | null };
          const held = g.__heldModel ?? [];
          g.__heldModel = null;
          if (g.__realWorker) g.Worker = g.__realWorker;
          for (const send of held) send();
        });
        await sheet.locator("[data-model-options]").waitFor({ timeout: 30_000 });
        await sweep.measure(page, "md-sheet-preview", sheet);
        await shots.take(page, `alignment-${sweep.at}-md-sheet-preview`);
        // Cancel asks once a file was read, and Discard closes the sheet once the question could be read.
        await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
        await pressSettled();
        await sheet.getByRole("button", { name: "Discard", exact: true }).click();
        await sheet.waitFor({ state: "detached" });
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: stored } });
        await waitFor("Thorn's stored model", () => (dmSocket.state?.characters[run.ids.thornChar]?.defaultImage?.model ? true : null));
        {
          // The picture's buttons with 3D model among them, the row Isometric view's hiding takes it from below.
          const thorn = await thornsPage(page);
          await openGroup(thorn, "Image");
          const change = thorn.getByRole("button", { name: "Change image…", exact: true });
          await change.scrollIntoViewIfNeeded();
          await sweep.measure(page, "md-images-shown", change.locator("xpath=ancestor::div[3]"));
          await shots.take(page, `alignment-${sweep.at}-md-images-shown`);
          await closeSheets(page);
          await escapeAll(page);
          await sweep.measure(page, "md-monster-shown", await goblinRow());
          await shots.take(page, `alignment-${sweep.at}-md-monster-shown`);
          await closeSheets(page);
          await escapeAll(page);
          const token = await statueRow();
          if (token) {
            await sweep.measure(page, "md-token-images-shown", token);
            await shots.take(page, `alignment-${sweep.at}-md-token-images-shown`);
          } else await sweep.missing(page, "md-token-images-shown", "a tap on the statue opened no window");
          await closeSheets(page);
          await escapeAll(page);
        }
        await open();
        await sheet.getByRole("button", { name: "Remove model", exact: true }).click();
        await sheet.getByRole("button", { name: "Remove model?", exact: true }).waitFor();
        await sweep.measure(page, "md-sheet-remove-armed", sheet);
        await shots.take(page, `alignment-${sweep.at}-md-sheet-remove-armed`);
        // The first Escape takes the question back and leaves the sheet open.
        await page.keyboard.press("Escape");
        await sheet.getByRole("button", { name: "Remove model", exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });
        await closeSheets(page);
        await escapeAll(page);
        // Isometric view hidden on this device: its way back where the 3D model button stood, and in the Library where the 3D models stood (D-261127-692).
        await setDmParts(page, { isometric: false });
        try {
          const back = (scope: Locator) => scope.getByRole("group", { name: "Hidden on this device" }).filter({ has: page.getByRole("button", { name: "Show Isometric view" }) });
          const thorn = await thornsPage(page);
          await openGroup(thorn, "Image");
          const picture = back(thorn);
          if (await shows(picture)) {
            await picture.scrollIntoViewIfNeeded();
            // The picture's buttons with the line under them.
            await sweep.measure(page, "md-images-line", picture.locator("xpath=ancestor::div[2]"));
            await shots.take(page, `alignment-${sweep.at}-md-images-line`);
          } else await sweep.missing(page, "md-images-line", "Thorn's picture held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const token = await statueRow();
          if (token && (await shows(token.getByRole("group", { name: "Hidden on this device" })))) {
            await sweep.measure(page, "md-token-images-line", token);
            await shots.take(page, `alignment-${sweep.at}-md-token-images-line`);
          } else await sweep.missing(page, "md-token-images-line", "the statue's Image row held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const monster = await goblinRow();
          if (await shows(monster.getByRole("group", { name: "Hidden on this device" }))) {
            await sweep.measure(page, "md-monster-line", monster);
            await shots.take(page, `alignment-${sweep.at}-md-monster-line`);
          } else await sweep.missing(page, "md-monster-line", "the Goblin Warrior's page held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const library = await openDmPanel(page, "Library");
          const models = back(library);
          if (await shows(models)) {
            await models.scrollIntoViewIfNeeded();
            // The 3D models' heading with the line under it.
            await sweep.measure(page, "md-library-line", models.locator("xpath=.."));
            await shots.take(page, `alignment-${sweep.at}-md-library-line`);
          } else await sweep.missing(page, "md-library-line", "the Library held no line in place of its 3D models");
        } finally {
          await setDmParts(page, null);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: was ?? null } }).catch(() => {});
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: null }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: statue }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the 3D model sheet out of line");
    withinSnapshotBudget("md-a");
  });
}

/**
 * A monster's page in Monsters (MONSTER-IMG-320): the place card, then the
 * Token image section with its picture's buttons, at FU30_AT's sizes in the
 * dark theme and again in the light one. The Goblin Warrior wears a picture
 * with a 3D model, so the row holds its widest button, Use default icon
 * as Remove both's two-tap button, and then the picture alone, where that
 * button is a plain one. A room's own monster with a picture and a model
 * offers Remove image as Remove both instead, on its page and in its editor,
 * which holds the same picture field. Beside the five checks, the page, each
 * of its parts, the card's rows and every button of the picture stay whole
 * inside their containers and the sheet (helpers/alignment.ts
 * containmentLines), and each button's words keep one line: at 320 x 568 at
 * 130% the widest button once pushed the page past the sheet's right edge
 * and cut the card above it, which no centering check reads, and the plain
 * buttons squeezed beside the picture with their words broken. The theme
 * turns as a choice made in another window does, so a size loads the room once.
 */
export function monsterPageTests(): void {
  type Win = { dispatchEvent(e: unknown): void; StorageEvent: new (type: string, init: { key: string; newValue: string }) => unknown; document: { documentElement: { style: { colorScheme: string } } } };
  async function scheme(page: Page, choice: "dark" | "light"): Promise<void> {
    await page.evaluate((value) => {
      const win = globalThis as unknown as Win;
      localStorage.setItem("rvtt.theme", value);
      win.dispatchEvent(new win.StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => ((globalThis as unknown as Win).document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }
  /** The disabled look check holds words to dark's textDisabled (helpers/alignment.ts), so in light it is left out: light's differs by design. */
  function dropLightDisabled(sweep: Sweep, from: number): void {
    sweep.lines.splice(from, sweep.lines.length - from, ...sweep.lines.slice(from).filter((line) => !line.includes(": disabled look,")));
  }
  /** A picture button whose words broke onto a second line, which let the row squeeze beside the picture rather than go under it. */
  async function wrappedLabels(root: Locator, where: string): Promise<string[]> {
    return (await buttonWordLines(root)).filter((b) => b.lines > 1).map((b) => `${where}: "${b.words}" on ${b.lines} lines`);
  }
  /**
   * Where the picture's buttons stand: beside the picture while the widest fits there, which a computer's side
   * panel always gives it, or under it. `field` holds the picture, then the buttons.
   */
  async function besideLines(field: Locator, where: string): Promise<string[]> {
    const beside = await field.evaluate((el) => {
      type Box = { getBoundingClientRect(): { left: number; right: number } };
      const [picture, row] = Array.from((el as unknown as { children: ArrayLike<Box> }).children);
      return picture !== undefined && row !== undefined && row.getBoundingClientRect().left >= picture.getBoundingClientRect().right;
    });
    return beside ? [] : [`${where}: the buttons stand under the picture where they fit beside it`];
  }
  /** The monster's page in Monsters, from the list, with its picture's buttons shown. */
  async function monsterPage(page: Page, name: string): Promise<Locator> {
    const monsters = await openDmPanel(page, "Monsters");
    // The panel may open on the page an earlier size left it on, its list a step back. A side panel's Back stands in its header, outside the tab's panel.
    const back = page.getByRole("button", { name: "Back to Monsters", exact: true });
    const search = monsters.getByRole("searchbox", { name: "Search monsters" });
    await search.or(back).first().waitFor();
    if (await visible(back)) await back.click();
    await search.fill(name.toLowerCase());
    await monsters.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
    await monsters.getByRole("button", { name: "Change image…", exact: true }).waitFor();
    return monsters;
  }

  test(`mi-a. a monster's page in Monsters, its place card and its picture's buttons with Use default icon or Remove image as Remove both and as a plain button, and a room monster's editor, whole inside the sheet, panel or window, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const put = async (kind: "token" | "model", data: Buffer) => {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
      assert.ok(res.ok(), `the ${kind} upload answered ${res.status()}`);
      return ((await res.json()) as { id: string }).id;
    };
    const blocks = Array.from({ length: 8 }, (_, f) => `<rect x="${(f % 4) * 512 + 174}" y="${Math.floor(f / 4) * 512 + 184}" width="164" height="256" fill="#8a8478"/>`).join("");
    const sheetId = await put("model", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">${blocks}</svg>`)).png().toBuffer());
    const faceId = await put("token", await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 140, g: 60, b: 60 } } }).png().toBuffer());
    const picture = { assetId: faceId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } };
    const modelled = { ...picture, model: { assetId: sheetId, side: 1.4, anchorY: 0.85, boxes: Array.from({ length: 8 }, () => [30, 20, 70, 90]) } };
    const keeper = uuidv7();
    await ops.send({ t: "monster.create", monster: { ...FL7_BLOCK, id: keeper, name: "MI Keeper", defaultImage: modelled } });
    await waitFor("MI Keeper", () => dmSocket.state?.monsters[keeper]);
    const goblin = (image: typeof picture | typeof modelled) => async () => {
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image });
      const stored = (): boolean | null => {
        const now = dmSocket.state?.srdImages["goblin-warrior"]?.image;
        return now && "assetId" in now && (now.model !== undefined) === "model" in image ? true : null;
      };
      await waitFor("the Goblin Warrior's picture", stored);
    };
    const states = [
      { name: "mi-model", monster: "Goblin Warrior", widest: "Use default icon", ready: goblin(modelled) },
      { name: "mi-picture", monster: "Goblin Warrior", widest: "Use default icon", ready: goblin(picture) },
      { name: "mi-room", monster: "MI Keeper", widest: "Remove image", ready: async () => {} },
    ];
    const lines: string[] = [];
    try {
      for (const at of FU30_BASE) {
        const sweep = new Sweep(`mi-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(15_000);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        for (const state of states) {
          await state.ready();
          const monsters = await monsterPage(page, state.monster);
          const change = monsters.getByRole("button", { name: "Change image…", exact: true });
          const section = change.locator("xpath=ancestor::section[1]");
          const pageRoot = section.locator("xpath=..");
          const card = monsters.getByRole("button", { name: /^Place (\d+ )?on the map$/ }).locator("xpath=..");
          if (!(await shows(section.getByRole("button", { name: state.widest, exact: true })))) await sweep.missing(page, state.name, `the picture's row holds no ${state.widest}`);
          for (const choice of ["dark", "light"] as const) {
            await scheme(page, choice);
            const screen = `${state.name}${choice === "light" ? "-light" : ""}`;
            const before = sweep.lines.length;
            await card.scrollIntoViewIfNeeded();
            await sweep.measure(page, `${screen}-card`, card);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}-card`);
            await section.scrollIntoViewIfNeeded();
            await sweep.measure(page, `${screen}-image`, section);
            if (choice === "light") dropLightDisabled(sweep, before);
            const where = `${sweep.at} ${screen}`;
            await sweep.add(page, `${screen}-whole`, [
              ...(await containmentLines(pageRoot, `${where} page`)),
              ...(await containmentLines(pageRoot.locator("xpath=./*"), `${where} page part`)),
              ...(await containmentLines(card.locator("xpath=./*"), `${where} card row`)),
              ...(await containmentLines(section.getByRole("button"), `${where} image button`)),
              ...(await wrappedLabels(section, `${where} image button`)),
              ...(at.size.touch ? [] : await besideLines(change.locator("xpath=ancestor::div[3]"), `${where} image`)),
            ]);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}`);
          }
          await scheme(page, "dark");
        }
        // The room monster's editor holds the same picture field, its buttons under the paste box.
        const monsters = await monsterPage(page, "MI Keeper");
        await monsters.getByRole("button", { name: "Edit", exact: true }).click();
        const editor = page.getByRole("dialog", { name: "Edit MI Keeper" });
        await editor.waitFor();
        const change = editor.getByRole("button", { name: "Change image…", exact: true });
        const field = change.locator("xpath=ancestor::div[4]");
        for (const choice of ["dark", "light"] as const) {
          await scheme(page, choice);
          const screen = `mi-editor${choice === "light" ? "-light" : ""}`;
          const before = sweep.lines.length;
          await field.scrollIntoViewIfNeeded();
          await sweep.measure(page, screen, field);
          if (choice === "light") dropLightDisabled(sweep, before);
          await sweep.add(page, `${screen}-whole`, [
            ...(await containmentLines(field, `${sweep.at} ${screen} field`)),
            ...(await containmentLines(field.getByRole("button"), `${sweep.at} ${screen} image button`)),
            ...(await wrappedLabels(field, `${sweep.at} ${screen} image button`)),
            ...(at.size.touch ? [] : await besideLines(change.locator("xpath=ancestor::div[3]"), `${sweep.at} ${screen} image`)),
          ]);
          if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}`);
        }
        await scheme(page, "dark");
        await editor.getByRole("button", { name: "Cancel", exact: true }).click();
        await editor.waitFor({ state: "detached" });
        await closeSheets(page);
        await escapeAll(page);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: null }).catch(() => {});
      await ops.send({ t: "monster.delete", monsterId: keeper }).catch(() => {});
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark")).catch(() => {});
    }
    assert.deepEqual(lines, [], "a monster's page out of line or past its sheet");
    withinSnapshotBudget("mi-a");
  });
}
