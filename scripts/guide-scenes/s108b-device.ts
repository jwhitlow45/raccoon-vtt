import { foldPart, openGroup } from "../../e2e/helpers/groups.ts";

// This device on a phone: Sheet handle open, with its choice and the strip that previews it, above the toolbar.
export default async (c: any) => {
  const state = await c.state.dmContext.storageState();
  const ctx = await c.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: state });
  const page = await ctx.newPage();
  try {
    const id = c.state.roomId;
    await page.goto(`${c.origin}/r/${id.slice(0, 4)}-${id.slice(4)}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: /^Panels/ }).first().tap();
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Menu", exact: true }).first().tap();
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: /^This device/ }).first().tap();
    await page.waitForTimeout(800);
    await openGroup(page, "Sheet handle");
    await page.waitForTimeout(400);
    await foldPart(page, "Sheet handle").evaluate((el: any) => {
      for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 2) e.scrollTop = e.scrollHeight;
    });
    await page.waitForTimeout(500);
    await c.shot(page, "gp5-sheet-handle");
    return (await page.getByRole("dialog").last().innerText().catch(() => "")).slice(-300);
  } finally {
    await ctx.close();
  }
};
