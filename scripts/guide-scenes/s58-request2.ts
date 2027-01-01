// Request a roll with a Dexterity save picked and DC 15, from the top of the dialog.
export default async (c: any) => {
  const dm = c.state.dm;
  const dlg = dm.getByRole("dialog", { name: "Request a roll" });
  await dlg.getByRole("radiogroup", { name: /Saving throw/ }).getByRole("radio", { name: /Dex/i }).first().click();
  await dlg.getByLabel("DC", { exact: true }).first().fill("15");
  await dlg.getByRole("radiogroup", { name: /Saving throw/ }).scrollIntoViewIfNeeded();
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(400);
  await c.shot(dm, "final-request");
  return (await dlg.innerText()).slice(0, 700);
};
