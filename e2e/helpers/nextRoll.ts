import type { Locator, Page } from "playwright-core";
import { waitFor } from "../harness.ts";

/** What the next roll takes: Adv or Dis, one or neither, and Secret beside them (features/dice/Roller.tsx RollModes). */
export type NextRoll = { adv: boolean; dis: boolean; secret: boolean };

/** The controls for the next roll that show in `scope`: the Dice panel's, or a creature card's, which has no Secret. */
export function nextRoll(scope: Locator | Page): { group: Locator; adv: Locator; dis: Locator; secret: Locator } {
  const group = scope.getByRole("group", { name: "For the next roll" }).filter({ visible: true });
  return {
    group,
    adv: group.getByRole("radio", { name: "Adv, Advantage", exact: true }),
    dis: group.getByRole("radio", { name: "Dis, Disadvantage", exact: true }),
    secret: group.getByRole("switch", { name: /^Secret, (Hide from players|Only the DM sees it)$/ }),
  };
}

export async function nextRollOf(scope: Locator | Page): Promise<NextRoll> {
  const { adv, dis, secret } = nextRoll(scope);
  return { adv: await adv.isChecked(), dis: await dis.isChecked(), secret: (await secret.count()) > 0 && (await secret.isChecked()) };
}

/** Presses one of them, which turns it over, and waits until it shows so. */
export async function pressNextRoll(scope: Locator | Page, name: "Advantage" | "Disadvantage" | "Secret"): Promise<void> {
  const { adv, dis, secret } = nextRoll(scope);
  const control = { Advantage: adv, Disadvantage: dis, Secret: secret }[name];
  const was = await control.isChecked();
  await control.click();
  await waitFor(`${name} switched`, async () => ((await control.isChecked()) !== was ? true : null));
}
