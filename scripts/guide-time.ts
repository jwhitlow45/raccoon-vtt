/**
 * The DM guide's pictures of the in-game clock (docs/dm-guide.md, "Time and
 * the calendar", docs/design/design-v1-calendar.md):
 *
 * - time-panel.webp: the Time panel on a Months clock running.
 * - time-chip.webp: the clock chip in the top bar pressed, its steps under it.
 * - time-calendar.webp: the Calendar dialog open over it, scrolled down to
 *   the week, the words after the year and Today.
 *
 * The room is a tavern with Thorn and Bree in it. The clock uses a calendar
 * of twelve months of 30 days, a week of seven named days and the words "AF"
 * after the year, and reads Thursday, Deepwinter 4, 1204 AF, at 6:10 AM.
 * Players see it, and the party took a Long Rest to get there. Run as
 * scripts/guideRoom.ts says.
 */
import { composeDate } from "../shared/calendar.ts";
import { uuidv7 } from "../shared/ids.ts";
import type { Calendar } from "../shared/model.ts";
import { guideRoom, openPanel, picture, reload, tavern } from "./guideRoom.ts";

const HOUR = 3_600;
const MONTHS = ["Deepwinter", "Thaw", "Seedtime", "Greening", "Highsun", "Harvestmoon", "Leaffall", "Frostwatch", "Longnight", "Embers", "Snowcrest", "Yearend"];
const CALENDAR: Calendar = {
  kind: "months",
  months: MONTHS.map((name) => ({ name, days: 30 })),
  week: ["Moonday", "Tuesday", "Midweek", "Thursday", "Fireday", "Restday", "Starday"],
  era: "AF",
};

await guideRoom("time", {}, async (room) => {
  const { dm, ops } = room;
  await tavern(room);

  // Deepwinter 3, year 1204, at 10:00 PM, then the party's Long Rest: 8 hours on, to 6:00 AM. The panel then reads Thursday, Deepwinter 4, 1204 AF.
  const start = composeDate({ day: 3, month: 0, year: 1204, time: 22 * HOUR }, CALENDAR);
  if (!start.ok) throw new Error(start.reason);
  await ops.send({ t: "clock.start", id: uuidv7(), at: start.t, shown: true, calendar: CALENDAR });
  await ops.send({ t: "clock.advance", by: 8 * HOUR, why: "longRest" });
  await ops.send({ t: "clock.advance", by: 10 * 60 });

  await reload(dm);
  const panel = await openPanel(dm, "Time");
  await panel.locator("[data-clock-date]").waitFor();
  await picture(dm, "time-panel");

  const chip = dm.locator("header").getByRole("button", { name: /Deepwinter 4/ });
  await chip.click();
  await dm.getByRole("button", { name: /^Open Time/ }).waitFor();
  await dm.mouse.move(5, 790);
  await picture(dm, "time-chip");
  await dm.keyboard.press("Escape");

  await panel.getByRole("button", { name: "Calendar…" }).click();
  const dialog = dm.getByRole("dialog", { name: "Calendar" });
  await dialog.waitFor();
  // The last field of the form, so the week, the words after the year and Today all show under the months.
  await dialog.getByLabel("Time", { exact: true }).scrollIntoViewIfNeeded();
  await picture(dm, "time-calendar");
});
