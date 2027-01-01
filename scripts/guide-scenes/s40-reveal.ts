export default async (c: any) => {
  const dm = c.state.dm;
  const b = { w: 30, h: 20 };
  await dm.getByRole("button", { name: /^Dismiss .*turn$/ }).first().click({ timeout: 1500 }).catch(() => {});
  // The first warrior came out on its own turn, so the three still hidden and the boss are the ones to show.
  const { multiSelect, roomState, rowsIntoView } = await import(`./lib.ts?t=${Date.now()}`);
  const st = await roomState(c, c.state.forest);
  const hidden = (Object.values(st.tokens) as any[]).filter((t) => t.sceneId === c.state.forest && /^Goblin/.test(t.name) && t.visibility === "dm");
  // The last one tapped has its name on a plate, so the one in the west, far from the card, comes last.
  const [first, ...rest] = hidden.sort((p, q) => q.x - p.x);
  await c.harness.tapCell(dm, b, { x: first.x, y: first.y });
  await dm.waitForTimeout(500);
  await multiSelect(c, dm);
  for (const t of rest) await c.harness.tapCell(dm, b, { x: t.x, y: t.y });
  await dm.waitForTimeout(500);
  // The tracker shows the selected goblins' rows, tagged Hidden, wherever their initiative put them.
  const moved = await rowsIntoView(dm, "^Goblin Warrior( \\(\\d\\))?$", 36);
  // Off the tokens, so no name label covers the goblins.
  await dm.mouse.move(5, 790);
  await dm.waitForTimeout(300);
  await c.shot(dm, "look-goblins-selected");
  await dm.getByRole("button", { name: "Show to players", exact: true }).first().click();
  await dm.waitForTimeout(800);
  await dm.getByRole("button", { name: "Done", exact: true }).click();
  await dm.keyboard.press("Escape");
  await dm.waitForTimeout(500);
  await c.shot(c.state.pat, "look-pat-revealed");
  return moved;
};
