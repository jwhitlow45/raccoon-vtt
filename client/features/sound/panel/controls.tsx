import { useEffect, useId, useState, type ReactNode } from "react";
import { useHeld } from "../../../components/Held.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { GoRow, Together } from "../../../components/kinds/index.ts";
import { theme } from "../../../lib/theme.ts";
import { useRoomView } from "../../../state/view.ts";
import { usePanelShown } from "../../panels.ts";
import { useDebounced } from "../../scenes/controls.tsx";
import type { Sound } from "#shared/sound.ts";
import { nameOf, serverNow, soundsOf, soundToStop, type SoundToStopOptions } from "./state.ts";
import { lengthText, type Hearers } from "./words.ts";

/**
 * A volume for everyone (docs/design/design-v1-music.md 4.1), 0 to 100%:
 * its name over the slider, which a long name wraps, and the percent
 * beside it. A drag shows at once and sends 250 ms after the last change,
 * so it never floods the room (D-261102-470). `name` is the slider's
 * accessible name where the shown label is shorter, as under Table sound,
 * whose help says once whose volume these are
 * (docs/design/design-v1-sound-layout.md 7). It holds the shown words.
 */
export function VolumeSlider(props: { label: string; name?: string; value: number; onChange(value: number): void; trailing?: ReactNode }) {
  const [local, set] = useDebounced(props.value, props.onChange);
  const id = useId();
  const disabled = useHeld();
  const color = disabled ? theme.color.textDisabled : theme.color.text;
  return (
    <div data-sound-volume="" style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      {/* A loop's Stop sits beside its name, so every slider in the panel keeps one width. */}
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
        <label htmlFor={id} style={{ flex: 1, minWidth: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color, overflowWrap: "anywhere" }}>
          {props.label}
        </label>
        {props.trailing}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
        <Icon name="volume" size="md" style={{ color: theme.color.textMuted }} />
        <input
          id={id}
          aria-label={props.name}
          type="range"
          min={0}
          max={100}
          step={1}
          value={local}
          disabled={disabled}
          aria-valuetext={`${local}%`}
          onChange={(e) => set(Number(e.target.value))}
          style={{ flex: 1, minWidth: 0, height: theme.touch, margin: 0, accentColor: disabled ? theme.color.textDisabled : theme.color.accent }}
        />
        <span aria-hidden style={{ flex: "none", minWidth: 48, textAlign: "right", fontSize: theme.font.small, fontVariantNumeric: "tabular-nums", color: theme.color.textMuted }}>
          {local}%
        </span>
      </div>
    </div>
  );
}

/** Edit turns into Done where it stands, so it is as wide for both, and one button, so the focus stays on it through both (10). */
export const EDIT_FACES = [{ words: "Edit" }, { words: "Done" }];

/** Background's or Effects' sounds while they are edited: each row opens its sound's page. */
export function SoundRows(props: { label: string; sounds: readonly Sound[]; onOpen(sound: Sound): void }) {
  return (
    <Together label={props.label}>
      {props.sounds.map((s) => (
        <GoRow key={s.id} index detail={lengthText(s.ms)} opener={`sound-${s.id}`} onClick={() => props.onOpen(s)}>
          {nameOf(s)}
        </GoRow>
      ))}
    </Together>
  );
}

/** A subheading inside a section: Playlists, Tracks. */
export function Subhead(props: { children: ReactNode; id?: string }) {
  return (
    <h4 id={props.id} style={{ margin: 0, fontSize: theme.font.body14, fontWeight: theme.weight.strong, color: theme.color.textMuted }}>
      {props.children}
    </h4>
  );
}

/**
 * The server's time, read again every `everyMs` while `active` and the
 * panel shows: Now playing's clock steps once a second while music plays
 * (8), and nothing renders on a timer otherwise.
 */
export function useTicking(read: () => number, active: boolean, everyMs = 1000): number {
  const shown = usePanelShown();
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active || !shown) return;
    const timer = setInterval(() => setTick((n) => n + 1), everyMs);
    return () => clearInterval(timer);
  }, [active, shown, everyMs]);
  return read();
}

/** Renders again at `at`, a server time, once: the board's pressed effect ends then. */
export function useWakeAt(at: number | null, now: number): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (at === null) return;
    const wait = Math.max(0, at - now) + 20;
    const timer = setTimeout(() => setTick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [at, now]);
}

/** Whether the room has sound for Stop all sound and the X-card's Stop the sound to stop (soundToStop, with its rule for short effects), rendering again once its last effect ends. */
export function useSoundToStop(options: SoundToStopOptions = {}): boolean {
  const playing = useRoomView((s) => s.view?.playing ?? null);
  const sounds = useRoomView((s) => soundsOf(s.view));
  const serverOffset = useRoomView((s) => s.serverOffset);
  const t = serverNow({ serverOffset });
  const { now, until } = soundToStop(playing, sounds, t, options);
  useWakeAt(until, t);
  return now;
}

/**
 * Who hears what the DM sets or fires now: only the DM's devices while Only
 * DM devices play is on or the scene is blacked out, otherwise everyone.
 */
export function useHearers(): Hearers {
  return useRoomView((s) => (s.view?.meta.settings.soundDmOnly === true || s.view?.meta.view.blackout === true ? "dm" : "everyone"));
}
