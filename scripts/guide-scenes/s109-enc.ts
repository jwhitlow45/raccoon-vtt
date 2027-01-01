import { openGroup, foldLine } from "../../e2e/helpers/groups.ts";

// The Road ambush in its editor: its monsters with their counts, and the XP budget open under them.
export default async (c: any) => {
  const dm = c.state.dm;
  await c.harness.openSideTab(dm, "Encounters");
  await dm.waitForTimeout(500);
  const panel = dm.locator('[role="tabpanel"]').first();
  const row = panel.getByText("Road ambush", { exact: true });
  if (await row.count()) await row.first().click();
  await dm.waitForTimeout(600);
  const placement = foldLine(panel, "Placement");
  if ((await placement.getAttribute("aria-expanded")) === "true") await placement.click();
  await openGroup(panel, "XP budget");
  await dm.waitForTimeout(400);
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  await panelScroll(dm, "Goblin Warrior", 12);
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(300);
  await c.shot(dm, "final-encounters");
  return (await panel.innerText()).slice(0, 200);
};
