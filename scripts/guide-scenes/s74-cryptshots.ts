export default async (c: any) => {
  const dm = c.state.dm;
  // Vision settings in the Scenes panel.
  await c.harness.openSideTab(dm, "Scenes");
  await dm.waitForTimeout(500);
  // The vision settings are the Fog and vision group.
  await c.harness.openSceneGroup(dm.getByRole("tabpanel", { name: "Scenes" }), "Fog and vision");
  const { rowsIntoView } = await import(`./lib.ts?t=${Date.now()}`);
  await rowsIntoView(dm, "^Fog and vision$");
  await dm.waitForTimeout(400);
  await dm.mouse.move(5, 790);
  await c.shot(dm, "final-vision-settings");
  const t = await dm.locator('[role="tabpanel"]').first().innerText();
  const i = Math.max(0, t.search(/Fog and vision/i));
  return t.slice(i, i + 900);
};
