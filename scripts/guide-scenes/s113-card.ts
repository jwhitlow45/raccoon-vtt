import { openGroup, openStatBlock } from "../../e2e/helpers/groups.ts";

// Thorn's page at his stat block, under the HP entry that stays in view: scores, skills and weapons.
export default async (c: any) => {
  const dm = c.state.dm;
  const { panelScroll, charactersList } = await import(`./lib.ts?t=${Date.now()}`);
  await charactersList(c, dm);
  const panel = dm.locator('[role="tabpanel"]').first();
  await panel.getByText("Thorn", { exact: true }).first().click();
  await dm.waitForTimeout(700);
  await openStatBlock(panel);
  await openGroup(panel, "Weapons");
  await dm.waitForTimeout(600);
  await panelScroll(dm, "Stat block", 226);
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(300);
  await c.shot(dm, "final-pc-stats");
  return (await panel.innerText()).slice(0, 1500);
};
