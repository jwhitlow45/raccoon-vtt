// The Goblin Boss's roll options on the Dice panel, opened from its bar.
export default async (c: any) => {
  const dm = c.state.dm;
  await dm.getByRole("button", { name: "Roll", exact: true }).first().click();
  await dm.waitForTimeout(1500);
  return (await dm.locator('[role="tabpanel"]').first().innerText()).slice(0, 2500);
};
