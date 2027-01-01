export default async (c: any) => {
  const dm = c.state.dm;
  await dm.getByRole("button", { name: "Undo", exact: true }).first().click();
  await dm.waitForTimeout(1500);
  const body = await dm.locator("body").innerText();
  // guidepass6: wait for the three toasts to clear so the picture shows only the reopened page.
  await dm.waitForTimeout(9000);
  const { discardSave, panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  await panelScroll(dm, null);
  await c.shot(dm, "gp5-undo-reopen-a");
  const reopened = await dm.locator('[role="tabpanel"]').first().innerText();
  // Undo reopens the group save's page. Discard leaves it, so the Fireball's save does not stay open over the later steps.
  await discardSave(dm);
  await c.harness.openSideTab(dm, "Initiative");
  await dm.waitForTimeout(500);
  const t = await dm.locator('[role="tabpanel"]').first().innerText();
  return "REOPENED: " + reopened.slice(0, 700) + "\n---\n" + (body.match(/Undid[^\n]*|Took back[^\n]*|Undo[^\n]*/g) ?? []).slice(0, 5).join(" | ") + "\n" + t.slice(0, 900);
};
