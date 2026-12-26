import { theme } from "../lib/theme.ts";

/**
 * The 46 x 28 track with its 20 px knob. On: the accent, with the knob in
 * `onAccent`, which accentFor keeps at 4.5:1 for any member color. Off: a
 * raised track with a `controlBorder` outline, which identifies the
 * control at 3:1. Disabled: a quiet outline and a dim knob, still at its
 * on or off end, so the state stays readable.
 */
export function SwitchTrack(props: { on: boolean; disabled?: boolean }) {
  const { on, disabled } = props;
  const track = disabled
    ? { background: theme.color.surfaceRaised, borderColor: theme.color.border }
    : on
      ? { background: theme.color.accent, borderColor: theme.color.accent }
      : { background: theme.color.surfaceRaised, borderColor: theme.color.controlBorder };
  const knob = disabled ? theme.color.textDisabled : on ? theme.color.onAccent : theme.color.textMuted;
  return (
    <span
      aria-hidden
      style={{
        flex: "none",
        position: "relative",
        width: 46,
        height: 28,
        borderRadius: theme.radius.pill,
        borderWidth: theme.line.border,
        borderStyle: "solid",
        ...track,
        transition: "background 120ms",
      }}
    >
      <span
        data-knob=""
        style={{
          position: "absolute",
          top: 3,
          left: on ? 21 : 3,
          width: 20,
          height: 20,
          borderRadius: theme.radius.round,
          background: knob,
          transition: "left 120ms",
        }}
      />
    </span>
  );
}
