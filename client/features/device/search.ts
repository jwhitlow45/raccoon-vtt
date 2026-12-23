import { fullscreenSupported } from "../../lib/fullscreen.ts";
import { isSoundOn } from "../encounter/alerts.ts";
import { soundEnabled } from "../pings/feedback.ts";
import { serverAnimatedMapsNow } from "../animmap/status.ts";
import { ANIMATED_MAPS_LABEL } from "../animmap/words.ts";
import { inside, onOff, section, setting, type Place } from "../search/catalog/write.ts";
import type { CatalogEntry } from "../search/catalog/types.ts";
import { serverSound } from "../sound/engine/store.ts";
import { volumeNote } from "../sound/panel/words.ts";
import { moduleShown } from "../modules/gate.ts";
import { serverTurnAlertsNow } from "../turnAlerts/server.ts";
import { turnAlertsStatusNow } from "../turnAlerts/status.ts";
import { browserSupport } from "../turnAlerts/support.ts";
import { TURN_ALERTS_LABEL, TURN_ALERTS_STATE_WORDS, TURN_ALERTS_SWITCH, turnAlertsState } from "../turnAlerts/words.ts";
import { fitSummary } from "./fit.ts";
import { tabRowOfferedNow } from "./layout.ts";
import { chosenUiScale, lowPower, roomSoundChoice, roomSoundOnFor, sayMoves, soundMix, themeChoice, THEME_CHOICE_WORDS, turnAlertsOn, uiScale } from "./settings.ts";

/*
 * This device's part of the room search (docs/design/design-v1-qol.md 5, What
 * it finds and What keeps it current), for both roles, so it ships in the
 * room's chunk through catalog/everyone.ts. Each anchor is the `search=` id
 * on its control in ThisDevice.tsx. A setting a device does not draw now,
 * such as Full screen where the browser has none, is not offered, so Enter
 * never waits for a control that will not come.
 */

const DEVICE: Place = { panel: "menu", page: "device", where: "Menu · This device", icon: "device" };

const SIZE = inside(DEVICE, "Interface size", "size");
const THEME = inside(DEVICE, "Theme", "theme");
const SCREEN = inside(DEVICE, "Screen", "screen");
const BATTERY = inside(DEVICE, "Battery", "battery");
const MAP_DETAIL = inside(DEVICE, "Map detail", "mapDetail");
const WEATHER = inside(DEVICE, "Weather", "weather");
const SOUNDS = inside(DEVICE, "Sounds", "sounds");
const TURN_ALERTS = inside(DEVICE, TURN_ALERTS_LABEL, "turnAlerts");
const ROLLS = inside(DEVICE, "Rolls", "rolls");
const SHORTCUTS = inside(DEVICE, "Shortcuts", "shortcuts");
const SCREEN_READER = inside(DEVICE, "Screen reader", "screenReader");
const HANDLE = inside(DEVICE, "Sheet handle", "handle");
const TAB_ROW = inside(DEVICE, "Tab row", "tabRow");

/** Volume's value as its slider says it: the level, or Muted. */
const volumeNow = (role: "dm" | "player") => volumeNote({ muted: !roomSoundOnFor(roomSoundChoice(), role), volume: soundMix().volume });

/** Music and Background stand in the controls unless the server says it offers no sound files (sound/device/DeviceSound.tsx mixShown), muted too. */
const filesOffered = () => serverSound() !== "off";

/** Turn alerts show only while the server sends them, as their group does (D-261128-232). A view as a player has no search. */
const turnAlertsOffered = () => serverTurnAlertsNow() === true;
const TURN_ALERTS_NAMES = ["turn alerts", "notifications", "push", "lock screen", "buzz"];

/** The section's own place is the page with its fold: a group's where is the page's, its settings' the group's. */
const at = (group: Place): Place => ({ ...group, where: DEVICE.where });

export const DEVICE_ENTRIES: readonly CatalogEntry[] = [
  section(at(SIZE), "menu.this-device.size", "Interface size", { names: ["text size", "ui size"] }),
  // The size chosen, as the folded group says it, with the size shown where the window is too small for it.
  setting(SIZE, "menu.this-device.size.scale", "Interface size", { names: ["text size", "ui size"], valueNow: () => fitSummary(chosenUiScale(), uiScale()) }),
  section(at(THEME), "menu.this-device.theme", "Theme", { names: ["dark mode", "light mode"] }),
  setting(THEME, "menu.this-device.theme.choice", "Theme", { names: ["dark mode", "light mode", "colors"], valueNow: () => THEME_CHOICE_WORDS[themeChoice()] }),
  section(at(SCREEN), "menu.this-device.screen", "Screen", { when: () => fullscreenSupported() }),
  setting(SCREEN, "menu.this-device.screen.fullscreen", "Full screen", { names: ["fullscreen"], when: () => fullscreenSupported() }),
  section(at(BATTERY), "menu.this-device.battery", "Battery"),
  setting(BATTERY, "menu.this-device.battery.low-power", "Low power", { names: ["battery saver"], valueNow: () => onOff(lowPower()) }),
  section(at(MAP_DETAIL), "menu.this-device.map-detail", "Map detail"),
  setting(MAP_DETAIL, "menu.this-device.map-detail.images", "Map images", { names: ["map detail", "map resolution"] }),
  setting(MAP_DETAIL, "menu.this-device.map-detail.animated", ANIMATED_MAPS_LABEL, { names: ["moving maps"], when: () => serverAnimatedMapsNow() === true }),
  section(at(WEATHER), "menu.this-device.weather", "Weather"),
  setting(WEATHER, "menu.this-device.weather.mode", "Weather on the map", { names: ["weather effects"] }),
  section(at(SOUNDS), "menu.this-device.sounds", "Sounds"),
  setting(SOUNDS, "menu.this-device.sounds.volume", "Volume", { names: ["mute", "unmute", "room sound", "sound on this device"], valueNow: (ctx) => volumeNow(ctx.role) }),
  setting(SOUNDS, "menu.this-device.sounds.music", "Music volume", { when: filesOffered }),
  setting(SOUNDS, "menu.this-device.sounds.loops", "Background volume", { names: ["background sounds", "ambience"], when: filesOffered }),
  setting(SOUNDS, "menu.this-device.sounds.effects", "Effects volume", { names: ["sound effects"] }),
  setting(SOUNDS, "menu.this-device.sounds.turn", "Turn sound", { names: ["chime"], valueNow: () => onOff(isSoundOn()) }),
  setting(SOUNDS, "menu.this-device.sounds.ping", "Ping sound", { valueNow: () => onOff(soundEnabled()) }),
  section(at(TURN_ALERTS), "menu.this-device.turn-alerts", TURN_ALERTS_LABEL, { names: TURN_ALERTS_NAMES, when: turnAlertsOffered }),
  setting(TURN_ALERTS, "menu.this-device.turn-alerts.switch", TURN_ALERTS_SWITCH, {
    names: TURN_ALERTS_NAMES,
    when: turnAlertsOffered,
    valueNow: () => TURN_ALERTS_STATE_WORDS[turnAlertsState(browserSupport(), turnAlertsOn(), turnAlertsStatusNow().storage)],
  }),
  section(at(ROLLS), "menu.this-device.rolls", "Rolls"),
  setting(ROLLS, "menu.this-device.rolls.toasts", "Show others' rolls as they happen", { names: ["roll notes"] }),
  // Roll animation's switch is the searching role's Dice animation (D-261127-301).
  setting(ROLLS, "menu.this-device.rolls.animation", "Roll animation", { names: ["3d dice", "dice animation"], valueNow: (ctx) => onOff(moduleShown("diceAnimation", ctx.role)) }),
  setting(ROLLS, "menu.this-device.rolls.dice-set", "Dice set", { names: ["dice color", "dice look"] }),
  section(at(SHORTCUTS), "menu.this-device.shortcuts", "Shortcuts", { names: ["keys", "keyboard"] }),
  section(at(SCREEN_READER), "menu.this-device.screen-reader", "Screen reader", { names: ["voiceover", "talkback", "accessibility"] }),
  setting(SCREEN_READER, "menu.this-device.screen-reader.moves", "Say token moves", { names: ["announce moves", "speak moves"], valueNow: () => onOff(sayMoves()) }),
  section(at(HANDLE), "menu.this-device.handle", "Sheet handle"),
  setting(HANDLE, "menu.this-device.handle.design", "Sheet handle", { names: ["grabber"] }),
  // Offered wherever the page draws it (ThisDevice.tsx tabRole), a window that has the side panel at some smaller size too.
  section(at(TAB_ROW), "menu.this-device.tab-row", "Tab row", { names: ["tabs"], when: tabRowOfferedNow }),
  setting(TAB_ROW, "menu.this-device.tab-row.panels", "Panels that may be tabs", { names: ["tabs", "more"], when: tabRowOfferedNow }),
];
