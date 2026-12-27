import { Fragment, useId, useRef, type CSSProperties } from "react";
import { useFoldMark } from "../../../components/foldMark.ts";
import { Together, TurnOn, TurnOnMark } from "../../../components/kinds/index.ts";
import { Help } from "../../../components/Panel.tsx";
import { pointerWords } from "../../../lib/pointerWords.ts";
import { theme } from "../../../lib/theme.ts";
import { partMark } from "../../modules/gate.ts";
import { useKeyHint, withKey } from "../../../state/shortcuts.ts";
import { useRoomRoleIfAny, useRoomView } from "../../../state/view.ts";
import { SOUND_MIX_DEFAULT, setSoundMix, soundMix as soundMixNow, useSoundMix, type SoundMix } from "../../device/settings.ts";
import { setSoundOn, useSoundOn } from "../../encounter/alerts.ts";
import { setSoundEnabled, usePingSound } from "../../pings/feedback.ts";
import { setRoomSound, useDeviceVolume, useServerRoomSoundState, useSoundHere, type DeviceVolume, type ServerSound, type SoundHere } from "../engine/store.ts";
import {
  ANOTHER_WINDOW,
  CANNOT_PLAY,
  deviceHelp,
  DM_PLAYS_IT,
  MUTE,
  PING_SOUND,
  PING_SOUND_HELP,
  TAP_TO_START,
  TURN_SOUND,
  TURN_SOUND_HELP,
  UNMUTE,
  VOLUME,
  volumeNote,
} from "../panel/words.ts";

/*
 * This device's sound (docs/design/design-v1-volume.md 4): one set of
 * controls for the top bar's speaker (its popover, card and sheet), This
 * device's Sounds and the Sound panel's On this device. The master Volume
 * with its mute toggle, then Music, Background and Effects, then Turn
 * sound and Ping sound, which play while muted. Mute is the stored "off"
 * of what was Room sound, and Volume a field of the stored mix.
 */

/** The speaker's and the toggle's icon: muted, low under 50%, loud from 50%. */
export function volumeIcon(v: DeviceVolume): "muted" | "volumeLow" | "volume" {
  return v.muted ? "muted" : v.volume < 50 ? "volumeLow" : "volume";
}

/**
 * What a move of the master slider does (5): a level unmutes and is kept,
 * and 0 mutes with the level the slider had when it was taken, so
 * unmuting returns there. `kept` is the stored level read at the
 * slider's pointerdown or focus, never the 0 a muted slider shows, so a
 * drag that goes up and back to 0 keeps the level from before it. Never 0:
 * a stored 0 would leave unmuting nothing to return to.
 */
export function volumeStep(kept: number, value: number): DeviceVolume {
  if (value > 0) return { muted: false, volume: value };
  return { muted: true, volume: kept > 0 ? kept : SOUND_MIX_DEFAULT.volume };
}

/**
 * The controls' one status line, or null (4, VOL-ASTRA-01): a player's
 * Only DM devices play wins, then waiting for a tap, another window, and a
 * browser that cannot play. Muted and playing say nothing here: the
 * toggle and the master's 0% show them.
 */
export function deviceSoundLine(s: { player: boolean; dmOnly: boolean; here: SoundHere }): string | null {
  if (s.player && s.dmOnly) return DM_PLAYS_IT;
  if (s.here === "tap") return TAP_TO_START;
  if (s.here === "other") return ANOTHER_WINDOW;
  if (s.here === "cannot") return CANNOT_PLAY;
  return null;
}

/** Music and Background hide only while the server says it offers no sound files, never while it is still asked or failed to answer, so the controls never jump when it answers (D-261108-367). */
export function mixShown(server: ServerSound): readonly MixKey[] {
  return server === "off" ? ["effects"] : ["music", "loops", "effects"];
}

type MixKey = Exclude<keyof SoundMix, "volume">;

const MIX_PARTS: Readonly<Record<MixKey, { label: string; search: string }>> = {
  music: { label: "Music", search: "menu.this-device.sounds.music" },
  loops: { label: "Background", search: "menu.this-device.sounds.loops" },
  effects: { label: "Effects", search: "menu.this-device.sounds.effects" },
};

/** The events that take the kept level: a gesture's start (press, focus) and its end (release). */
export function takeOn(take: () => void) {
  return { onPointerDown: take, onPointerUp: take, onFocus: take };
}

/**
 * The controls. `line` draws the status line, where nothing above already
 * says it: the Sound panel's Now playing does, except on the DM's first
 * page while the server's switch is not on. `anchored` gives them This
 * device's search ids (features/device/search.ts), which one place alone
 * may carry. `keyHint={false}` drops U from the mute toggle under a modal
 * dialog, where every key stops. `mixer={false}` leaves Volume and the
 * mix out, for This device while Sound is hidden there: Turn sound and
 * Ping sound still play, and the rest is Sound's (docs/design/design-v1-features.md 3).
 * `turnSound={false}` leaves Turn sound out, for This device, which has it
 * in its own list.
 */
export function DeviceSound(props: { line: boolean; anchored?: boolean; keyHint?: boolean; mixer?: boolean; turnSound?: boolean }) {
  const room = useRoomRoleIfAny();
  const volume = useDeviceVolume();
  const mix = useSoundMix();
  const server = useServerRoomSoundState();
  const turnSound = useSoundOn();
  const pingSound = usePingSound();
  const dmOnly = useRoomView((s) => s.view?.meta.settings.soundDmOnly === true);
  const { here } = useSoundHere();
  // U does what the toggle does, so its tooltip names the key as this device has it.
  const hint = useKeyHint("mute");
  // Under a dialog every key stops, so the Volume card and sheet name no key (D-261108-438).
  const muteKey = props.keyHint === false ? null : hint;
  const id = useId();
  // The level at the start of each gesture (D-261108-363). A pointer press or focus takes it before the slider moves, so a drag through 30 to 0 keeps the level it began at. A release takes it again for the key press that may follow, so a click that set a level and then a key press to 0 keeps that level, not the one before the click. A key press takes nothing: it starts from what the press, focus or release took.
  const kept = useRef<number | null>(null);
  const take = () => {
    kept.current = soundMixNow().volume;
  };
  const player = room?.role !== "dm";
  const line = props.line ? deviceSoundLine({ player: room?.role === "player" && !room.display, dmOnly, here }) : null;
  // Shut away in a fold of its page, the line takes the place of the fold's value.
  useFoldMark(line && pointerWords(line));
  const shown = volume.muted ? 0 : volume.volume;
  const anchor = (search: string) => (props.anchored ? search : undefined);
  const mixer = props.mixer !== false;
  const onVolume = (value: number) => {
    const next = volumeStep(kept.current ?? soundMixNow().volume, value);
    if (next.volume !== soundMixNow().volume) setSoundMix({ ...soundMixNow(), volume: next.volume });
    // Unmuting resumes the audio inside the press: a mouse's press is the gesture, and a touch drag's release unlocks through the armed listeners now the setting wants sound.
    if (next.muted !== volume.muted) setRoomSound(!next.muted);
  };
  return (
    <div data-device-sound="" style={{ display: "grid", gap: theme.space(2), minWidth: 0 }}>
      {mixer ? (
        // Sound's part of This device, in a contents box so its pieces keep the column's own gaps.
        <div {...partMark("sound")} style={{ display: "contents" }}>
          {line ? <Help tapWords>{line}</Help> : null}
          {/* One grid for the four, so the names share a column and the sliders start and end together. */}
          <div style={GRID}>
            <TurnOnMark icon={volumeIcon(volume)} title={withKey(volume.muted ? UNMUTE : MUTE, muteKey)} aria-keyshortcuts={muteKey?.aria} data-volume-mute="" on={volume.muted} onChange={() => setRoomSound(volume.muted)}>
              {MUTE}
            </TurnOnMark>
            <input
              id={`${id}-volume`}
              data-search={anchor("menu.this-device.sounds.volume")}
              aria-label={VOLUME}
              aria-describedby={`${id}-help`}
              type="range"
              min={0}
              max={100}
              step={5}
              value={shown}
              aria-valuetext={volumeNote({ muted: volume.muted, volume: shown })}
              {...takeOn(take)}
              onChange={(e) => onVolume(Number(e.target.value))}
              style={RANGE}
            />
            <span aria-hidden style={PERCENT}>
              {shown}%
            </span>
            {mixShown(server).map((key) => (
              <Fragment key={key}>
                <label htmlFor={`${id}-${key}`} style={{ fontSize: theme.font.body14, color: theme.color.text }}>
                  {MIX_PARTS[key].label}
                </label>
                <input
                  id={`${id}-${key}`}
                  data-search={anchor(MIX_PARTS[key].search)}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={mix[key]}
                  aria-valuetext={`${mix[key]}%`}
                  onChange={(e) => setSoundMix({ ...soundMixNow(), [key]: Number(e.target.value) })}
                  style={RANGE}
                />
                <span aria-hidden style={PERCENT}>
                  {mix[key]}%
                </span>
              </Fragment>
            ))}
          </div>
          <Help id={`${id}-help`}>{deviceHelp(player, mixShown(server).includes("music"))}</Help>
        </div>
      ) : null}
      {/* Alone, what stands here needs no line over it, and among the lines of This device's list one would make Ping sound a part of its own. */}
      <div style={mixer ? { paddingTop: theme.space(2), ...(props.turnSound === false ? null : { borderTop: `${theme.line.border}px solid ${theme.color.border}` }) } : undefined}>
        <Together>
          {props.turnSound === false ? null : (
            <TurnOn help={TURN_SOUND_HELP} on={turnSound} onChange={setSoundOn}>
              {TURN_SOUND}
            </TurnOn>
          )}
          <TurnOn search={anchor("menu.this-device.sounds.ping")} help={PING_SOUND_HELP} on={pingSound} onChange={setSoundEnabled}>
            {PING_SOUND}
          </TurnOn>
        </Together>
      </div>
    </div>
  );
}

const GRID: CSSProperties = { display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr) 3.2em", alignItems: "center", columnGap: theme.space(3) };
const RANGE: CSSProperties = { width: "100%", minWidth: 0, height: theme.touch, margin: 0, accentColor: theme.color.accent };
const PERCENT: CSSProperties = { fontSize: theme.font.small, color: theme.color.textMuted, textAlign: "right", fontVariantNumeric: "tabular-nums" };
