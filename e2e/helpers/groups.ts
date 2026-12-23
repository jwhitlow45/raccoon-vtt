import type { Locator, Page } from "playwright-core";
import { waitFor } from "../harness.ts";

/**
 * The line of a part that folds, by its name alone. Shut, a Fold also says
 * its value there ("Theme Dark", client/components/kinds/Open.tsx OpenLine).
 */
export function foldLine(panel: Locator | Page, name: string): Locator {
  const words = panel.locator("[data-words]").filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });
  return panel.getByRole("button", { name, exact: true }).or(words.locator('xpath=ancestor::button[@data-kind="openLine"]')).first();
}

/** A part that folds, its line and what is in it (client/components/kinds/Parts.tsx Fold). */
export function foldPart(panel: Locator | Page, name: string): Locator {
  return foldLine(panel, name).locator("xpath=ancestor::*[self::h2 or self::h3 or self::h4][1]/..");
}

/** Opens the DM panel's Preview and, in it, the room as `who` sees it: a player by name, "the party" or "the TV", or the player it has picked. */
export async function previewAs(panel: Locator | Page, who?: string): Promise<void> {
  await openGroup(panel, "Preview");
  if (who === "the party" || who === "the TV") return panel.getByRole("button", { name: `View as ${who}`, exact: true }).click();
  if (who) await panel.getByRole("combobox", { name: "View as a player" }).selectOption({ label: who });
  await panel.getByRole("button", { name: /^View as (?!the party$|the TV$)/ }).click();
}

/** What a part that is shut says it holds, or nothing where it says none or is open. */
export async function foldValue(fold: Locator): Promise<string> {
  if ((await fold.getAttribute("aria-expanded")) === "true") return "";
  return ((await fold.locator("[data-words]").allTextContents())[1] ?? "").trim();
}

/** Every part of a panel or a page that is shut. */
export const SHUT = 'button[data-kind="openLine"][aria-expanded="false"]';

/**
 * Opens a panel's group (components/kinds Fold) by its fold's name, as
 * the viewer's own tap would, where it starts folded: the Token panel's
 * Image, Notes and Position, or a group on a surface whose setup folds on a
 * phone. Only for a tap the test stands in for. A group a request, a paste,
 * a waiting upload or a start that reads the room should open is asserted
 * open by itself, never opened here (docs/design/design-v1-panel-groups.md 11).
 */
export async function openGroup(panel: Locator | Page, name: string): Promise<void> {
  const fold = foldLine(panel, name);
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  await waitFor(`${name} open`, async () => ((await fold.getAttribute("aria-expanded")) === "true" ? true : null), 3000);
}

/**
 * Opens a creature's stat block and in it the part with its ability boxes,
 * which this device may have shut before.
 */
export async function openStatBlock(panel: Locator): Promise<void> {
  const fold = foldLine(panel, "Stat block");
  await fold.waitFor();
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
  const abilities = foldLine(panel, "Abilities and skills");
  const grid = panel.locator("[data-ability-grid]").first();
  await abilities.or(grid).first().waitFor();
  if ((await abilities.count()) > 0 && (await abilities.getAttribute("aria-expanded")) !== "true") await abilities.click();
  await grid.waitFor();
}

/** The pencil in a creature's hit points that opens its Max HP and Temp HP fields, until it is pressed again. */
export function hpPencil(panel: Locator): Locator {
  return panel.getByRole("button", { name: "Edit Max HP and Temp HP", exact: true }).first();
}

/** Opens a creature's Max HP and Temp HP fields. A creature with no HP yet has its Max HP field with no pencil. */
export async function openHpFields(panel: Locator): Promise<void> {
  const pencil = hpPencil(panel);
  const lone = panel.getByText("No HP yet.", { exact: true });
  await pencil.or(lone).first().waitFor();
  if (await lone.isVisible()) return;
  if ((await pencil.getAttribute("aria-expanded")) !== "true") await pencil.click();
}

/** A section of a panel by its own heading. */
export function sectionIn(scope: Locator, heading: string): Locator {
  return scope.locator(`xpath=.//section[*[self::h3 or self::h4][normalize-space()="${heading}"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="${heading}"]]`);
}
