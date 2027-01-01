// phone-strip.webp: the DM's phone held upright on the forest road, the goblins in the middle of the map, and Goblin
// Warrior 2 tapped: its action bar rests as a strip at the map's foot with its name, AC and HP, the HP entry and the quick row.
export default async (c: any) => {
  const state = await c.state.dmContext.storageState();
  const ctx = await c.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: state });
  const page = await ctx.newPage();
  const b = { w: 30, h: 20 };
  try {
    const id = c.state.roomId;
    await page.goto(`${c.origin}/r/${id.slice(0, 4)}-${id.slice(4)}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: /^Panels/ }).first().tap();
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: /^Scenes/ }).first().tap();
    await page.waitForTimeout(800);
    await page.getByText("Forest road", { exact: true }).first().tap();
    await page.waitForTimeout(1200);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    const { roomState } = await import(`./lib.ts?t=${Date.now()}`);
    const st = await roomState(c, c.state.forest);
    const gobs = Object.values(st.tokens).filter((t: any) => t.sceneId === c.state.forest && /^Goblin/.test(t.name)) as any[];
    const xs = gobs.map((t) => t.x);
    // Across, the goblins' middle stands in the middle, and the map's top edge just under the top bar.
    const from = await c.harness.pagePoint(page, b, { x: (Math.min(...xs) + Math.max(...xs) + 1) / 2, y: 0 });
    await page.mouse.move(195, 400);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(195 + (195 - from.x), 400 + (54 - from.y), { steps: 10 });
    await page.mouse.up({ button: "middle" });
    await page.waitForTimeout(800);
    const gob = gobs.find((t) => t.name === "Goblin Warrior" && t.number === 2);
    const p = await c.harness.pagePoint(page, b, { x: gob.x + 0.5, y: gob.y + 0.5 });
    await page.touchscreen.tap(p.x, p.y);
    const bar = page.locator("[data-bar-state]");
    await bar.waitFor();
    await page.waitForTimeout(1500);
    await c.shot(page, "final-phone-strip");
    return await bar.innerText();
  } finally {
    await ctx.close();
  }
};
