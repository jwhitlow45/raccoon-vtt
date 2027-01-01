// Fresh pictures of the crypt and the watchtower in the scene list, which had theirs taken before they were furnished.
export default async (c: any) => {
  const dm = c.state.dm;
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  for (const name of ["Forest road (builder)", "Crypt", "Watchtower"]) {
    await dm.getByText(name, { exact: true }).first().click();
    await dm.waitForTimeout(1800);
    const menu = dm.getByRole("menu", { name: `More for ${name}`, exact: true });
    // The list takes no press for a moment after something in it changed.
    await c.harness.waitFor(`the menu of ${name}`, async () => {
      if (await menu.isVisible()) return true;
      await dm.getByRole("button", { name: `More for ${name}`, exact: true }).click();
      await dm.waitForTimeout(600);
      return null;
    });
    await menu.getByRole("menuitem", { name: /^Update thumbnail/ }).click();
    await dm.waitForTimeout(2500);
    await dm.keyboard.press("Escape");
    await dm.waitForTimeout(300);
  }
  await dm.getByText("Forest road", { exact: true }).first().click();
  await dm.waitForTimeout(1800);
  await panelScroll(dm, null);
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(500);
  await c.shot(dm, "final-scenes");
  return "ok";
};
