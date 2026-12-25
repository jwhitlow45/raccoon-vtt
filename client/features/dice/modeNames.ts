import { nameShowing } from "../../lib/a11y.ts";

/** The names of the Adv and Dis chips, which start with the words the chips show, so "click Adv" finds them by voice. */
export const ADV_NAME = nameShowing("Adv", "Advantage");
export const DIS_NAME = nameShowing("Dis", "Disadvantage");

/** The two as a choice that may be empty, each named by its whole word, which holds the one that shows (kinds/Choices.tsx). */
export const ADV_OR_DIS = [
  { value: "adv", label: "Adv", title: "Advantage" },
  { value: "dis", label: "Dis", title: "Disadvantage" },
] as const;
