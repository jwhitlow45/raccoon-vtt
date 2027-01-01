import { openGroup } from "../../e2e/helpers/groups.ts";

export default async (c: any) => {
  const dm = c.state.dm;
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  const out: Record<string, string> = {};
  // Table display: Add a TV.
  await c.harness.openSideTab(dm, "DM");
  await dm.waitForTimeout(500);
  await openGroup(dm, "Table display");
  await dm.getByRole("button", { name: /^Add a TV/ }).click();
  await dm.waitForTimeout(1200);
  await panelScroll(dm, "Show the map on a TV for the table", 24);
  await dm.mouse.move(5, 790);
  // Cropped above the link and the QR code, which differ on every run and name the machine.
  await c.shot(dm, "final-table-display", { clip: { x: 0, y: 0, width: 1280, height: 491 } });
  out.tv = (await dm.locator("body").innerText()).match(/Type this on the TV[\s\S]{0,300}/)?.[0] ?? "no card";
  await dm.getByRole("button", { name: "Done", exact: true }).first().click().catch(() => {});
  return out;
};
