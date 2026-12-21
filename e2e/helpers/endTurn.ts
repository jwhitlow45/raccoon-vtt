import type { Locator } from "playwright-core";
import { expandBar, waitFor, wholeInReach } from "../harness.ts";

/** Where a player's own token bar drew End turn on their turn (endTurnInBar), or null where neither row holds it. */
export type EndTurnPlace = "the quick row" | "the play row, by the strip's scroll" | "the play row, by Expand" | "the play row" | null;

/**
 * Finds End turn in a player's own token bar on their turn, by one rule
 * for the alignment sweep and the reach sweep alike
 * (docs/design/design-v1-qol.md 3, Q6): the strip draws it in its quick
 * row where it fits after the HP entry (canvas/barButtons.ts restFit),
 * one line or stacked, and else it is in the play row, which the strip
 * reaches by its own scroll where it scrolls and by Expand where it rests.
 * A play row's End turn may stand past the window's foot (at 390 x 844 at
 * 150% the expanded bar has it at y 941), so it is scrolled into view, and
 * there it must take a tap. A bar that is no strip holds no End turn: the
 * turn band's stands for it.
 *
 * Either form in the quick row that does not fit is laid out unseen
 * (`visibility: hidden`), so only what shows counts. With `restore`, a bar
 * this expanded is collapsed again and its scroll put back, so a check
 * that follows sees the bar as it stood.
 */
export async function endTurnInBar(bar: Locator, opts: { restore?: boolean } = {}): Promise<{ place: EndTurnPlace; reached: boolean }> {
  const state = await bar.getAttribute("data-bar-state");
  if (state === null) return { place: null, reached: false };
  const named = { name: /End turn$/ };
  const quick = bar.locator("[data-rest-row]").getByRole("button", named).filter({ visible: true });
  if (state !== "expanded" && (await quick.count()) > 0) return { place: "the quick row", reached: await wholeInReach(quick.first()) };
  if (state === "rest" && (await bar.getByRole("button", { name: "Expand", exact: true }).count()) === 0) return { place: null, reached: false };
  const scroller = bar.locator("[data-bar-scroll]").first();
  const scrolledTo = (await scroller.count()) > 0 ? await scroller.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop) : null;
  if (state === "rest") await expandBar(bar);
  const place: EndTurnPlace = state === "scrolls" ? "the play row, by the strip's scroll" : state === "rest" ? "the play row, by Expand" : "the play row";
  try {
    const play = bar.locator('[data-bar-row="play"]').getByRole("button", named).filter({ visible: true });
    if ((await play.count()) === 0) return { place: null, reached: false };
    await play.first().scrollIntoViewIfNeeded();
    return { place, reached: await wholeInReach(play.first()) };
  } finally {
    if (opts.restore) {
      if (state === "rest") {
        await bar.getByRole("button", { name: "Collapse", exact: true }).click();
        await waitFor("the strip to rest again", async () => ((await bar.getAttribute("data-bar-state")) === "rest" ? true : null), 5_000);
      } else if (scrolledTo !== null) await scroller.evaluate((el, top) => ((el as unknown as { scrollTop: number }).scrollTop = top), scrolledTo);
    }
  }
}
