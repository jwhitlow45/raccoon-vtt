// token-view-as.webp: in the crypt, the three dots on Thorn's card open, with View as Pat in their menu. Then the line opens Pat's view.
export default async (c: any) => {
  const dm = c.state.dm;
  const { roomState } = await import(`./lib.ts?t=${Date.now()}`);
  await c.harness.openSideTab(dm, "Scenes");
  await dm.waitForTimeout(400);
  await dm.getByText("Crypt", { exact: true }).first().click();
  await dm.waitForTimeout(1500);
  const st = await roomState(c, c.state.crypt);
  const thorn = st.tokens[c.state.cryptThorn];
  // The pit's card from s134 would stand over the map: set it aside on this device first.
  const dismiss = dm.getByRole("button", { name: /^Dismiss/ });
  if (await dismiss.count()) await dismiss.first().click();
  await c.harness.pickTool(dm, "Select");
  await c.harness.openSideTab(dm, "Initiative");
  await c.harness.tapCell(dm, st.scenes[c.state.crypt].bounds, { x: thorn.x, y: thorn.y });
  await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();
  await dm.waitForTimeout(600);
  await dm.getByRole("button", { name: /^More for Thorn/ }).last().click();
  const line = dm.getByRole("menuitem", { name: "View as Pat", exact: true });
  await line.waitFor();
  await dm.waitForTimeout(600);
  await dm.mouse.move(5, 790);
  await c.shot(dm, "gp3-viewas2-panel");
  await line.click();
  await dm.getByText(/^Viewing as /).first().waitFor({ timeout: 20000 });
  await dm.getByRole("button", { name: "Exit", exact: true }).first().click();
  await dm.waitForTimeout(800);
  return "ok";
};
