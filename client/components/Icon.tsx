import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "#shared/credits.ts";
import { theme } from "../lib/theme.ts";

/**
 * The interface's icons, drawn as inline SVG in `currentColor` with 2 px
 * strokes. They replace the glyphs `×`, `‹`, `›`, `⋯`, `▸`, `▾` and `−`
 * used as icons, which drew at a different size and weight in every font
 * and on every phone. Glyphs inside text ("30 × 20", "↑10 ft") stay text.
 *
 * Each name is a meaning, not a picture, so one icon means one thing
 * everywhere (docs/design/design-v1-icons.md 2). Most are drawn for the app. Those
 * marked Lucide copy that set's path data (lucide.dev, ISC license, credited
 * in shared/credits.ts and CREDITS.md), on the same 24 unit grid and 2 px
 * round stroke, so the two sets read as one.
 *
 * Every drawing fills as much of its box over the middle as under it, or it
 * would stand off the line of the words beside it. A Lucide icon that does not
 * is moved by a `transform`, and its path data stay as they are.
 *
 * An icon is decoration: the control around it carries the name
 * (`aria-label`, or its visible text), so the SVG is hidden from screen
 * readers.
 */

export type IconName =
  | "close"
  | "back"
  | "more"
  | "chevronRight"
  | "chevronDown"
  | "chevronUp"
  | "scrollMore"
  | "caret"
  | "plus"
  | "minus"
  | "check"
  | "copy"
  | "filter"
  | "expand"
  | "fullScreen"
  | "leaveFullScreen"
  | "collapsePanel"
  | "splitPanel"
  | "swapPanels"
  | "resetZoom"
  | "grip"
  | "windowHome"
  | "resize"
  | "sliders"
  | "undo"
  | "redo"
  | "shapeLine"
  | "shapeArrow"
  | "shapeBox"
  | "shapeFilled"
  | "shapeCircle"
  | "shapePolygon"
  | "areaCone"
  | "areaSphere"
  | "areaCylinder"
  | "areaCube"
  | "areaLine"
  | "areaEmanation"
  | "fogBrush"
  | "fogRoom"
  | "noCaster"
  | "again"
  | "reply"
  | "hidden"
  | "shown"
  | "speed"
  | "group"
  | "delete"
  | "edit"
  | "retry"
  | "locked"
  | "duplicate"
  | "ping"
  | "panels"
  | "crop"
  | "arrowUp"
  | "arrowDown"
  | "removeFromFight"
  | "eraser"
  | "arrowLeft"
  | "arrowRight"
  | "zoomIn"
  | "zoomOut"
  | "focus"
  | "findMine"
  | "download"
  | "share"
  | "settings"
  | "device"
  | "about"
  | "leave"
  | "key"
  | "link"
  | "guide"
  | "external"
  | "pass"
  | "fail"
  | "token"
  | "combat"
  | "dice"
  | "log"
  | "journal"
  | "areas"
  | "dm"
  | "scenes"
  | "monsters"
  | "encounters"
  | "characters"
  | "outliner"
  | "library"
  | "timer"
  | "time"
  | "statBlock"
  | "notes"
  | "position"
  | "image"
  | "stats"
  | "companion"
  | "uses"
  | "paint"
  | "eraseArea"
  | "walls"
  | "heights"
  | "difficultGround"
  | "mapLabel"
  | "light"
  | "stamp"
  | "viewTopDown"
  | "viewIsometric"
  | "turnLeft"
  | "turnRight"
  | "viewAs"
  | "windToward"
  | "weather"
  | "music"
  | "play"
  | "pause"
  | "skip"
  | "stop"
  | "repeatOne"
  | "shuffle"
  | "volume"
  | "volumeLow"
  | "muted"
  | "foldWidth"
  | "previous"
  | "queue"
  | "search"
  | "floors"
  | "stairwell"
  | "wing"
  | "person"
  | "flag"
  | "dead"
  | "revive"
  | "conditions"
  | "grid";

/**
 * The meanings drawn with Lucide's path data, by the Lucide icon each
 * copies. The credit (shared/credits.ts LUCIDE_ICONS, CREDITS.md) lists
 * the same icons, which a test holds it to.
 */
export const LUCIDE: Partial<Record<IconName, LucideIcon>> = {
  undo: "undo-2",
  redo: "redo-2",
  again: "repeat",
  reply: "reply",
  hidden: "eye-off",
  shown: "eye",
  viewAs: "scan-eye",
  speed: "footprints",
  group: "users",
  delete: "trash-2",
  edit: "pencil",
  retry: "refresh-cw",
  locked: "lock",
  duplicate: "copy-plus",
  ping: "radar",
  panels: "menu",
  crop: "crop",
  arrowUp: "arrow-up",
  arrowDown: "arrow-down",
  removeFromFight: "user-minus",
  eraser: "eraser",
  arrowLeft: "arrow-left",
  arrowRight: "arrow-right",
  zoomIn: "zoom-in",
  zoomOut: "zoom-out",
  focus: "focus",
  download: "download",
  share: "share",
  settings: "settings",
  device: "smartphone",
  about: "info",
  leave: "log-out",
  key: "key",
  link: "link",
  guide: "book-open",
  external: "external-link",
  fullScreen: "maximize-2",
  leaveFullScreen: "minimize-2",
  scrollMore: "chevrons-down",
  token: "circle-user-round",
  combat: "swords",
  log: "message-square",
  journal: "notebook-text",
  areas: "radius",
  dm: "crown",
  scenes: "map",
  monsters: "skull",
  encounters: "clipboard-list",
  characters: "contact-round",
  outliner: "list-tree",
  library: "library",
  timer: "timer",
  time: "calendar-clock",
  statBlock: "file-text",
  notes: "sticky-note",
  position: "compass",
  image: "image",
  stats: "hash",
  companion: "paw-print",
  uses: "zap",
  paint: "paintbrush",
  eraseArea: "square-dashed",
  walls: "brick-wall",
  heights: "mountain",
  difficultGround: "snail",
  mapLabel: "type",
  light: "lightbulb",
  weather: "cloud-rain",
  stamp: "stamp",
  music: "music",
  play: "play",
  pause: "pause",
  skip: "skip-forward",
  stop: "circle-stop",
  repeatOne: "repeat-1",
  shuffle: "shuffle",
  volume: "volume-2",
  volumeLow: "volume-1",
  muted: "volume-x",
  foldWidth: "fold-horizontal",
  previous: "skip-back",
  queue: "list-music",
  search: "search",
  floors: "layers",
  stairwell: "door-stairwell",
  wing: "blocks",
  person: "user-round",
  flag: "flag",
  dead: "circle-x",
  revive: "heart-pulse",
  conditions: "frown",
};

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const CHECK = <path {...STROKE} d="M5 12.25l4.5 4.5L19 7.25" />;
const CROSS = <path {...STROKE} d="M6 6l12 12M18 6L6 18" />;

/** Each icon on a 24 unit square, so every one sits on the same grid at any size. */
const SHAPES: Record<IconName, ReactNode> = {
  close: CROSS,
  back: <path {...STROKE} d="M15 5l-7 7 7 7" />,
  more: (
    <g fill="currentColor">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </g>
  ),
  chevronRight: <path {...STROKE} d="M9 5l7 7-7 7" />,
  chevronDown: <path {...STROKE} d="M5 8.5l7 7 7-7" />,
  chevronUp: <path {...STROKE} d="M5 15.5l7-7 7 7" />,
  // Lucide chevrons-down: the resting strip's Scroll for more, two chevrons so it never reads as Collapse's one in the same place (docs/design/design-v1-bar-compact.md 5.4).
  scrollMore: (
    <>
      <path {...STROKE} d="m7 6 5 5 5-5" />
      <path {...STROKE} d="m7 13 5 5 5-5" />
    </>
  ),
  // The small mark in a value chip, or in the corner of a toolbar button, that says a tap opens a pop-up (docs/design/design-v1-tool-options.md 5.1, 6.2).
  caret: <path {...STROKE} d="M8 10l4 4 4-4" />,
  plus: <path {...STROKE} d="M12 5v14M5 12h14" />,
  minus: <path {...STROKE} d="M5 12h14" />,
  check: CHECK,
  copy: (
    <g {...STROKE}>
      <rect x="9.5" y="9.5" width="11" height="11" rx="2" />
      <path d="M5.5 15.5H5A1.5 1.5 0 0 1 3.5 14v-9A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5" />
    </g>
  ),
  filter: <path {...STROKE} d="M4 4h16l-6 7.5V18l-4 2v-8.5z" />,
  expand: <path {...STROKE} d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  // Lucide maximize-2 and minimize-2: the whole page in the browser's full screen, and back (lib/fullscreen.ts). Arrows rather than `expand`'s corners, which the top bar's Fit beside them already draws.
  fullScreen: (
    <g {...STROKE}>
      <path d="M15 3h6v6" />
      <path d="m21 3-7 7" />
      <path d="m3 21 7-7" />
      <path d="M9 21H3v-6" />
    </g>
  ),
  leaveFullScreen: (
    <g {...STROKE}>
      <path d="m14 10 7-7" />
      <path d="M20 10h-6V4" />
      <path d="m3 21 7-7" />
      <path d="M4 14h6v6" />
    </g>
  ),
  // A framed panel with its right edge and an arrow toward it, for Hide: a bare chevron read as a scrolling row's arrow, or as forward beside Back.
  collapsePanel: (
    <g {...STROKE}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16M8 9l3 3-3 3" />
    </g>
  ),
  // A framed panel split across its middle, for More's "Two panels" (docs/design/design-v1-split-panel.md 4.1): one panel above another.
  splitPanel: (
    <g {...STROKE}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 12h16" />
    </g>
  ),
  // An up arrow beside a down arrow, for the split's Swap: the two panels change places.
  swapPanels: <path {...STROKE} d="M8 19V5M4 9l4-4 4 4M16 5v14M12 15l4 4 4-4" />,
  // An arrow turning back around a center dot, for the handout viewer's Reset zoom: back to the fit, about the view's middle. The dot keeps it apart from an undo arrow.
  resetZoom: (
    <g {...STROKE}>
      <path d="M5 12a7 7 0 1 0 2.05-4.95M7 3v4h4" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </g>
  ),
  // Six dots, the usual sign that a control moves what it heads (the token window's Move window).
  grip: (
    <g fill="currentColor">
      {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}:${y}`} cx={x} cy={y} r="1.75" />))}
    </g>
  ),
  // A frame with its bottom right corner filled and an arrow toward it, for the token window's Reset: back to its place, never Undo's curved arrow.
  windowHome: (
    <g>
      <g {...STROKE}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M7 8l5 5M12 9v4H8" />
      </g>
      <rect x="14" y="13" width="5" height="5" rx="1" fill="currentColor" />
    </g>
  ),
  // A double arrow on the top-left to bottom-right diagonal, for the token window's resize handle: turned a quarter for the other diagonal.
  resize: <path {...STROKE} d="M6 6l12 12M6 6v6M6 6h6M18 18v-6M18 18h-6" />,
  // Setup in the toolbar (docs/design/design-v1-tool-options.md 5.1): three sliders, for the tools that set a scene up.
  sliders: (
    <g {...STROKE}>
      <path d="M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10" />
      <circle cx="10" cy="6" r="2" />
      <circle cx="16" cy="12" r="2" />
      <circle cx="8" cy="18" r="2" />
    </g>
  ),
  // Undo and Redo, in the top bar and a tool's own row. Lucide's undo-2 and redo-2: the filled arrows they replace were the only filled shapes in a stroked set.
  undo: <path {...STROKE} d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />,
  redo: <path {...STROKE} d="m15 14 5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13" />,
  // The plain glyphs of a tool's choices (docs/design/design-v1-tool-options.md 17.2): each draws the thing itself.
  shapeLine: <path {...STROKE} d="M5 19L19 5" />,
  shapeArrow: <path {...STROKE} d="M5 19L19 5M10 5h9v9" />,
  shapeBox: <rect {...STROKE} x="4" y="6" width="16" height="12" rx="1" />,
  // The same rectangle filled in, for Draw's Fill while it is on.
  shapeFilled: <rect {...STROKE} fill="currentColor" x="4" y="6" width="16" height="12" rx="1" />,
  shapeCircle: <circle {...STROKE} cx="12" cy="12" r="8" />,
  shapePolygon: <path {...STROKE} d="M12 3.5l8 6-3 10.5H7L4 9.5z" />,
  areaCone: <path {...STROKE} d="M4 12L20 5v14z" />,
  areaSphere: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </g>
  ),
  areaCylinder: (
    <g {...STROKE}>
      <path d="M5 6.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5S15.9 4 12 4 5 5.1 5 6.5z" />
      <path d="M5 6.5v11c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-11" />
    </g>
  ),
  areaCube: <path {...STROKE} d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  areaLine: <rect {...STROKE} x="3" y="9.5" width="18" height="5" rx="1" />,
  areaEmanation: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2.5" />
    </g>
  ),
  fogBrush: <path {...STROKE} d="M4 16c2.5-5 4.5-6 6-3s3.5 2 5-1.5S19 8 20 9" />,
  fogRoom: <path {...STROKE} d="M4 4h16v16H4zM4 13h7M14 4v9h6" />,
  // A plain circle crossed by a slash, where the area tool's From control names no creature: No caster, or "From you" (docs/design/design-v1-area-from-character.md 3.2).
  noCaster: <path {...STROKE} d="M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16zM6.3 17.7L17.7 6.3" />,
  // Lucide repeat: something going round again as it went, a roll sent again or the music's Repeat all (and Repeat off, unpressed). Never Redo, which takes back an undo.
  again: <path {...STROKE} d="m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3" />,
  // Lucide reply: an answer to one person's whisper. Never Undo, whose arrow curls back over itself.
  reply: <path {...STROKE} d="M20 18v-2a4 4 0 0 0-4-4H4M9 17l-5-5 5-5" />,
  // Lucide eye-off: hidden from players (a secret roll, a hidden token, a DM-only note). Never the side panel's Hide.
  hidden: (
    <path
      {...STROKE}
      d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49M14.084 14.158a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143M2 2l20 20"
    />
  ),
  // Lucide eye: players see it.
  shown: (
    <g {...STROKE}>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  // Lucide footprints: a creature's speed.
  speed: (
    <path
      {...STROKE}
      d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4"
    />
  ),
  // Lucide users: several creatures at once, such as a group save.
  group: (
    <g {...STROKE}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87" />
      <circle cx="9" cy="7" r="4" />
    </g>
  ),
  // Lucide trash-2: delete or remove a thing for good.
  delete: <path {...STROKE} d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6" />,
  // Lucide pencil: edit.
  edit: <path {...STROKE} d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4" />,
  // Lucide refresh-cw: try a failed load again.
  retry: <path {...STROKE} d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5" />,
  // Lucide lock: a token that cannot be moved.
  locked: (
    <g {...STROKE}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </g>
  ),
  // Lucide copy-plus: a second one of this thing. Never Copy, which puts text on the clipboard.
  duplicate: (
    <g {...STROKE}>
      <path d="M15 12v6M12 15h6M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
      <rect x="8" y="8" width="14" height="14" rx="2" />
    </g>
  ),
  // Lucide radar: the Ping tool, a call to look here. Never a pin, which the Pin tool draws.
  ping: (
    <g {...STROKE}>
      <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34M4 6h.01M2.29 9.62A10 10 0 1 0 21.31 8.35M16.24 7.76A6 6 0 1 0 8.23 16.67M12 18h.01M17.99 11.66A6 6 0 0 1 15.77 16.67M13.41 10.59l5.66-5.66" />
      <circle cx="12" cy="12" r="2" />
    </g>
  ),
  // Lucide menu: the toolbar's Panels, which lists the side panels.
  panels: <path {...STROKE} d="M4 12h16M4 18h16M4 6h16" />,
  // Lucide crop: crop a picture.
  crop: <path {...STROKE} d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />,
  // Lucide arrow-up: move a thing up a list, or nudge it up. Never a fold, which takes the chevrons.
  arrowUp: <path {...STROKE} d="M5 12l7-7 7 7M12 19V5" />,
  // Lucide arrow-down: move a thing down a list, or nudge it down.
  arrowDown: <path {...STROKE} d="M12 5v14M19 12l-7 7-7-7" />,
  // Lucide user-minus: take a creature out of the fight. Never Delete: the token stays on the map.
  removeFromFight: (
    <g {...STROKE}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 11L16 11" />
      <circle cx="9" cy="7" r="4" />
    </g>
  ),
  // Lucide eraser: clear a ruler, drawings or range rings off the map. Never Close.
  eraser: <path {...STROKE} d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21M5.082 11.09l8.828 8.828" />,
  // Lucide arrow-left: nudge a thing left.
  arrowLeft: <path {...STROKE} d="M12 19l-7-7 7-7M19 12H5" />,
  // Lucide arrow-right: nudge a thing right.
  arrowRight: <path {...STROKE} d="M5 12h14M12 5l7 7-7 7" />,
  // Lucide zoom-in: make a grid's squares larger. Never Add, which takes the plus.
  zoomIn: (
    <g {...STROKE}>
      <path d="M21 21L16.65 16.65M11 8L11 14M8 11L14 11" />
      <circle cx="11" cy="11" r="8" />
    </g>
  ),
  // Lucide zoom-out: make a grid's squares smaller.
  zoomOut: (
    <g {...STROKE}>
      <path d="M21 21L16.65 16.65M8 11L14 11" />
      <circle cx="11" cy="11" r="8" />
    </g>
  ),
  // Lucide focus: look at a thing on the map, such as an area's Show. Never Shown, which says players see it.
  focus: (
    <g {...STROKE}>
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  // Find my token: a token's ring in a sight, filled, since it points at one thing. Never focus, which looks at a place.
  findMine: <path fill="currentColor" d="M11 1h2v4h-2zm0 18h2v4h-2zM1 11h4v2H1zm18 0h4v2h-4zM12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14zm0 2a5 5 0 1 1 0 10a5 5 0 1 1 0-10zm0 2.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z" />,
  // Lucide download: save a file to the device, a handout or the log.
  download: <path {...STROKE} d="M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5" />,
  // Lucide share: hand a file to the device's share sheet.
  share: <path {...STROKE} d="M12 2v13M16 6l-4-4-4 4M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />,
  // Lucide settings: a room's settings. Settings only.
  settings: (
    <g {...STROKE}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  // Lucide smartphone: this device's own settings.
  device: (
    <g {...STROKE}>
      <path d="M12 18h.01" />
      <rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
    </g>
  ),
  // Lucide info: about the app, its credits and licenses.
  about: (
    <g {...STROKE}>
      <path d="M12 16v-4M12 8h.01" />
      <circle cx="12" cy="12" r="10" />
    </g>
  ),
  // Lucide log-out: leave a room, or sign out.
  leave: <path {...STROKE} d="M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />,
  // Lucide key: a password that changes, which puts out whoever came in with the old one. Never a lock, which holds a token still.
  key: (
    <g {...STROKE} transform="translate(0 .5)">
      <path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" />
      <path d="m21 2-9.6 9.6" />
      <circle cx="7.5" cy="15.5" r="5.5" />
    </g>
  ),
  // Lucide link: a link that is replaced, so the old one stops working. Never Copy, which is two pages.
  link: (
    <g {...STROKE}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </g>
  ),
  // Lucide book-open: the DM guide.
  guide: <path {...STROKE} d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />,
  // Lucide external-link: a link that opens another site in a new tab.
  external: <path {...STROKE} d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />,
  // The DM desk's Pass and Fail, beside their words: a check and a cross, the one place they mean a save's outcome.
  pass: CHECK,
  fail: CROSS,
  // The panels' own icons (docs/design/design-v1-icons-2.md 2), one per panel, in its tab, More's list and a phone's Panels list.
  // Lucide circle-user-round: the Token panel, the token picked on the map.
  token: (
    <g {...STROKE}>
      <path d="M18 20a6 6 0 0 0-12 0" />
      <circle cx="12" cy="10" r="4" />
      <circle cx="12" cy="12" r="10" />
    </g>
  ),
  // Lucide swords: the fight, the Initiative panel and the Token panel's Combat group. Never Remove from the fight.
  combat: <path {...STROKE} d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2" />,
  // The app's own d20 (features/dice/throw/D20Icon.tsx) as a line drawing at half its 48 unit size: its hexagon and the face toward the viewer, without the spokes or the number. A die is a game concept, so not Lucide's dices (docs/design/design-v1-icons.md 1).
  dice: <path {...STROKE} d="M12 1l9.525 5.5v11L12 23l-9.525-5.5v-11zM12 4.5l6.75 11.75H5.25z" />,
  // Lucide message-square: Chat, what was said and what happened.
  log: <path {...STROKE} d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  // Lucide notebook-text: the Journal's pages.
  journal: (
    <g {...STROKE}>
      <path d="M2 6h4M2 10h4M2 14h4M2 18h4M9.5 8h5M9.5 12H16M9.5 16H14" />
      <rect width="16" height="20" x="4" y="2" rx="2" />
    </g>
  ),
  // Lucide radius: the Areas panel, areas of effect placed on the map. Never one area's shape, which areaCone and the rest draw.
  areas: (
    <g {...STROKE}>
      <path d="M20.34 17.52a10 10 0 1 0-2.82 2.82M13.41 13.41l4.18 4.18" />
      <circle cx="19" cy="19" r="2" />
      <circle cx="12" cy="12" r="2" />
    </g>
  ),
  // Lucide crown: the DM panel, the DM's own tools.
  dm: <path {...STROKE} d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294zM5 21h14" />,
  // Lucide map: the Scenes panel, the room's maps. Never the Pin tool's pin.
  scenes: <path {...STROKE} d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0zM15 5.764v15M9 3.236v15" />,
  // Lucide skull: the Monsters panel, the stat blocks to place. Never Dead or a death save, which keep their words.
  monsters: (
    <g {...STROKE} transform="translate(0 -0.5)">
      <path d="m12.5 17-.5-1-.5 1h1zM15 22a1 1 0 0 0 1-1v-1a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20v1a1 1 0 0 0 1 1z" />
      <circle cx="15" cy="12" r="1" />
      <circle cx="9" cy="12" r="1" />
    </g>
  ),
  // Lucide clipboard-list: the Encounters panel, fights planned ahead.
  encounters: (
    <g {...STROKE}>
      <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01" />
    </g>
  ),
  // Lucide contact-round: the Characters panel, the room's characters and their pages.
  characters: (
    <g {...STROKE}>
      <path d="M16 2v2M17.915 22a6 6 0 0 0-12 0M8 2v2" />
      <circle cx="12" cy="12" r="4" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
    </g>
  ),
  // Lucide list-tree: the Outliner, everything on the scene as a list.
  outliner: <path {...STROKE} d="M21 12h-8M21 6H8M21 18h-8M3 6v4c0 1.1.9 2 2 2h3M3 10v6c0 1.1.9 2 2 2h3" />,
  // Lucide library: the Library panel, the room's pictures and files.
  library: <path {...STROKE} d="m16 6 4 14M12 6v14M8 8v12M4 4v16" />,
  // Lucide timer: the turn timer's clock, and the alert when its time is up.
  timer: (
    <g {...STROKE}>
      <path d="M10 2h4M12 14l3-3" />
      <circle cx="12" cy="14" r="8" />
    </g>
  ),
  // Lucide calendar-clock: the Time panel, and the top bar's date and time.
  time: (
    <g {...STROKE}>
      <path d="M16 14v2.2l1.6 1M16 2v4M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M3 10h5M8 2v4" />
      <circle cx="16" cy="16" r="6" />
    </g>
  ),
  // The Token panel's and a character's page's groups (docs/design/design-v1-icons-2.md 5), one per group, before its name. Combat takes the fight's swords and Owners the members' two people.
  // Lucide file-text: a creature's stat block.
  statBlock: <path {...STROKE} d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8" />,
  // Lucide sticky-note: a token's or a character's notes. Never the Journal's pages.
  notes: <path {...STROKE} d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8ZM15 3v4a2 2 0 0 0 2 2h4" />,
  // Lucide compass: a token's place, its elevation and its facing.
  position: (
    <g {...STROKE}>
      <path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z" />
      <circle cx="12" cy="12" r="10" />
    </g>
  ),
  // Lucide image: a token's or a character's pictures, the group that holds them.
  image: (
    <g {...STROKE}>
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </g>
  ),
  // Lucide hash: a creature's numbers, the Stats group.
  stats: <path {...STROKE} d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />,
  // Lucide paw-print: a companion, and a character's companions.
  companion: (
    <g {...STROKE}>
      <circle cx="11" cy="4" r="2" />
      <circle cx="18" cy="8" r="2" />
      <circle cx="20" cy="16" r="2" />
      <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />
    </g>
  ),
  // Lucide zap: the token bar's Uses, what a creature can spend (docs/design/design-v1-icons-2.md 8). Never a lightning damage type, which stays words.
  uses: <path {...STROKE} d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />,
  /*
   * The map builder's modes (D-261026-3), each in its picker's tile and on
   * the chip that shows it. Rectangle room and Shape room take shapeBox and
   * shapePolygon, and Erase takes eraser, the same meanings drawn the same.
   */
  // Lucide paintbrush: the builder's Brush, painting ground square by square. Never Draw's pencil or Fog's brush stroke.
  paint: <path {...STROKE} d="m14.622 17.897-10.68-2.913M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0zM9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15" />,
  // Lucide square-dashed: the builder's Erase area, everything a dragged box covers.
  eraseArea: <path {...STROKE} d="M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M21 19a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M9 21h1M14 3h1M14 21h1M3 9v1M21 9v1M3 14v1M21 14v1" />,
  // Lucide brick-wall: the builder's Walls/doors.
  walls: (
    <g {...STROKE}>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M12 9v6M16 15v6M16 3v6M3 15h18M3 9h18M8 15v6M8 3v6" />
    </g>
  ),
  // Lucide mountain: the builder's Heights/stairs, ground raised or lowered.
  heights: <path {...STROKE} d="m8 3 4 8 5-5 5 15H2L8 3z" />,
  // Lucide snail: the builder's Difficult ground, which costs extra movement.
  difficultGround: (
    <g {...STROKE}>
      <path d="M2 13a6 6 0 1 0 12 0 4 4 0 1 0-8 0 2 2 0 0 0 4 0" />
      <circle cx="10" cy="13" r="8" />
      <path d="M2 21h12c4.4 0 8-3.6 8-8V7a2 2 0 1 0-4 0v6M18 3 19.1 5.2M22 3 20.9 5.2" />
    </g>
  ),
  // Lucide type: the builder's Label, words placed on the map.
  mapLabel: <path {...STROKE} d="M12 4v16M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M9 20h6" />,
  // Lucide lightbulb: the builder's Lights, a light placed on the map.
  light: <path {...STROKE} d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4" />,
  // Lucide stamp: the builder's Stamp, a picture placed on the map.
  stamp: <path {...STROKE} d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-6 0c0 2 1 2 1 3.5V13M20 15.5a2.5 2.5 0 0 0-2.5-2.5h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1zM5 22h14" />,
  // The board's two views (docs/design/design-v1-isometric-view.md 7): the map from above as a square grid, and from the side as a 2:1 diamond.
  viewTopDown: (
    <g {...STROKE}>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <path d="M12 4v16M4 12h16" />
    </g>
  ),
  // A scene's grid, as the toolbar's Line up grid draws it: more lines than the view from above, so the two never pass for one.
  grid: <path {...STROKE} d="M4 4h16v16H4zM9.33 4v16M14.67 4v16M4 9.33h16M4 14.67h16" />,
  // The map's top edge is the one marked, so a flip of the drawing (pages/RoomChrome.tsx ViewButton) shows where it faces at each turn.
  viewIsometric: (
    <g {...STROKE}>
      <path d="M2 13l10-5 10 5-10 5zM7 10.5l10 5M7 15.5l10-5" />
      <path d="M13.5 5.8l8 4" />
    </g>
  ),
  // The map turning on its middle, an arrow over the diamond: left, counterclockwise, and right, clockwise.
  turnLeft: (
    <g {...STROKE}>
      <path d="M19 10a7 7 0 0 0-14 0M8.5 9.5 5 11 3.5 7.5" />
      <path d="M12 14l7 3.5-7 3.5-7-3.5z" />
    </g>
  ),
  turnRight: (
    <g {...STROKE}>
      <path d="M5 10a7 7 0 0 1 14 0M15.5 9.5 19 11l1.5-3.5" />
      <path d="M12 14l7 3.5-7 3.5-7-3.5z" />
    </g>
  ),
  // A wind blowing toward the top: an arrow with two streaks behind it, drawn for the app. The scene's Light and weather group turns it to each direction of its compass, so it is never Lucide's plain arrow-up, which means move a thing up.
  windToward: (
    <g {...STROKE}>
      <path d="M12 3v11M8 7l4-4 4 4" />
      <path d="M7 14v7M17 14v7" />
    </g>
  ),
  // Lucide cloud-rain: a scene's weather, on its Light and weather group in Scenes (docs/design/design-v1-scenes-reorg.md 3, 4.2).
  weather: (
    <g {...STROKE} transform="translate(0 -0.5)">
      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
      <path d="M16 14v6M8 14v6M12 16v6" />
    </g>
  ),
  // The Sound panel and Scenes' Scene sound (docs/design/design-v1-music.md 4.1). Lucide music: the room's music and sound.
  music: (
    <g {...STROKE}>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </g>
  ),
  // Lucide play: start or resume the music for everyone. Never a roll, which has no play.
  play: <path {...STROKE} d="M6 3l14 9-14 9z" />,
  // Lucide pause: hold the music where it is, for everyone.
  pause: (
    <g {...STROKE}>
      <rect x="14" y="4" width="4" height="16" rx="1" />
      <rect x="6" y="4" width="4" height="16" rx="1" />
    </g>
  ),
  // Lucide skip-forward: on to the next track.
  skip: <path {...STROKE} d="M5 4l10 8-10 8zM19 5v14" />,
  // Lucide circle-stop: stop a sound for everyone. A square in a circle, since a square alone read as a checkbox (docs/design/design-v1-sound-layout.md 7). Never Delete, which the trash can draws.
  stop: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="10" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </g>
  ),
  // Lucide repeat-1: the music's Repeat one, the same track again.
  repeatOne: <path {...STROKE} d="m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3M11 10h1v4" />,
  // Lucide shuffle: a playlist played in a new random order each time.
  shuffle: <path {...STROKE} d="m18 14 4 4-4 4M18 2l4 4-4 4M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22M2 6h1.972a4 4 0 0 1 3.6 2.2M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" />,
  // Lucide volume-2: a volume for everyone, beside its slider.
  volume: (
    <g {...STROKE}>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <path d="M16 9a5 5 0 0 1 0 6M19.364 18.364a9 9 0 0 0 0-12.728" />
    </g>
  ),
  // Lucide volume-1: this device's sound turned low, under 50% (the top bar's speaker).
  volumeLow: (
    <g {...STROKE}>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <path d="M16 9a5 5 0 0 1 0 6" />
    </g>
  ),
  // Lucide volume-x: this device muted, on the top bar's speaker and its mute toggle.
  muted: (
    <g {...STROKE}>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <path d="M22 9l-6 6M16 9l6 6" />
    </g>
  ),
  // Lucide scan-eye: the DM looks through a player's eyes (View as a player). Never the plain eye, which means players see a thing.
  viewAs: (
    <g {...STROKE}>
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="1" />
      <path d="M18.944 12.33a1 1 0 0 0 0-.66 7.5 7.5 0 0 0-13.888 0 1 1 0 0 0 0 .66 7.5 7.5 0 0 0 13.888 0" />
    </g>
  ),
  // Lucide fold-horizontal: the side panel's Reset width, two arrows pressing in on a fold. Never Hide panels, which closes it.
  foldWidth: <path {...STROKE} d="M2 12h6M22 12h-6M12 2v2M12 8v2M12 14v2M12 20v2M19 9l-3 3 3 3M5 15l3-3-3-3" />,
  // Lucide skip-back: the music's Previous, back to the track's start or the one before (docs/design/design-v1-music-player.md 4.2).
  // Its polygon and line are written as one path through the same points, as skip-forward's are.
  previous: <path {...STROKE} d="M19 20L9 12L19 4zM5 19V5" />,
  // Lucide list-music: tracks in order, a playlist or the queue, on a playlist's tile and New playlist (docs/design/design-v1-music-player.md 7).
  queue: (
    <g {...STROKE}>
      <path d="M21 15V6" />
      <path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
      <path d="M12 12H3" />
      <path d="M16 6H3" />
      <path d="M12 18H3" />
    </g>
  ),
  // Lucide search: the room search (features/search/SearchSheet.tsx), in the top bar, the Panels field and the search's own field. Never the outliner's or a list's filter, which keeps its words.
  search: (
    <g {...STROKE}>
      <path d="m21 21-4.34-4.34" />
      <circle cx="11" cy="11" r="8" />
    </g>
  ),
  // Lucide layers: a scene's floors (docs/design/design-v1-floors.md 12), on the top bar's Floor, the Floors menu, the Floors group and Move to floor. Never the board's layers, which have no icon.
  floors: <path {...STROKE} d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83zM2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />,
  // Lucide door-stairwell, from 1.41.0 (shared/credits.ts LUCIDE_LATER): stairs and ladders between floors (docs/design/design-v1-floors.md phase 2, 6.2, 7.1), on Go up, Go down and the builder's Between floors. Never the Stairs terrain or Heights/stairs, which draw their own.
  stairwell: <path {...STROKE} d="M12 17v-3a1 1 0 0 1 1-1h6M19 17h-9a1 1 0 0 0-1 1v3M19 21V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v16M19 9h-3a1 1 0 0 0-1 1v3M22 21H2" />,
  // Lucide blocks: the builder's Add a wing, rooms added beside what is built.
  wing: (
    <g {...STROKE}>
      <path d="M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2" />
      <rect x="14" y="2" width="8" height="8" rx="1" />
    </g>
  ),
  // Lucide user-round: seeing the room as somebody else does. Never the eye, which says that players see a thing.
  person: (
    <g {...STROKE}>
      <circle cx="12" cy="8" r="5" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </g>
  ),
  // Lucide flag: ending something that is under way, such as a fight. What deletes has the trash can.
  flag: <path {...STROKE} d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528" />,
  // Lucide circle-x: mark a creature dead, which the map draws as a token crossed out. Never Close, which is the cross alone.
  dead: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6M9 9l6 6" />
    </g>
  ),
  // Lucide heart-pulse: bring a dead creature back, where Mark dead stood.
  revive: (
    <g {...STROKE}>
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
      <path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27" />
    </g>
  ),
  // Lucide frown: what opens a creature's conditions. One condition shows its own art.
  conditions: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="10" />
      <path d="M16 16s-1.5-2-4-2-4 2-4 2M9 9h.01M15 9h.01" />
    </g>
  ),
};

export const ICON_NAMES = Object.keys(SHAPES) as IconName[];

export function Icon(props: { name: IconName; size?: keyof typeof theme.icon | number; style?: CSSProperties }) {
  const size = typeof props.size === "number" ? props.size : theme.icon[props.size ?? "md"];
  return (
    <svg aria-hidden focusable="false" viewBox="0 0 24 24" width={size} height={size} style={{ display: "block", flex: "none", ...props.style }}>
      {SHAPES[props.name]}
    </svg>
  );
}
