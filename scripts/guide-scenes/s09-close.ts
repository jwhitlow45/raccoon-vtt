import { foldLine } from "../../e2e/helpers/groups.ts";

// Closes the export's page and folds Export again, as it starts.
export default async (c: any) => {
  const dm = c.state.dm;
  const panel = dm.getByRole("tabpanel", { name: "Scenes" });
  const close = panel.getByRole("button", { name: "Close", exact: true });
  if (await close.count()) await close.click();
  await dm.waitForTimeout(600);
  const fold = foldLine(panel, "Export");
  if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
  return "ok";
};
