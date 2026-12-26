import { Icon } from "../../components/Icon.tsx";
import { KIND_COLORS, wear } from "../../components/kinds/look.ts";
import { SIGNS, signHang } from "../../components/kinds/signs.ts";
import { kindLooks } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { TV_BUTTON_HEIGHT, TV_TEXT } from "./tvType.ts";

const TV_LOOKS = kindLooks(KIND_COLORS, { height: TV_BUTTON_HEIGHT, letters: TV_TEXT.body, side: theme.space(4) });

/**
 * A button of the display's pages: a Main, or the Go beside it, in the look
 * every one has (lib/kindLooks.ts) at the TV's own size. The app's own size,
 * 14 px words, can't be read from the couch.
 */
export function TvButton(props: { kind: "main" | "go"; children: string; submit?: boolean; busy?: boolean; disabled?: boolean; onClick?(): void }) {
  const { kind, busy } = props;
  const { style, ...marks } = wear(kind, props.disabled ? "off" : busy ? "busy" : "rest", TV_LOOKS[kind]);
  const { hang } = TV_LOOKS[kind];
  // As Press does for the app's own size, so that in a Line the letters stand on its edge and not the tap area.
  const hangs = hang > 0 ? { "--rvtt-hang-start": `${hang}px`, "--rvtt-hang-end": `${hang + signHang(SIGNS.goes, "end", theme.icon.sm)}px` } : null;
  return (
    <button
      type={props.submit ? "submit" : "button"}
      {...marks}
      data-hang={hangs ? "" : undefined}
      disabled={props.disabled}
      aria-busy={busy ? true : undefined}
      onClick={busy ? undefined : props.onClick}
      style={{ ...style, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2), ...hangs }}
    >
      {props.children}
      {kind === "go" ? <Icon name={SIGNS.goes} size="sm" /> : null}
    </button>
  );
}
