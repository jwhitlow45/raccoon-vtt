import type { Locator, Page } from "playwright-core";
import { PRESS_AGAIN_MS } from "../../client/lib/pressAgain.ts";
import { sleep } from "../harness.ts";

/** Longer than a list whose rows have just moved refuses a press (client/lib/pressAgain.ts), with room for a page drawn late. */
export const PRESS_SETTLED_MS = PRESS_AGAIN_MS + 50;

/**
 * Waits until a list whose rows have just moved takes a press again, for a
 * step that presses twice in it. A question's answer, such as Finish the Long
 * Rest, takes none for as long after it came up or its words changed
 * (client/components/useAnswers.ts).
 */
export function pressSettled(): Promise<void> {
  return sleep(PRESS_SETTLED_MS);
}

/** Presses a Remove that asks with its own words, then answers its question once that takes a press (client/components/kinds/Remove.tsx). */
export async function removeTwice(scope: Locator | Page, name: string): Promise<void> {
  await scope.getByRole("button", { name, exact: true }).click();
  const question = scope.getByRole("button", { name: `${name}?`, exact: true });
  await question.waitFor();
  await pressSettled();
  await question.click();
}

/** Waits until a roll's Apply to chips in `row` take a press: one just after they came may be meant for what stood there before, and does nothing (features/dice/ApplyTo.tsx). */
export async function chipsReady(row: Locator): Promise<void> {
  await row.getByRole("group", { name: "Apply to" }).waitFor();
  await pressSettled();
}

/**
 * Presses a scene's row in the Scenes panel. The list takes no press for a
 * moment after the players moved or a scene in it came or went, which a
 * script does right before (client/features/scenes/SceneList.tsx).
 */
export async function pressScene(row: Locator): Promise<void> {
  await row.waitFor();
  await pressSettled();
  await row.click();
}
