export default async (c: any) => {
  const dm = c.state.dm;
  for (let i = 0; i < 3; i++) await dm.getByRole("button", { name: "How many plus 1" }).click();
  await dm.getByLabel("Hidden from players").check();
  await dm.waitForTimeout(300);
  await dm.mouse.move(5, 790);
  await c.shot(dm, "final-monster-page");
  const t = await dm.locator('[role="tabpanel"]').first().innerText();
  // The page asks about the numbers set on it before another panel may take its place.
  await dm.getByRole("button", { name: "Back to Monsters" }).first().click();
  // A question's answer takes no press for half a second after it came up.
  await dm.waitForTimeout(600);
  await dm.getByRole("button", { name: "Discard", exact: true }).click();
  await dm.waitForTimeout(600);
  return t.slice(0, 400);
};
