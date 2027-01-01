/**
 * The DM guide's pictures of asking to join (docs/dm-guide.md, "What the
 * newcomer sees" and "Answering a request"):
 *
 * - ask-to-join.webp: the ask card on a newcomer's phone, filled in.
 * - join-requests.webp: that request at the top of the DM panel.
 *
 * Run as scripts/guideRoom.ts says.
 */
import { dismissToasts } from "../e2e/helpers/toasts.ts";
import { blur, guideRoom, openPanel, PHONE, picture, reload, tavern } from "./guideRoom.ts";

await guideRoom("join", { name: "The drowned king" }, async (room) => {
  const { context, dm, join, origin, roomId } = room;
  await tavern(room);
  // Someone who plays here already, whom Quinn could be let in as.
  await join("Ana", "#30a46c");
  await reload(dm);
  const menu = await openPanel(dm, "Menu");
  await menu.getByRole("button", { name: "Members" }).click();
  await menu.getByRole("radio", { name: "With the password, or by asking", exact: true }).check();
  await menu.getByText("Saved.", { exact: true }).waitFor();
  const quinn = await (await context(PHONE)).newPage();
  await quinn.goto(`${origin}/r/${roomId}`);
  await quinn.getByRole("button", { name: "Ask to join" }).tap();
  await quinn.getByLabel("Your name").fill("Quinn");
  await quinn.getByRole("radiogroup", { name: "Your color" }).getByRole("radio").nth(3).check();
  await blur(quinn);
  await picture(quinn, "ask-to-join");
  await quinn.getByRole("button", { name: "Ask to join" }).tap();
  await quinn.getByRole("heading", { name: "Waiting for the DM" }).waitFor();

  await (await openPanel(dm, "DM")).getByRole("group", { name: "Join request from Quinn" }).waitFor();
  await dismissToasts(dm, "Quinn asks to join.");
  await dm.mouse.move(5, 790);
  await picture(dm, "join-requests");
});
