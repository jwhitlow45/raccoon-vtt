/** The parts of an element the finder reads, so a test needs no browser. */
type Spot = { closest(selector: string): Spot | null; querySelector(selector: string): HTMLElement | null };

/** Marks a creature's HP line, which takes focus from script (HpSection.tsx). */
const VITALS = "[data-hp-vitals]";
/** The words that describe the heading "Hit Points" over a quick band, in that heading's own section (HpSection.tsx HpHead). */
const SAID = "[data-hp-said]";

/**
 * Where focus goes once a control in Hit Points takes itself away, as
 * Revive, Mark dead and a Death Save do: a place that reads the HP and the
 * state as they are now, and that a second Enter does nothing to. It is the
 * HP line in the same section. The quick band (QuickBand.tsx) takes that
 * line out of the section, so then it is the band's line where the band
 * sticks and so shows. A band that scrolls away would pull the panel up from
 * the press, so there it is the heading "Hit Points" over the band, which
 * the same words describe. The token card has no sections: there it is the
 * card itself, since its field would take the undo key from the room and open
 * a phone's keyboard.
 */
export function hpFocusSpot(node: Element): HTMLElement | null {
  const from = node as unknown as Spot;
  const own = from.closest("section")?.querySelector(VITALS);
  if (own) return own;
  const host = from.closest("[data-block-header-host]");
  const said = host?.querySelector(SAID) as Spot | null | undefined;
  const card = from.closest('[role="dialog"][data-bar-mode]') as HTMLElement | null;
  return host?.querySelector('[data-quick-band="sticks"]')?.querySelector<HTMLElement>(VITALS) ?? said?.closest("section")?.querySelector("h3") ?? card;
}
