// The four characters are asked for the Fire Breath's save, the DM rolls for each, and the outcome is applied.
export default async (c: any) => {
  const dm = c.state.dm;
  const panel = dm.locator('[role="tabpanel"]').first();
  await panel.getByRole("button", { name: /^Ask 4 players/ }).click();
  const waiting = panel.getByRole("button", { name: /^Roll [+−]\d+$/ });
  await waiting.first().waitFor();
  for (let left = await waiting.count(); left > 0; left--) {
    await waiting.first().click();
    await c.harness.waitFor("the roll to land", async () => (await waiting.count()) < left || null);
  }
  const apply = panel.getByRole("button", { name: /^Apply: / });
  const label = await apply.innerText();
  await apply.click();
  await dm.waitForTimeout(1500);
  return label;
};
