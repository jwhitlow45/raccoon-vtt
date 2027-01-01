import { openGroup } from "../../e2e/helpers/groups.ts";

export default async (c: any) => {
  const dm = c.state.dm;
  await openGroup(dm, "Placement");
  await dm.getByLabel("Hidden from players").check();
  await dm.waitForTimeout(300);
  await c.shot(dm, "final-encounters");
  await dm.getByRole("button", { name: "Place on the map", exact: true }).click();
  await dm.waitForTimeout(800);
  await c.shot(dm, "look-place-strip");
  const strip = await dm.locator("body").innerText();
  await c.harness.tapCell(dm, { w: 30, h: 20 }, { x: 11, y: 5 });
  await dm.waitForTimeout(1500);
  await c.shot(dm, "look-placed");
  return strip.slice(0, 300);
};
