import { useEffect, useId, useRef, useState } from "react";
import { fieldStyle } from "../../components/Field.tsx";
import { useHeld } from "../../components/Held.tsx";
import { marks } from "../../components/kinds/Type.tsx";
import { useEscapeDiscard } from "../../lib/escape.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";

/**
 * Small controls shared by the Scenes panel, the light pane and the phases
 * section. Every target is at least 44 px and every input 16 px text
 * (design 14.4). A field looks as the kinds' does (components/kinds/
 * Type.tsx).
 */

/** How wide a number's field is unless its place asks for another width, in px. */
export const NUMBER_WIDTH = 64;

/** A whole number typed in, kept as text while editing so a field can be cleared and retyped. */
export function NumberInput(props: { label: string; value: number; min: number; max: number; onChange(value: number): void; width?: number }) {
  const [text, setText] = useState(String(props.value));
  const disabled = useHeld();
  useEffect(() => setText(String(props.value)), [props.value]);
  const commit = (raw: string) => {
    const n = Math.round(Number(raw));
    if (raw.trim() === "" || !Number.isFinite(n)) {
      setText(String(props.value));
      return;
    }
    const clamped = Math.min(props.max, Math.max(props.min, n));
    setText(String(clamped));
    if (clamped !== props.value) props.onChange(clamped);
  };
  const drop = useEscapeDiscard(() => setText(String(props.value)));
  const look = marks(disabled, false);
  return (
    <input
      {...look}
      aria-label={props.label}
      {...{ [SAVED_VALUE_ATTR]: String(props.value) }}
      inputMode="numeric"
      value={text}
      disabled={disabled}
      onChange={(e) => {
        drop.onType();
        setText(e.target.value);
      }}
      onFocus={drop.onFocus}
      onBlur={(e) => (drop.blurSaves() ? commit(e.target.value) : undefined)}
      onKeyDown={(e) => {
        drop.onKeyDown(e);
        if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
      }}
      style={{ ...fieldStyle({ disabled }), ...look.style, padding: `0 ${theme.space(2)}px`, width: props.width ?? NUMBER_WIDTH, textAlign: "center" }}
    />
  );
}

/**
 * A value that sends an op while it is being dragged would flood the room,
 * so color pickers and sliders show their value at once and send it a moment
 * after the last change.
 */
export function useDebounced<T>(value: T, send: (v: T) => void, ms = 250): [T, (v: T) => void] {
  const [local, setLocal] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  const pending = useRef<{ v: T } | null>(null);
  useEffect(() => {
    if (!pending.current) setLocal(value);
  }, [value]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current) sendRef.current(pending.current.v);
    },
    [],
  );
  const set = (v: T) => {
    setLocal(v);
    pending.current = { v };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const p = pending.current;
      pending.current = null;
      if (p) sendRef.current(p.v);
    }, ms);
  };
  return [local, set];
}

/** `atOnce` is for a color in a form with a Save of its own, which sends nothing yet: a Save right after the pick takes it. */
export function ColorInput(props: { label: string; value: string; atOnce?: boolean; onChange(value: string): void }) {
  const [held, hold] = useDebounced(props.value, props.onChange);
  const [local, set] = props.atOnce ? [props.value, props.onChange] : [held, hold];
  const disabled = useHeld();
  const look = marks(disabled, false);
  return (
    <input
      {...look}
      type="color"
      aria-label={props.label}
      disabled={disabled}
      value={/^#[0-9a-fA-F]{6}$/.test(local) ? local : theme.color.white}
      onChange={(e) => set(e.target.value)}
      style={{ ...fieldStyle({ disabled }), ...look.style, width: theme.touch, height: theme.touch, padding: theme.space(0.5), flex: "none" }}
    />
  );
}

export function Slider(props: { label: string; value: number; min: number; max: number; step: number; onChange(value: number): void; format?(v: number): string }) {
  const [local, set] = useDebounced(props.value, props.onChange);
  const id = useId();
  const disabled = useHeld();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), minHeight: theme.touch, flex: 1, minWidth: 0 }}>
      <label htmlFor={id} style={{ fontSize: theme.font.body14, color: disabled ? theme.color.textDisabled : theme.color.text, flex: "none", minWidth: 72 }}>
        {props.label}
      </label>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={local}
        disabled={disabled}
        onChange={(e) => set(Number(e.target.value))}
        style={{ flex: 1, minWidth: 0, height: theme.touch, accentColor: disabled ? theme.color.textDisabled : theme.color.accent }}
      />
      <span style={{ fontSize: theme.font.small, color: disabled ? theme.color.textDisabled : theme.color.textMuted, flex: "none", minWidth: 36, textAlign: "right" }}>
        {props.format ? props.format(local) : String(local)}
      </span>
    </div>
  );
}
