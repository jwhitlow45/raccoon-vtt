// The crypt's Outliner: the creatures with what the players get of each, and Map folded under them.
export default async (c: any) => {
  const dm = c.state.dm;
  await dm.getByRole("button", { name: "Exit" }).click();
  await dm.waitForTimeout(1000);
  await dm.keyboard.press("/");
  await dm.waitForTimeout(800);
  const panel = dm.locator('[role="tabpanel"]').first();
  await panel.getByRole("treeitem", { name: /^Map/ }).click();
  await dm.waitForTimeout(400);
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  await panelScroll(dm, null);
  // The press leaves its focus ring on the row.
  await dm.evaluate("document.activeElement?.blur()");
  await dm.mouse.move(5, 790);
  await c.shot(dm, "final-outliner");
  return (await panel.innerText()).slice(0, 2500);
};
