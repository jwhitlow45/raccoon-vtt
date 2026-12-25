import type { Locator, Page } from "playwright-core";

/**
 * The bonus of one roll of a creature whose numbers the viewer lacks
 * (features/dice/BonusPopover.tsx): its popover, named for the roll, its
 * field and its Roll.
 */
export function bonusPopover(page: Page, roll: string): { box: Locator; field: Locator; send: Locator } {
  const box = page.getByRole("dialog", { name: new RegExp(`^${roll}(, |$)`) });
  return { box, field: box.getByRole("textbox", { name: `Bonus for ${roll}`, exact: true }), send: box.getByRole("button", { name: /^Roll/ }) };
}

/** Types the bonus of the roll `button` makes and closes the popover with nothing sent, so the button rolls by it from then on. */
export async function keepBonus(page: Page, button: Locator, roll: string, text: string): Promise<void> {
  const { box, field } = bonusPopover(page, roll);
  await button.click();
  await field.fill(text);
  await field.press("Escape");
  await box.waitFor({ state: "detached" });
}
