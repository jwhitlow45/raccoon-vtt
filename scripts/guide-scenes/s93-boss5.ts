// boss.webp: the map pans left with the middle button, so the turn's movement pill, drawn at the ring where the turn
// began, stands clear of the action bar's window. The map is fitted again after.
export default async (c: any) => {
  const dm = c.state.dm;
  const { rowsIntoView } = await import(`./lib.ts?t=${Date.now()}`);
  await rowsIntoView(dm, "^Rend$", 8);
  await dm.mouse.move(300, 660);
  await dm.mouse.down({ button: "middle" });
  await dm.mouse.move(260, 660, { steps: 10 });
  await dm.mouse.up({ button: "middle" });
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(900);
  await c.shot(dm, "final-boss");
  await dm.mouse.move(300, 660);
  await dm.keyboard.press("0");
  await dm.waitForTimeout(1200);
  return "ok";
};
