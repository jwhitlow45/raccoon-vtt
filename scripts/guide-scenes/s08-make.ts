export default async (c: any) => {
  const dm = c.state.dm;
  await dm.getByRole("checkbox", { name: /^Grid/ }).last().check();
  await dm.waitForTimeout(300);
  // The whole export section in view, Grid included, as the caption lists it.
  const { rowsIntoView } = await import(`./lib.ts?t=${Date.now()}`);
  await rowsIntoView(dm, "^Export$", 8);
  await dm.waitForTimeout(300);
  await c.shot(dm, "look-export-grid");
  await dm.getByRole("button", { name: "Make image" }).click();
  const made = dm.getByRole("link", { name: "Download" }).or(dm.getByRole("button", { name: "Download" })).first();
  await made.waitFor({ timeout: 30000 });
  const dl = dm.waitForEvent("download", { timeout: 15000 });
  await made.click();
  const file = `${c.WORK}/forest-road-export.png`;
  const d = await dl;
  await d.saveAs(file);
  return { name: d.suggestedFilename(), file };
};
