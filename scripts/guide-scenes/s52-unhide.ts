// The goblins' turns show to the players from here on, as they would once each has had its first turn.
export default async (c: any) => {
  const { roomState } = await import(`./lib.ts?t=${Date.now()}`);
  const st = await roomState(c, c.state.forest);
  const out: string[] = [];
  for (const e of st.encounter.entries) {
    const tok = st.tokens[e.tokenId];
    if (!e.hidden || !tok?.name.startsWith("Goblin")) continue;
    await c.state.ops.send({ t: "encounter.update", entryId: e.id, patch: { hidden: false } });
    out.push(tok.number ? `${tok.name} ${tok.number}` : tok.name);
  }
  await c.state.dm.waitForTimeout(800);
  return out.join(", ");
};
