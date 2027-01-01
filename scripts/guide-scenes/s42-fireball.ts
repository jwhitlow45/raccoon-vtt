// The Fireball's preview over the goblins, cast by Ivo, with who is in it named over the options row.
export default async (c: any) => {
  const dm = c.state.dm;
  const b = { w: 30, h: 20 };
  await c.harness.pickTool(dm, "Area");
  await dm.waitForTimeout(500);
  await dm.getByLabel("Spell", { exact: true }).fill("fireball");
  await dm.waitForTimeout(500);
  await dm.keyboard.press("Enter");
  await dm.waitForTimeout(500);
  await dm.getByRole("button", { name: "More options" }).click();
  await dm.waitForTimeout(400);
  await dm.getByRole("button", { name: /^Set caster/ }).click();
  await dm.waitForTimeout(300);
  await c.harness.tapCell(dm, b, { x: 3, y: 10 });
  await dm.waitForTimeout(500);
  await c.harness.tapCell(dm, b, { x: 11, y: 5 });
  await dm.waitForTimeout(800);
  // The Initiative panel as it opens, its first row at the top.
  const { panelScroll } = await import(`./lib.ts?t=${Date.now()}`);
  await panelScroll(dm, null);
  await dm.mouse.move(5, 790);
  await c.shot(dm, "final-areas");
  return "ok";
};
