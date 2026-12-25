import { action, inside, section, setting, type Place } from "../search/catalog/write.ts";
import type { CatalogEntry, SearchContext } from "../search/catalog/types.ts";
import { SUGGEST } from "../search/index.ts";

/*
 * Initiative's DM rows in the room search (docs/design/design-v1-qol.md 5,
 * What it finds and What keeps it current): starting a fight, and in one the
 * order's setup and the turn timer. A DM's alone, so these load with the DM's
 * catalog only (catalog/dm.ts): nothing but that file imports this one. Each
 * anchor is the `search=` id on its control, or on its section, in panels/TrackerPanel.tsx. Its
 * Turn sound is This device's own, found there (device/search.ts), so the one
 * setting is one row.
 */

const TRACKER: Place = { panel: "tracker", where: "Initiative", icon: "combat" };
const NEW_FIGHT = inside(TRACKER, "New fight");
const VALUES = inside(TRACKER, "Initiative values", "values");
const SETTINGS = inside(TRACKER, "Fight settings", "settings");
const THIS_DEVICE = inside(TRACKER, "This device", "settings");

/** A fight runs, as the panel reads it (TrackerPanel.tsx): its setup shows, and New fight does not. */
const fighting = (ctx: SearchContext) => (ctx.state.view?.encounter ?? null) !== null;
const resting = (ctx: SearchContext) => !fighting(ctx);

export const TRACKER_ENTRIES: readonly CatalogEntry[] = [
  // Four buttons start one, by who joins it, so the search goes to their section's title and presses none.
  action(TRACKER, "tracker.new-fight", "Start a fight", { names: ["new fight", "roll initiative", "encounter"], bets: ["init", "initiative", "fight"], suggest: SUGGEST.startFight, press: false, when: resting }),
  setting(NEW_FIGHT, "tracker.new-fight.roll", "Roll monsters' Initiative", { names: ["auto initiative"], when: resting }),
  section(VALUES, "tracker.auto", "Auto Initiative", { names: ["roll for monsters"], when: fighting }),
  action(VALUES, "tracker.initiative.values", "Type several values", { names: ["initiative values", "set initiative"], when: fighting }),
  setting(VALUES, "tracker.initiative.scores", "Monsters use Initiative scores", { when: fighting, valueNow: (ctx) => (ctx.state.view?.meta.settings.monsterInitScore ? "On" : "Off") }),
  section(TRACKER, "tracker.more", "Add creatures", { names: ["more creatures", "add to the fight", "join the fight"], when: fighting }),
  setting(SETTINGS, "tracker.timer", "Turn timer", { names: ["turn clock"], when: fighting }),
  // Its own first press asks, "End the fight?".
  action(TRACKER, "tracker.end", "End the fight", { names: ["end combat", "stop the fight"], when: fighting }),
  setting(THIS_DEVICE, "tracker.device.follow", "Camera follows the turn", { names: ["follow the turn"] }),
];
