import { pointerWords } from "../../lib/pointerWords.ts";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type Ref } from "react";
import { GRABBER_DESIGNS, GRABBER_TOP, grabberDesign, parseGrabber, type GrabberId } from "../../components/grabberDesigns.ts";
import { ChooseCards, ChooseLong, ChooseOne, Fold, GoRow, Parts, PickAny, Pill, Together, TurnOn } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { GrabberDrawing } from "../../components/SheetGrabber.tsx";
import { enterFullscreen, exitFullscreen, fullscreenSupported, useFullscreen } from "../../lib/fullscreen.ts";
import { thisDeviceFoldsSlot, useFolds, type ThisDeviceSection } from "../../lib/folds.ts";
import { theme } from "../../lib/theme.ts";
import { UNBOUND, type KeyMap } from "../../state/keyBindings.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomRoleIfAny } from "../../state/view.ts";
import { panelsFor, type PanelDef, type PanelProps } from "../panels.ts";
import { tabRowOfferedNow, useLayoutSize } from "./layout.ts";
import { keyText, setShortcutSheet, useKeyHint, useShortcutKeys, withKey } from "../../state/shortcuts.ts";
import { useDeviceVolume } from "../sound/engine/store.ts";
import { DeviceSound } from "../sound/device/DeviceSound.tsx";
import { TURN_SOUND, TURN_SOUND_HELP } from "../sound/panel/words.ts";
import { setSoundOn, useSoundOn } from "../encounter/alerts.ts";
import { diceLoader } from "../dice/throw/hooks.ts";
import { useWeatherStillReason, WEATHER_CARDS } from "../weather/store.ts";
import { useDeviceStillReason } from "../animmap/AnimMapController.tsx";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { ANIMATED_MAPS_CHOICES, ANIMATED_MAPS_HELP, ANIMATED_MAPS_LABEL, ANIMATED_MAPS_WORDS, deviceStillHelp, LOW_POWER_HELP, type AnimatedMapsChoice } from "../animmap/words.ts";
import { DiceSetPicker } from "./DiceSetPicker.tsx";
import { TurnAlertsSwitch } from "../turnAlerts/TurnAlertsGroup.tsx";
import { useServerTurnAlerts } from "../turnAlerts/server.ts";
import { FeaturesRow, useDiceAnimationSwitch } from "../modules/FeaturesPage.tsx";
import { HiddenHere, Module, useModule } from "../modules/Gate.tsx";
import { usePreview } from "../dm/previewContext.ts";
import { MAP_IMAGE_WORDS, deviceSummaries } from "./summaries.ts";
import type { MenuPageStore } from "../../panels/menuPage.ts";
import { fitNote } from "./fit.ts";
import {
  setAnimatedMaps,
  setLowPower,
  setMapDetail,
  setRollToasts,
  setSayMoves,
  setSheetHandle,
  setTabRow,
  inTabRow,
  tabRow as tabRowNow,
  useTabRow,
  withTabKept,
  type TabRow,
  type TabRowRole,
  setUiScale,
  setThemeChoice,
  setWeatherMode,
  THEME_CHOICE_WORDS,
  THEME_CHOICES,
  UI_SCALES,
  uiScaleLabel,
  useAnimatedMaps,
  useChosenUiScale,
  useLowPower,
  useMapVariant,
  useRollToastsOn,
  useSayMoves,
  useSheetHandle,
  useThemeChoice,
  useUiScale,
  useWeatherMode,
  type ThemeChoice,
  type UiScale,
} from "./settings.ts";

/*
 * The help below names a key as this device has it. A shortcut can have no
 * key, where a change took its default (state/keyBindings.ts keysInEffect),
 * and then the help says so, as the sheet's "No key" does, rather than
 * leave a gap where the key would be (ISO5P2-OPUS-1).
 */

/** Say token moves' help (fresh-eyes announce section 4). */
const SAY_MOVES_HELP = 'A screen reader says where a creature or object moves, by column and row, as "Goblin 2 moved to D6." Hit points and life changes are always said.';

/** Full screen's help, with its key as this device has it. */
export function fullscreenHelp(keys: KeyMap): string {
  const key = keys.fullscreen === UNBOUND ? null : keyText("fullscreen", keys);
  return `The room fills the whole screen, without the browser's bars. ${key ? `With a keyboard, ${key} turns it on and off.` : "Its shortcut has no key on this device."}`;
}

/** The room above and under a line of the list that does not fold, as much as a part that folds has. */
const UNLINED: CSSProperties = { paddingBlock: theme.space(1), minWidth: 0 };
/** A setting that is one switch stands in the list itself, under the line that parts it from what is above, as a part that folds does. */
const LINED: CSSProperties = { ...UNLINED, borderTop: `${theme.line.border}px solid ${theme.color.border}` };

/**
 * Menu, This device (docs/design/design-v1-dm-tools.md 2.7): what belongs to this
 * device alone and is kept on it, never in the room. Each setting takes
 * effect at once, here and on the map behind the menu. Features comes
 * first, opening its own subpage through `onFeatures`
 * (docs/design/design-v1-features.md 5): a table display has none, and
 * neither has "view as a player", whose parts all show (D-261127-126).
 *
 * Whoever comes here can name the one thing they came for. A setting that is
 * one switch is one tap in the list, and one with more to it is a part that
 * folds, with its value on its line. Every part starts folded at every
 * width, so the list is one look long, and stays mounted while folded, so a
 * picker's state lasts through a fold.
 */
export default function ThisDevice(props: PanelProps & { onFeatures?(): void; keptFocus?: KeptFocusRecord }) {
  const scope = useRoomScope();
  const scale = useChosenUiScale();
  const shownScale = useUiScale();
  const fitLine = useSaidAfterMount(fitNote(scale, shownScale));
  const fitId = useId();
  const lowPower = useLowPower();
  const variant = useMapVariant();
  const rollToasts = useRollToastsOn();
  const sayMovesOn = useSayMoves();
  const turnSound = useSoundOn();
  // Roll animation's switch is the role's Dice animation now (D-261127-301), and Weather and Sound hide their rows here with their parts.
  const diceAnimation = useDiceAnimationSwitch();
  const weatherShown = useModule("weather");
  const soundShown = useModule("sound");
  const preview = usePreview() !== null;
  const dice = useSyncExternalStore(diceLoader.subscribe, diceLoader.state, diceLoader.state);
  const fullscreen = useFullscreen();
  // The keys the help below names, as this device has them.
  const keys = useShortcutKeys();
  const sheetKey = useKeyHint("sheet");
  const handle = useSheetHandle();
  const weather = useWeatherMode();
  const weatherStill = useWeatherStillReason();
  const themeChoice = useThemeChoice();
  const themeHelp = useId();
  const animatedMapsOn = useServerAnimatedMaps();
  const animatedMaps = useAnimatedMaps();
  const animatedStill = useDeviceStillReason();
  const volume = useDeviceVolume();
  const alertsSent = useServerTurnAlerts();
  const fold = useFolds(thisDeviceFoldsSlot);
  // The side panel has its row of tabs from 900 px up only. The setting shows wherever some size gives this window one (layout.ts tabRowOfferedNow, read again as the layout size changes), so an upright phone never sees it with nothing to change. A table display has no side panel.
  const wide = useLayoutSize().width >= theme.layout.wideMinWidth;
  const room = useRoomRoleIfAny();
  const tabRole: TabRowRole | null = room && !room.display && tabRowOfferedNow() ? room.role : null;
  const tabPanels = tabRole ? panelsFor(tabRole, true, { clock: true, sound: true }) : [];
  const keptFocus = useKeptFocus(props.keptFocus, wide, tabPanels);
  const tabRowHere = useTabRow();
  const summary = deviceSummaries({
    scale,
    shownScale,
    theme: themeChoice,
    lowPower,
    variant,
    animatedMaps: animatedMapsOn ? animatedMaps : null,
    weather,
    weatherShown,
    weatherHeld: weatherStill !== null,
    animatedHeld: animatedStill !== null,
    volume,
    soundShown,
    diceAnimation: diceAnimation.on,
    handle,
    tabsLeftOut: tabRole ? tabPanels.filter((p) => !inTabRow(tabRowHere, tabRole, p)).length : 0,
  });
  const part = (key: ThisDeviceSection) => ({ ...fold(key), keep: true, value: summary[key] });
  const features = props.onFeatures && room && !room.display && !preview ? props.onFeatures : null;
  return (
    <Parts>
      <div>
        {features ? (
          <div style={UNLINED}>
            <FeaturesRow onOpen={features} />
          </div>
        ) : null}
        <Fold title="Interface size" {...part("size")} search="menu.this-device.size">
          <Help>The bars, panels and the names and marks on tokens. The map keeps its own zoom: pinch or use the wheel.</Help>
          {/* Gapped only while the line holds words, so its empty status element takes no room. */}
          <div ref={keptFocus.size} style={{ display: "grid", gap: fitLine ? theme.space(1) : 0, minWidth: 0 }}>
            {/* The size chosen stays checked where the room shows a smaller one, so a turned phone never moves the choice under its user. */}
            <ChooseOne<UiScale>
              label="Interface size"
              search="menu.this-device.size.scale"
              fill
              describedBy={fitLine ? fitId : undefined}
              value={scale}
              choices={UI_SCALES.map((s) => ({ value: s, label: uiScaleLabel(s) }))}
              onChange={setUiScale}
            />
            {/* Its words come a frame after This device mounts (useSaidAfterMount): a status inserted with its words is often not announced (VoiceOver on iOS). Unfolding the part still inserts it with them, since the person unfolding then reads the line in place. */}
            <div role="status">{fitLine ? <Help id={fitId}>{fitLine}</Help> : null}</div>
          </div>
        </Fold>
        <ThemeSection value={themeChoice} helpId={themeHelp} fold={part("theme")} />
        {/* Where the browser can, so not on iPhone Safari (lib/fullscreen.ts). Here too, since a phone's top bar has no room for the button and a touch screen may have no keyboard. */}
        {fullscreenSupported() ? (
          <div style={LINED}>
            <TurnOn search="menu.this-device.screen.fullscreen" help={fullscreenHelp(keys)} on={fullscreen} onChange={(on) => void (on ? enterFullscreen() : exitFullscreen())}>
              Full screen
            </TurnOn>
          </div>
        ) : null}
        <div style={LINED}>
          <TurnOn
            search="menu.this-device.battery.low-power"
            help={
              animatedMapsOn
                ? LOW_POWER_HELP
                : "Draws the map at a lower resolution, skips small animations, keeps weather still and shows rolls without dice, to save battery on long sessions. Text on the map looks softer."
            }
            on={lowPower}
            onChange={setLowPower}
          >
            Low power
          </TurnOn>
        </div>
      </div>
      <div>
        <Fold title="Map" {...part("map")} search="menu.this-device.map">
          <ChooseCards
            legend="Map images"
            search="menu.this-device.map-detail.images"
            help={lowPower ? "Low power loads the phone size on every device." : undefined}
            value={lowPower ? "mobile" : variant}
            disabled={lowPower}
            options={[
              { value: "mobile", label: MAP_IMAGE_WORDS.mobile, help: "Up to 4096 pixels across. Loads faster and needs less memory." },
              { value: "full", label: MAP_IMAGE_WORDS.full, help: "Sharper on a large screen. A big map can be too much for a phone." },
            ]}
            onChange={setMapDetail}
          />
          {/* Hidden while the server's switch is off, since no map can move then (docs/design/design-v1-animated-maps.md 4.4). */}
          {animatedMapsOn ? (
            <ChooseCards<AnimatedMapsChoice>
              legend={ANIMATED_MAPS_LABEL}
              search="menu.this-device.map-detail.animated"
              // Only while Moving is chosen: Still already shows the still.
              help={animatedMaps === "moving" && animatedStill ? deviceStillHelp(animatedStill) : undefined}
              value={animatedMaps}
              options={ANIMATED_MAPS_CHOICES.map((c) => ({ value: c, label: ANIMATED_MAPS_WORDS[c], help: ANIMATED_MAPS_HELP[c] }))}
              onChange={setAnimatedMaps}
            />
          ) : null}
          {weatherShown ? (
            <Module id="weather">
              <ChooseCards
                legend="Weather on the map"
                search="menu.this-device.weather.mode"
                // Only while Moving is chosen: Still and Off already keep it still.
                help={weather === "moving" && weatherStill ? weatherStill : undefined}
                value={weather}
                options={WEATHER_CARDS}
                onChange={setWeatherMode}
              />
            </Module>
          ) : (
            <HiddenHere home="thisDevice" />
          )}
        </Fold>
        <Fold title="Sounds" {...part("sounds")} search="menu.this-device.sounds">
          <DeviceSound line anchored turnSound={false} mixer={soundShown} />
        </Fold>
        <div style={LINED}>
          <TurnOn search="menu.this-device.sounds.turn" help={TURN_SOUND_HELP} on={turnSound} onChange={setSoundOn}>
            {TURN_SOUND}
          </TurnOn>
        </div>
        {/* Only while the server sends turn alerts (D-261128-232), and never on a table display or in a DM's view as a player, which play in no room as this device. */}
        {alertsSent && room && !room.display && !preview ? (
          <div style={LINED}>
            <TurnAlertsSwitch />
          </div>
        ) : null}
        <Fold title="Rolls" {...part("rolls")} search="menu.this-device.rolls">
          <Together>
            <TurnOn search="menu.this-device.rolls.toasts" help="A short note for each roll someone else makes, while the Dice panel is not on screen." on={rollToasts} onChange={setRollToasts}>
              Show others' rolls as they happen
            </TurnOn>
            <TurnOn
              search="menu.this-device.rolls.animation"
              help={
                dice === "no-webgl"
                  ? "This device cannot draw the dice, so the result shows at once."
                  : lowPower
                    ? "Low power shows each result at once, without dice."
                    : pointerWords("Your own rolls in the Dice panel and from stat blocks throw dice that land on the result in about a second. A tap or a key shows it at once.")
              }
              on={diceAnimation.on}
              onChange={diceAnimation.set}
            >
              Roll animation
            </TurnOn>
          </Together>
          <DiceSetPicker />
        </Fold>
      </div>
      <div>
        <div style={LINED}>
          <GoRow line detail="Every key, and what Shift, Ctrl and Space do with the mouse" search="menu.this-device.shortcuts" keys={sheetKey ? { title: withKey("Shortcuts", sheetKey), aria: sheetKey.aria } : undefined} onClick={() => setShortcutSheet(scope, true)}>
            Shortcuts
          </GoRow>
        </div>
        <div style={LINED}>
          <TurnOn search="menu.this-device.screen-reader.moves" help={SAY_MOVES_HELP} on={sayMovesOn} onChange={setSayMoves}>
            Say token moves
          </TurnOn>
        </div>
        <Fold title="Sheet handle" {...part("handle")} search="menu.this-device.handle">
          <ChooseLong
            label="Shape"
            search="menu.this-device.handle.design"
            hint="The mark at the top of a phone's sheets that shows you can swipe them. It fills with your color as you pull one, fully when letting go would move it."
            value={handle}
            onChange={(e) => setSheetHandle(parseGrabber(e.target.value))}
          >
            {GRABBER_DESIGNS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </ChooseLong>
          <SheetHandlePreview id={handle} />
        </Fold>
        {tabRole ? <TabRowSection picks={keptFocus.tabRow} role={tabRole} panels={tabPanels} row={tabRowHere} wide={wide} fold={part("tabRow")} /> : null}
      </div>
    </Parts>
  );
}

/**
 * Words held back for one frame after This device mounts, so a status
 * that mounts with the page is in it empty before words arrive
 * (D-261220-039). This device remounts in the other tree when a fit also
 * moves the layout across 900 px, as 1440 x 900 at 200% made 590 px tall
 * does, and there the line would otherwise come in a status inserted with
 * its words (SOL-F4-BUILD-001). After that frame the words follow at once.
 * A part folded at mount and unfolded later gets its status with the
 * words already in it: unfolding is how the person comes to read the
 * line, so there is nothing to announce then.
 */
function useSaidAfterMount(words: string | null): string | null {
  const [live, setLive] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return live ? words : null;
}

/** The Menu's record of focus on this page across a crossing of 900 px (panels/menuPage.ts). */
export type KeptFocusRecord = Pick<MenuPageStore, "watchFocus" | "focusMarks" | "settleFocus" | "focusWanted" | "takeFocus">;

/**
 * Hands focus back to the checked Interface size radio, or to the Tab row
 * pill for the same panel, when this page mounts in the other tree after a
 * change of size, or a resize, moved the layout across 900 px with focus
 * there (D-261220-038, D-261222-127). The Menu records that while this
 * tree still holds focus. The control takes it a frame later, since the
 * panel's host moves focus to the page's title once the Menu publishes its
 * header, after this mount (features/panels.ts useSubpageFocus). After
 * each of its renders, a page still standing on the side a newer crossing
 * went to drops that crossing's record, which no remount will take
 * (menuPage.ts settleFocus). `wide` is the side this page stands on, and
 * `panels` Tab row's, in the order of its pills. Hands back the refs for
 * the boxes around the two.
 */
function useKeptFocus(record: KeptFocusRecord | undefined, wide: boolean, panels: readonly PanelDef[]) {
  const size = useRef<HTMLDivElement>(null);
  const tabRow = useRef<HTMLDivElement>(null);
  const latest = useRef(panels);
  useLayoutEffect(() => {
    latest.current = panels;
  });
  const pills = () => [...(tabRow.current?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]") ?? [])];
  const [mountedAfter] = useState(() => record?.focusMarks() ?? 0);
  useEffect(
    () =>
      record?.watchFocus(() => {
        if (size.current?.contains(document.activeElement)) return { on: "size" };
        const panel = latest.current[pills().findIndex((pill) => pill === document.activeElement)];
        return panel ? { on: "tabRow", panel: panel.id } : null;
      }),
    [record],
  );
  useLayoutEffect(() => record?.settleFocus(mountedAfter, wide));
  useLayoutEffect(() => {
    if (!record?.focusWanted()) return;
    const frame = requestAnimationFrame(() => {
      const kept = record.takeFocus();
      if (kept?.on === "size") size.current?.querySelector<HTMLInputElement>("input[type=radio]:checked")?.focus();
      else if (kept) pills()[latest.current.findIndex((p) => p.id === kept.panel)]?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [record]);
  return { size, tabRow };
}

/** Tab row's help, which is also its description. */
export const TAB_ROW_HELP = "Pick the panels that may be tabs. The rest stay in More.";

/** Under it while this layout has no side panel, where the pills change nothing yet. */
export const TAB_ROW_NARROW = "At this interface size the panels open from Panels. The tab row shows beside the map at a smaller size.";

/**
 * Tab row (docs/design/design-v1-qol.md 3, Q10, D-261106-178): one pill for each of the
 * role's panels, all picked at first but Chat, which has a button in the
 * top bar, so the row is the registry's until the DM takes one out. A
 * panel taken out stays in More, and the row holds the picked ones in the
 * registry's order, as many as fit (pages/tabFit.ts). Only these pills move a tab, never use. Under 900 px
 * they keep working for when the side panel is back, and a line says so.
 */
export function TabRowSection(props: { picks?: Ref<HTMLDivElement>; role: TabRowRole; panels: readonly PanelDef[]; row: TabRow; wide: boolean; fold: PartFold }) {
  const helpId = useId();
  return (
    <Fold title="Tab row" {...props.fold} search="menu.this-device.tab-row">
      <Help id={helpId}>{TAB_ROW_HELP}</Help>
      {props.wide ? null : <Help>{TAB_ROW_NARROW}</Help>}
      <div ref={props.picks} data-search="menu.this-device.tab-row.panels">
        <PickAny label="Panels that may be tabs" describedBy={helpId}>
          {props.panels.map((p) => {
            const picked = inTabRow(props.row, props.role, p);
            return (
              // From the stored row, not this render's, so two quick taps never lose one.
              <Pill key={p.id} picked={picked} onClick={() => setTabRow(withTabKept(tabRowNow(), props.role, p, !picked))}>
                {p.title}
              </Pill>
            );
          })}
        </PickAny>
      </div>
    </Fold>
  );
}

/** What a part of This device takes from its page: whether it is open, and its value. */
export type PartFold = Omit<Parameters<typeof Fold>[0], "title" | "children" | "search">;

/** The Theme section's help, which is also the choice's description. */
export const THEME_HELP = "Auto follows this device's own light or dark setting. The map, the fog, the dice tray and the table display stay dark in Light too.";

/**
 * Theme (docs/design/design-v1-light-theme.md 4.1): Dark, Light or Auto,
 * in the Interface size row's component, so the three share one row as
 * its sizes do. A pick recolors the page at once (lib/scheme.ts), and
 * every other open window of the app follows it.
 */
export function ThemeSection(props: { value: ThemeChoice; helpId: string; fold: PartFold }) {
  return (
    <Fold title="Theme" {...props.fold} search="menu.this-device.theme">
      <Help id={props.helpId}>{THEME_HELP}</Help>
      <ChooseOne<ThemeChoice>
        label="Theme"
        search="menu.this-device.theme.choice"
        fill
        describedBy={props.helpId}
        value={props.value}
        choices={THEME_CHOICES.map((c) => ({ value: c, label: THEME_CHOICE_WORDS[c] }))}
        onChange={setThemeChoice}
      />
    </Fold>
  );
}

/** The preview's band, and how far below its top the sheet's top edge rises in it: room for the tallest design under its 5 px. */
const PREVIEW_HEIGHT = 32;
const PREVIEW_SHEET_TOP = theme.space(2);

/**
 * The chosen handle at its real size, so the choice shows without opening
 * a sheet (docs/design/design-v1-sheet-swipe.md 4.8): drawn as a sheet's top edge
 * rising over the map's ground, with the handle where a sheet puts it, 5 px
 * under that edge inside its border, in its color at rest. One picture to
 * a screen reader, which already hears the choice from the select.
 */
function SheetHandlePreview(props: { id: GrabberId }) {
  const design = grabberDesign(props.id);
  return (
    <div
      role="img"
      aria-label={`${design.name} on a sheet`}
      style={{ position: "relative", height: PREVIEW_HEIGHT, overflow: "hidden", borderRadius: theme.radius.md, background: theme.color.bg }}
    >
      <div
        style={{
          position: "absolute",
          inset: `${PREVIEW_SHEET_TOP}px ${theme.space(3)}px 0`,
          background: theme.color.surface,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          borderBottom: "none",
          borderRadius: `${theme.radius.lg}px ${theme.radius.lg}px 0 0`,
        }}
      >
        <GrabberDrawing design={design} attrs={{ "data-grabber-preview": "" }} style={{ position: "absolute", top: GRABBER_TOP, left: "50%", marginLeft: -design.width / 2, color: theme.color.controlBorder }} />
      </div>
    </div>
  );
}
