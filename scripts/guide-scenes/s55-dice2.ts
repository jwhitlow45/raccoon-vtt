// A Scimitar attack rolled, then the Dice panel from its top: the roll with Again, and the boss's card under the formula field.
export default async (c: any) => {
  const dm = c.state.dm;
  const panel = dm.locator('[role="tabpanel"]').first();
  await panel.getByRole("button", { name: "Attack, Scimitar", exact: true }).click();
  await dm.waitForTimeout(1500);
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  await panelScroll(dm, null);
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(300);
  await c.shot(dm, "final-dice");
  return (await panel.innerText()).slice(0, 500);
};
