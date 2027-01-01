import { removeTwice } from "../../e2e/helpers/pressAgain.ts";

export default async (c: any) => {
  const dm = c.state.dm;
  const panel = dm.locator('[role="tabpanel"]').first();
  await removeTwice(panel, "End the fight");
  await dm.waitForTimeout(800);
  return (await panel.innerText()).slice(0, 200);
};
