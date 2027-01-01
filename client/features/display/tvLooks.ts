import { KIND_COLORS } from "../../components/kinds/look.ts";
import { kindLooks } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { TV_BUTTON_HEIGHT, TV_ICON, TV_TEXT } from "./tvType.ts";

function looksAt(size: number) {
  return kindLooks(KIND_COLORS, { height: TV_BUTTON_HEIGHT * size, line: TV_BUTTON_HEIGHT * size, letters: TV_TEXT.body * size, name: TV_TEXT.body * size, side: theme.space(4) * size, hang: theme.space(4) * size, sign: TV_ICON * size });
}

/**
 * The look of every kind (lib/kindLooks.ts) at the TV's own size. The app's
 * own size, 14 px words, can't be read from the couch.
 */
export const TV_LOOKS = looksAt(1);

const made = new Map<number, typeof TV_LOOKS>([[1, TV_LOOKS]]);

/** The same at the display's Text size, for what the table reads beside the menu: a handout's bar. */
export function tvLooksAt(size: number): typeof TV_LOOKS {
  const looks = made.get(size) ?? looksAt(size);
  made.set(size, looks);
  return looks;
}
