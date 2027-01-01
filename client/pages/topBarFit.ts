import { STRIP_FACES, STRIP_FACES_FEW, STRIP_NAME_MIN_PX } from "../features/encounter/band.ts";
import { claimShown } from "../features/modules/gate.ts";
import type { FeatureChoices } from "../features/modules/store.ts";
import { theme } from "../lib/theme.ts";
import { PAIR_MAP_FLOOR, stackedMap } from "./optionsLayout.ts";

/**
 * The top bar's parts and the order it gives way in
 * (docs/design/design-v1-qol.md 4, The give-way), and the rule that takes the
 * steps (fitStep, shapeOf). A part sets itself in BarContent and draws in the
 * form BarShape gives, as Now playing (features/sound/mini/NowChip.tsx) and
 * Search (features/search/SearchSheet.tsx SearchButton) do.
 */

/**
 * Every part, in its place from left to right. `you` is the DM chip or a
 * player's chip, `blackout` the DM's Players see black, `gap` the room
 * the row keeps between its two ends, `volume` this device's speaker
 * beside the room's Now playing (docs/design/design-v1-volume.md 3),
 * `turn` the turn chip with Next or End turn, and `chat` the button of
 * messages, which every bar has and no step takes: a message is one press
 * away at every size.
 */
export type TopBarPart =
  | "dot"
  | "name"
  | "you"
  | "blackout"
  | "search"
  | "gap"
  | "nowPlaying"
  | "volume"
  | "clock"
  | "undo"
  | "redo"
  | "phase"
  | "turn"
  | "find"
  | "floor"
  | "view"
  | "fit"
  | "fullscreen"
  | "chat";

export const TOP_BAR_ORDER: readonly TopBarPart[] = ["dot", "name", "you", "blackout", "search", "gap", "nowPlaying", "volume", "clock", "undo", "redo", "phase", "turn", "find", "floor", "view", "fit", "fullscreen", "chat"];

/**
 * Search's forms (design-v1-qol.md 5, Opening): the field-like button with its words and
 * key, its 44 px icon (step 0, which from 900 px up it never gives way
 * past), and below 900 px folded into the Panels field, its home off the
 * bar (D-261106-167). Not in View as a player, nor on a table display.
 */
export type SearchForm = "field" | "icon" | "panels";

/**
 * Now playing's forms (sound layout design 5.4): the split chip, its 44 px
 * music icon, or off the bar, where the DM menu holds it. The DM's alone,
 * shown while something plays or its player is open. A phone starts at the
 * icon.
 */
export type NowPlayingForm = "full" | "compact" | "off";

/**
 * Floor's forms (docs/design/design-v1-floors.md 18.6, D-261107-215): the
 * icon with the floor's name, the icon alone (a phone's from the start,
 * as Search's and Now playing's), or folded with View into the Menu
 * panel's Floor row.
 */
export type FloorForm = "name" | "icon" | "menu";

/**
 * The words beside Find my token's, Fit the map's and View's icons from
 * 900 px up, which leave one button at a time and before anything else,
 * since each icon keeps its place and its name in its tooltip. Find my
 * token's go first, the longest, and View's last, the shortest.
 */
export const WORD_STEPS = ["wordsFind", "wordsFit", "wordsView"] as const;

/**
 * The arrows of the turn chip and of the floor's name leave next: each is a
 * sign that a press opens something, which the button's own name still
 * says, and every part that does something is worth more.
 */
export const SIGN_STEPS = ["turnArrow", "floorArrow"] as const;

/**
 * The steps from 900 px up, in the order the bar takes them, after the
 * words beside icons (WORD_STEPS) and the two arrows (SIGN_STEPS)
 * (design-v1-qol.md 4, The give-way, 0 to 12, with step 2's two halves apart). The gaps tighten
 * (`tightGaps`) before the clock, the first part to leave: beside Chat's
 * button a resting DM's bar at 1440 x 900 at 130% was 7 px too long for its
 * clock, and the gaps give about 60. Each step that takes a part off the
 * bar, Search never being one, puts it into the DM menu. Floor's name leaves
 * right after the Phase menu (`floorIcon`, docs/design/design-v1-floors.md
 * 18.6), its icon staying, and Floor folds with View. The speaker
 * folds right after View (`volumeFold`, D-261108-362), into the DM menu's
 * or the You menu's Volume, so View and Floor go before it and a fight's
 * turn name only after it.
 *
 * Whose turn it is outlasts all that is left to fold. So `turnName` only
 * cuts the name, as short as tells one creature from another
 * (STRIP_NAME_MIN_PX). Where that is not enough, an overrun timer shortens,
 * a blackout's crossed eye in the DM chip's place slims to the dot's width
 * (`eyeSlim`), as on a phone, and Redo goes into the DM menu, each of them
 * room for the name. It leaves (`turnNameOff`) only after them: a DM's bar
 * from 900 to 916 px named nobody in a fight with Redo beside it
 * (LP122B-BAR-2). After it a player's inline "Your turn" drops while End
 * turn shows, its live region kept, unseen (design-v1-qol.md 4, The
 * give-way, QD-OPUS-24 and 30).
 */
export type WideStep =
  | (typeof WORD_STEPS)[number]
  | (typeof SIGN_STEPS)[number]
  | "searchIcon"
  | "facesThree"
  | "tightGaps"
  | "clockOff"
  | "nowPlayingCompact"
  | "blackoutFold"
  | "dmDot"
  | "nowPlayingOff"
  | "fullscreenOff"
  | "phaseOff"
  | "floorIcon"
  | "facesNone"
  | "viewFold"
  | "volumeFold"
  | "turnName"
  | "timerShort"
  | "eyeSlim"
  | "redoFold"
  | "turnNameOff"
  | "yourTurnOff";

export const WIDE_STEPS: readonly WideStep[] = [
  ...WORD_STEPS,
  ...SIGN_STEPS,
  "searchIcon",
  "facesThree",
  "tightGaps",
  "clockOff",
  "nowPlayingCompact",
  "blackoutFold",
  "dmDot",
  "nowPlayingOff",
  "fullscreenOff",
  "phaseOff",
  "floorIcon",
  "facesNone",
  "viewFold",
  "volumeFold",
  "turnName",
  "timerShort",
  "eyeSlim",
  "redoFold",
  "turnNameOff",
  "yourTurnOff",
];

/**
 * The steps below 900 px, in order (design-v1-qol.md 4, The give-way). A
 * phone's bar has no clock chip and no Phase menu. On a short landscape
 * phone in a fight the turn strip keeps the row while its chip's arrow can
 * leave, the DM chip can take its dot or the crossed eye, Search can go to
 * the Panels field, Now playing can leave and the gaps can tighten, and
 * only then goes to the band under the bar (D-261108-442, D-261225-567):
 * the band takes 48 px of a screen about 300 px tall (F22), and the
 * speaker's 50 px, then the 50 px of Chat's button, then the arrow's 22 px,
 * alone sent the strip there at 844 x 390. The arrow goes first, a sign as
 * from 900 px up (SIGN_STEPS). The speaker folds right after View, as from
 * 900 px up. The crossed eye slims next: it gives up a sign
 * and no button. Redo comes last, into the DM menu, and only a DM's phone
 * of 360 px or less at 130% takes that step, beside Chat's button, which
 * never leaves.
 * Undo and Fit the map stay on every bar.
 *
 * A roomy bar (roomyBar) takes ROOMY_STEPS before all of these: its map
 * can spare the band, so the strip goes there before the DM chip loses its
 * word or Search leaves, and then Full screen leaves. The band stands
 * first, since a step taken never comes back while the row stays as wide:
 * Full screen first would leave a fight's bar for good.
 */
export type NarrowStep = "turnArrow" | "blackoutFold" | "dmDot" | "searchPanels" | "nowPlayingOff" | "tightGaps" | "band" | "viewFold" | "volumeFold" | "eyeSlim" | "redoFold";

export const NARROW_STEPS: readonly NarrowStep[] = ["turnArrow", "blackoutFold", "dmDot", "searchPanels", "nowPlayingOff", "tightGaps", "band", "viewFold", "volumeFold", "eyeSlim", "redoFold"];

/** The steps a roomy bar takes before the rest of NARROW_STEPS. */
export const ROOMY_STEPS = ["band", "fullscreenOff"] as const;

/**
 * Whether a bar under 900 px is roomy: a layout held sideways, and tall
 * enough that a tool's row and the turn band together still leave the map
 * PAIR_MAP_FLOOR, 380 px less the safe insets. A large interface size on a
 * laptop gives such a layout, and so do the taller sideways phones. An
 * upright screen's bar is too narrow, however tall it is.
 */
export function roomyBar(layout: { width: number; height: number; safeTop: number; safeBottom: number }): boolean {
  return layout.width > layout.height && stackedMap(layout, true) >= PAIR_MAP_FLOOR;
}

/** Whether Full screen may stand on the bar: where the browser can, from 900 px up and on a roomy bar. Elsewhere a phone finds it in This device and on its key. */
export function fullscreenOnBar(bar: { phone: boolean; roomy: boolean; supported: boolean }): boolean {
  return bar.supported && (!bar.phone || bar.roomy);
}

export type BarStep = WideStep | NarrowStep;

/**
 * What the bar holds, as far as its give-way goes: the parts it has, and
 * what the turn chip shows while the strip is in the row. `words` holds
 * everything else whose change moves a part's width (the room's name, a
 * chip's words, the phases' names, the turn chip's own content), so the
 * key changes with them.
 */
export type BarContent = {
  /** Below 900 px: the narrow list of steps. */
  phone: boolean;
  /** Below 900 px, a layout that can spare the turn band (roomyBar), whose steps start with ROOMY_STEPS. */
  roomy: boolean;
  role: "dm" | "player" | null;
  search: boolean;
  /** The DM's Now playing chip shows: something plays, or its player is open. */
  nowPlaying: boolean;
  /** The clock's chip, from 900 px up. */
  clock: boolean;
  /** The DM's Players see black. */
  blackout: boolean;
  /** Full screen (fullscreenOnBar). */
  fullscreen: boolean;
  /** The DM's Phase menu, from 900 px up on a scene with phases. */
  phase: boolean;
  /** Find my token: a player's, on a scene. */
  find: boolean;
  /** The View button. */
  view: boolean;
  /** Fit the map, on a scene. */
  fit: boolean;
  /**
   * This device's speaker (features/sound/device/Speaker.tsx): a DM's or a
   * player's bar once the role is known, not View as a player, whose
   * preview plays nothing. Its 44 px never change, so it adds no words.
   */
  volume: boolean;
  /** Floor: this device holds more than one floor of its scene (docs/design/design-v1-floors.md 7.2). */
  floor: boolean;
  /**
   * The turn strip in the row: none (no fight, or a portrait phone's
   * band), in the row from 900 px up, or on a short landscape phone in
   * the row until the band step moves it (band.ts turnPlaces).
   */
  strip: "none" | "bar" | "movable";
  /** The next faces the turn chip has to show: the DM's alone, 0 for a player. */
  faces: number;
  /** The turn timer has run out. */
  timerOver: boolean;
  /** A player's own turn, with "Your turn" in the chip. */
  yourTurn: boolean;
  words: readonly string[];
};

/** The parts a part of the app may take off the bar (features/modules/registry.ts `topBar` claims). */
export const GATED_TOP_BAR_PARTS = ["nowPlaying", "volume", "clock", "view"] as const satisfies readonly (TopBarPart & keyof BarContent)[];

/**
 * The content with the parts of parts hidden on this device left out
 * (docs/design/design-v1-features.md 8): Sound's Now playing and speaker,
 * Date and time's clock, Isometric view's View. Left out before the fit, so
 * the steps never count a part the bar does not draw. A preview or a table
 * display passes EVERYTHING (features/modules/gate.ts).
 */
export function shownBar(content: BarContent, choices?: FeatureChoices): BarContent {
  const role = content.role;
  if (role === null) return content;
  const off = GATED_TOP_BAR_PARTS.filter((part) => content[part] && !claimShown("topBar", part, role, choices));
  return off.length === 0 ? content : { ...content, ...Object.fromEntries(off.map((part) => [part, false])) };
}

/** The content as one string: two bars with the same key and width show the same. */
export function fitKey(content: BarContent): string {
  return JSON.stringify(content);
}

/** The steps this content can take, in order: each changes what the bar draws. */
export function stepsFor(c: BarContent): BarStep[] {
  const dm = c.role === "dm";
  if (c.phone) {
    const narrow: Record<NarrowStep, boolean> = {
      // A roomy bar's strip leaves for the band first, arrow and all.
      turnArrow: c.strip === "movable" && !c.roomy,
      band: c.strip === "movable",
      blackoutFold: dm && c.blackout,
      // The crossed eye already stands in the chip's place.
      dmDot: dm && !c.blackout,
      searchPanels: c.search,
      nowPlayingOff: dm && c.nowPlaying,
      tightGaps: true,
      // Floor folds with View, one step for one idea (D-261107-215).
      viewFold: c.view || c.floor,
      volumeFold: c.volume,
      eyeSlim: dm && c.blackout,
      redoFold: dm,
    };
    const steps = NARROW_STEPS.filter((step) => narrow[step]);
    if (!c.roomy) return steps;
    return [...ROOMY_STEPS.filter((step) => (step === "band" ? narrow.band : c.fullscreen)), ...steps.filter((step) => step !== "band")];
  }
  const strip = c.strip !== "none";
  const wide: Record<WideStep, boolean> = {
    wordsFind: c.find,
    wordsFit: c.fit,
    wordsView: c.view,
    turnArrow: strip,
    floorArrow: c.floor,
    searchIcon: c.search,
    facesThree: strip && c.faces > STRIP_FACES_FEW,
    tightGaps: true,
    clockOff: c.clock,
    nowPlayingCompact: dm && c.nowPlaying,
    blackoutFold: dm && c.blackout,
    dmDot: dm && !c.blackout,
    nowPlayingOff: dm && c.nowPlaying,
    fullscreenOff: c.fullscreen,
    phaseOff: dm && c.phase,
    floorIcon: c.floor,
    facesNone: strip && c.faces > 0,
    viewFold: c.view || c.floor,
    volumeFold: c.volume,
    turnName: strip,
    timerShort: strip && c.timerOver,
    eyeSlim: dm && c.blackout,
    redoFold: dm,
    turnNameOff: strip,
    yourTurnOff: strip && c.yourTurn,
  };
  return WIDE_STEPS.filter((step) => wide[step]);
}

/**
 * The steps a bar has taken for its content: how many of stepsFor's, and
 * the row's width when last measured, in layout px. `nameCap` is the turn
 * chip's name's measured cap once `turnName` is taken, and null while no cut
 * of it is enough. `capAgain`: the cap was measured a second time at this width.
 */
export type FitRecord = { key: string; width: number; taken: number; nameCap: number | null; chipDot?: boolean; capAgain?: boolean };

/**
 * The row as measured, in layout px: its own width (clientWidth), what its
 * content overflows it by, and the turn chip's name as drawn, null while
 * it draws none. `chipCut` is what the row cuts off the player's own
 * name in their chip, which shrinks rather than overflow the row.
 * `chipSliver` is that name drawn narrower than a letter and its ellipsis.
 * `nameCut` is what a roomy row, or one from 900 px up, cuts off the room's
 * name, which shrinks before anything else does. `nameShort`: a DM's phone
 * cuts that name to under ROOM_NAME_PX.
 */
export type FitMeasure = { width: number; overflow: number; name: number | null; chipCut?: number; chipSliver?: boolean; nameCut?: number; nameShort?: boolean };

/** A record for another content is no record: the bar draws the content's first shape then. */
function drawnFor(record: FitRecord | null, key: string): FitRecord | null {
  return record !== null && record.key === key ? record : null;
}

/** The name's cap: what it shows less what the row lacks, or null where that leaves too little of it. */
function nameCapFor(m: FitMeasure): number | null {
  if (m.name === null) return null;
  const cap = Math.floor(m.name - m.overflow);
  return cap >= STRIP_NAME_MIN_PX ? cap : null;
}

/**
 * The bar's next record, from the one it is drawn with and the row as
 * measured then (design-v1-qol.md 4, C6). The steps start over whenever the content
 * changes (a new key) or the row is wider than when they were taken, so
 * the bar shows what a page opened now would: the fewest steps, in order,
 * with which the row fits. A narrower row keeps its steps and takes more,
 * since one that needed them before needs them still. Each call takes at
 * most one step: the bar is drawn again and measured before the next.
 * `names` are the steps a cut name takes too (nameSteps).
 *
 * The record keeps the width the row measured, never one passed down to
 * it, which can lag the row by a render: a step recorded with a width from
 * before a resize landed never came back (docs/design/design-v1-qol.md 4, C6).
 */
export function fitStep(record: FitRecord | null, key: string, m: FitMeasure, steps: readonly BarStep[], names: readonly BarStep[]): FitRecord {
  const drawn = drawnFor(record, key);
  const fresh: FitRecord = { key, width: m.width, taken: 0, nameCap: null };
  if (drawn === null) return giveWay(fresh, m, steps, names);
  if (m.width > drawn.width) {
    // Measured with steps a wider row may not need: draw the first shape and measure again.
    return drawn.taken > 0 ? fresh : giveWay(fresh, m, steps, names);
  }
  if (m.width === drawn.width) return giveWay(drawn, m, steps, names);
  // A narrower row cuts the name anew, as often as it narrows. That cut is its first, as on a page opened now, so its second is still to come.
  const { capAgain: _tried, ...kept } = drawn;
  const { capAgain: _first, ...cut } = giveWay({ ...kept, width: m.width }, m, steps, names);
  return cut;
}

/** Once no step is left for the player's own name and it still is a sliver, the chip draws as its dot (LP33-B-CHIP-1). */
function dotForSliver(r: FitRecord, m: FitMeasure): FitRecord {
  return m.chipSliver === true && !r.chipDot ? { ...r, chipDot: true } : r;
}

function giveWay(r: FitRecord, m: FitMeasure, steps: readonly BarStep[], names: readonly BarStep[]): FitRecord {
  if (m.overflow <= 0) {
    if (nameNeedsStep(r, m, steps, names)) return { ...r, taken: r.taken + 1 };
    return dotForSliver(r, m);
  }
  // What gives way makes room the chip's name may use, so the dot is judged again after it: a fresh page takes the steps before the dot.
  const { chipDot: _judged, ...rest } = r;
  // The name gives way by what the row lacks, and once more where a pixel's rounding left the row short. A row still short
  // then lacks room the name cannot give, as when something sticks out past the last button, so the steps go on with no
  // third cut: a pixel at a time, each cut a new render, a long name took the whole page down at React's limit of 50 (LP122B-BAR-1).
  const named = steps.slice(0, r.taken);
  if (named.includes("turnName") && !named.includes("turnNameOff") && !r.capAgain) {
    const cap = nameCapFor(m);
    if (cap !== null) return { ...rest, nameCap: cap, ...(r.nameCap === null ? null : { capAgain: true }) };
  }
  const step = steps[r.taken];
  if (step === undefined) return dotForSliver(r, m);
  // Drawn whole again beside each step taken for it, so the next cut leaves it all the room there is. After a second cut the room lacked nothing of the name's.
  return { ...rest, taken: r.taken + 1, nameCap: step === "turnName" ? nameCapFor(m) : r.capAgain ? r.nameCap : null };
}

/**
 * The room name gives way to the player's chip, down to a few
 * letters, and the chip only after it (RoomTopBar.tsx). So the row never
 * overflows while the chip can shrink, and the player's own name was cut
 * to a letter where a step would have made room: the speaker's 50 px cut
 * "Pat" on a 390 px phone with a long room name (LP4-REGRESS-5). A cut name
 * takes the steps that fold nothing into a menu, Search's move to the
 * Panels field and the tight gaps, and no more: a player's 390 px phone
 * keeps View and Floor on the bar, and at 320 px and 130% the chip keeps
 * its dot (docs/design/design-v1-volume.md 10).
 */
const NAME_STEPS: readonly BarStep[] = ["turnArrow", "searchPanels", "tightGaps"];

/** The least a DM's phone shows of a room name it has to cut, in px, while a step can still make the room: about ten letters. */
export const ROOM_NAME_PX = 90;

/**
 * The steps that room name takes, up to View's fold into the DM menu. A
 * DM's phone has the fullest bar, and beside Chat's button the name was
 * down to "The …" with View still there. The speaker, Undo, Redo and Fit
 * the map are worth more in play than the rest of the name.
 */
const SHORT_NAME_STEPS: readonly BarStep[] = ["turnArrow", "blackoutFold", "dmDot", "searchPanels", "nowPlayingOff", "tightGaps", "viewFold"];

/**
 * The steps a cut name takes. A roomy bar's ROOMY_STEPS fold nothing
 * either, since the map can spare the band and Full screen stays in This
 * device and on its key, so they join a roomy bar's. On any other phone's
 * bar the band stays off the list: it would take 48 px of a short map for a
 * name. A DM's phone has SHORT_NAME_STEPS. From 900 px up only the words beside icons make way for a name, so
 * a long one still ends in an ellipsis rather than fold a button.
 */
export function nameSteps(c: BarContent): readonly BarStep[] {
  if (!c.phone) return WORD_STEPS;
  const own = c.role === "dm" ? SHORT_NAME_STEPS : NAME_STEPS;
  return c.roomy ? [...ROOMY_STEPS, ...own] : own;
}

/** The steps any cut in the room's own name takes, so on a player's phone a long one never moves Search off the bar or tightens its gaps. */
const ROOM_NAME_STEPS: readonly BarStep[] = [...ROOMY_STEPS, ...WORD_STEPS];

/** Whether a cut name takes the next step. */
function nameNeedsStep(r: FitRecord, m: FitMeasure, steps: readonly BarStep[], names: readonly BarStep[]): boolean {
  const step = steps[r.taken];
  if (step === undefined || !names.includes(step)) return false;
  return (m.chipCut ?? 0) > 0 || m.nameShort === true || ((m.nameCut ?? 0) > 0 && ROOM_NAME_STEPS.includes(step));
}

/** Two records alike, so a check that changes nothing draws nothing again. */
export function sameRecord(a: FitRecord | null, b: FitRecord | null): boolean {
  return a === b || (a !== null && b !== null && a.key === b.key && a.width === b.width && a.taken === b.taken && a.nameCap === b.nameCap && (a.chipDot ?? false) === (b.chipDot ?? false));
}

/** What the bar draws: each part's form after the steps taken. */
export type BarShape = {
  /** The turn strip in the band under the bar, on a short landscape phone. */
  band: boolean;
  search: SearchForm | null;
  nowPlaying: NowPlayingForm | null;
  clock: boolean;
  /** Players see black as its own chip. */
  blackout: boolean;
  /** The crossed eye in the DM chip's place. */
  eye: boolean;
  /** The crossed eye at the dot's width, without its caret: the last step but Redo's that folds or slims a button. */
  eyeSlim: boolean;
  /** The DM chip as its dot (or the eye). */
  dmDot: boolean;
  fullscreen: boolean;
  phase: boolean;
  /** The next faces the turn chip shows. */
  faces: number;
  /** The arrow at the end of the turn chip. */
  turnArrow: boolean;
  tight: boolean;
  /** View, and Floor with it, folded into the Menu panel's rows. */
  viewFold: boolean;
  /** The words beside the icons that have them, from 900 px up. */
  findWords: boolean;
  viewWords: boolean;
  fitWords: boolean;
  /** Redo on the bar. Folded, the DM menu holds it. */
  redo: boolean;
  /** The speaker on the bar. Folded, the DM menu or the You menu holds its Volume. */
  volume: boolean;
  floor: FloorForm | null;
  /** The arrow beside the floor's name. */
  floorArrow: boolean;
  /** The turn chip's name's cap, 0 once it has left, null while it is whole. */
  nameCap: number | null;
  /** An overrun timer's short form, "+1:25". */
  timerShort: boolean;
  /** A player's inline "Your turn" shows. */
  yourTurn: boolean;
  /** A phone's player chip as its dot alone, since its cut name would be less than a letter (D-261109-086). */
  chipDot: boolean;
};

/**
 * The px between the bar's parts, and what the room's name keeps besides at
 * each side. A phone's tight gaps come out of the 44 px buttons, whose icons
 * stand 12 px inside them, and never out of the 6 px between the
 * connection's dot and the name, where the two would read as one.
 */
export function barGaps(bar: { phone: boolean; tight: boolean }): { gap: number; beforeName: number; afterName: number } {
  const gap = bar.phone ? theme.space(bar.tight ? 0.25 : 1.5) : theme.space(bar.tight ? 1.5 : 3);
  return { gap, beforeName: Math.max(0, theme.space(1.5) - gap), afterName: Math.max(0, theme.space(0.5) - gap) };
}

/** The bar's shape for its content, with the steps `record` has taken when it is this content's. */
export function shapeOf(c: BarContent, key: string, record: FitRecord | null): BarShape {
  const drawn = drawnFor(record, key);
  const steps = stepsFor(c);
  const taken = new Set(steps.slice(0, drawn?.taken ?? 0));
  const has = (step: BarStep) => taken.has(step);
  const faces = c.phone ? Math.min(c.faces, STRIP_FACES_FEW) : has("facesNone") ? 0 : Math.min(c.faces, has("facesThree") ? STRIP_FACES_FEW : STRIP_FACES);
  const nowPlaying: NowPlayingForm = has("nowPlayingOff") ? "off" : c.phone || has("nowPlayingCompact") ? "compact" : "full";
  return {
    band: has("band"),
    search: !c.search ? null : has("searchPanels") ? "panels" : c.phone || has("searchIcon") ? "icon" : "field",
    nowPlaying: c.nowPlaying ? nowPlaying : null,
    clock: c.clock && !has("clockOff"),
    blackout: c.blackout && !has("blackoutFold"),
    eye: has("blackoutFold"),
    eyeSlim: has("eyeSlim"),
    dmDot: has("dmDot") || has("blackoutFold"),
    fullscreen: c.fullscreen && !has("fullscreenOff"),
    phase: c.phase && !has("phaseOff"),
    faces,
    turnArrow: !has("turnArrow"),
    tight: has("tightGaps"),
    viewFold: has("viewFold"),
    findWords: !c.phone && c.find && !has("wordsFind"),
    viewWords: !c.phone && c.view && !has("wordsView"),
    fitWords: !c.phone && c.fit && !has("wordsFit"),
    redo: !has("redoFold"),
    volume: c.volume && !has("volumeFold"),
    floor: !c.floor ? null : has("viewFold") ? "menu" : c.phone || has("floorIcon") ? "icon" : "name",
    floorArrow: !c.phone && c.floor && !has("floorArrow"),
    nameCap: has("turnNameOff") ? 0 : has("turnName") ? (drawn?.nameCap ?? null) : null,
    timerShort: has("timerShort"),
    yourTurn: c.yourTurn && !has("yourTurnOff"),
    chipDot: drawn?.chipDot === true,
  };
}
