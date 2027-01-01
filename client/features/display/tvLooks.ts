import type { IconName } from "../../components/Icon.tsx";
import { KIND_COLORS } from "../../components/kinds/look.ts";
import { SIGNS } from "../../components/kinds/signs.ts";
import { kindLooks, type KindName } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import type { BarButton } from "./logic.ts";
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

/** The buttons of a handout's bar: the words, the kind and the sign of each. What steps the pages has a box, and Close, which leaves, has none. Their order is the keys' (logic.ts BAR_BUTTONS). */
export const BAR = {
  previous: { words: "Previous page", kind: "act", icon: "arrowLeft" },
  next: { words: "Next page", kind: "act", icon: "arrowRight" },
  close: { words: "Close", kind: "leave", icon: SIGNS.close },
} as const satisfies Record<BarButton, { words: string; kind: KindName; icon: IconName }>;

/** The same at the display's Text size, for what the table reads beside the menu: a handout's bar. */
export function tvLooksAt(size: number): typeof TV_LOOKS {
  const looks = made.get(size) ?? looksAt(size);
  made.set(size, looks);
  return looks;
}
