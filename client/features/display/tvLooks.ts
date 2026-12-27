import { KIND_COLORS } from "../../components/kinds/look.ts";
import { kindLooks } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { TV_BUTTON_HEIGHT, TV_ICON, TV_TEXT } from "./tvType.ts";

/**
 * The look of every kind (lib/kindLooks.ts) at the TV's own size. The app's
 * own size, 14 px words, can't be read from the couch.
 */
export const TV_LOOKS = kindLooks(KIND_COLORS, { height: TV_BUTTON_HEIGHT, line: TV_BUTTON_HEIGHT, letters: TV_TEXT.body, name: TV_TEXT.body, side: theme.space(4), hang: theme.space(4), sign: TV_ICON });
