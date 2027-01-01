/**
 * The DM guide's picture of the room search (docs/dm-guide.md, "Finding
 * anything", docs/design/design-v1-qol.md): search.webp, the search open
 * over a tavern map with "init" typed. Run as scripts/guideRoom.ts says.
 */
import { guideRoom, picture, reload, tavern } from "./guideRoom.ts";

await guideRoom("search", {}, async (room) => {
  const { dm } = room;
  await tavern(room);
  await reload(dm);
  await dm.keyboard.press("Control+k");
  await dm.getByRole("combobox", { name: /Search/ }).pressSequentially("init");
  await dm.getByRole("listbox").getByRole("option").first().waitFor();
  await picture(dm, "search");
});
