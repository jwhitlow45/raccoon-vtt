// A new pin in the crypt's hidden room, its pane open. The Scenes panel stands beside it, since the Menu names the room's ID.
export default async (c: any) => {
  const dm = c.state.dm;
  const b = { w: 30, h: 20 };
  await c.harness.openSideTab(dm, "Scenes");
  await c.harness.pickTool(dm, "Pin");
  await dm.waitForTimeout(400);
  await c.harness.tapCell(dm, b, { x: 26, y: 9 });
  const pane = dm.getByRole("dialog", { name: "Edit pin" });
  await pane.waitFor();
  await pane.getByLabel("Pin label").fill("The Ash Rider's journal");
  await dm.waitForTimeout(300);
  await dm.mouse.move(5, 790);
  await c.shot(dm, "final-pin");
  const text = await pane.innerText();
  await pane.getByRole("button", { name: "Done" }).click();
  await dm.waitForTimeout(500);
  await c.harness.pickTool(dm, "Select");
  return text;
};
