import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { THIS_DEVICE_SECTIONS } from "../../lib/folds.ts";
import { deviceStillReason } from "../animmap/status.ts";
import type { StepResult } from "../animmap/stepDown.ts";
import type { TurnAlertSupport } from "../turnAlerts/support.ts";
import { turnAlertsState } from "../turnAlerts/words.ts";
import { deviceSummaries, type DeviceValues } from "./summaries.ts";

/* This device's folded summaries (docs/design/design-v1-panel-groups.md 6.2 and 10), each branch. */

const NEW_DEVICE: DeviceValues = {
  scale: 1,
  shownScale: 1,
  theme: "dark",
  fullscreen: false,
  lowPower: false,
  variant: "mobile",
  animatedMaps: null,
  weather: "moving",
  weatherHeld: false,
  animatedHeld: false,
  weatherShown: true,
  volume: { muted: true, volume: 100 },
  soundShown: true,
  turnAlerts: null,
  diceAnimation: true,
  handle: "tail",
  sayMoves: true,
  tabsLeftOut: 0,
};

describe("This device's folded summaries", () => {
  test("a new device's, one for every section but Shortcuts, and Turn alerts while the server sends none", () => {
    const summaries = deviceSummaries(NEW_DEVICE);
    assert.deepEqual(Object.keys(summaries).sort(), [...THIS_DEVICE_SECTIONS].sort());
    assert.deepEqual(summaries, {
      size: "100%",
      theme: "Dark",
      screen: "Full screen off",
      battery: "Low power off",
      mapDetail: "Phone size",
      weather: "Moving",
      sounds: "Muted",
      turnAlerts: undefined,
      rolls: "Roll animation on",
      shortcuts: undefined,
      screenReader: "Say token moves on",
      handle: "Ringed tail",
      tabRow: "Every panel",
    });
  });

  test("Weather says it is hidden while its part hides, and Sounds sums up nothing while Sound does (docs/design/design-v1-features.md 3)", () => {
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weatherShown: false }).weather, "Hidden");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, soundShown: false }).sounds, undefined);
    assert.equal(deviceSummaries({ ...NEW_DEVICE, diceAnimation: false }).rolls, "Roll animation off", "Roll animation's switch is Dice animation");
  });

  test("Turn alerts says Off, On, Blocked, Home Screen app only or Not in this browser (docs/design/design-v1-turn-alerts.md 1)", () => {
    const words = (support: TurnAlertSupport, on: boolean) => deviceSummaries({ ...NEW_DEVICE, turnAlerts: turnAlertsState(support, on) }).turnAlerts;
    assert.equal(words("ready", false), "Off");
    assert.equal(words("ready", true), "On");
    assert.equal(words("blocked", true), "Blocked", "blocked since it was turned on");
    assert.equal(words("blocked", false), "Blocked");
    assert.equal(words("homeScreen", false), "Home Screen app only");
    assert.equal(words("none", true), "Not in this browser");
  });

  test("each setting's other values", () => {
    const s = deviceSummaries({ ...NEW_DEVICE, scale: 1.3, shownScale: 1.3, theme: "auto", fullscreen: true, lowPower: true, volume: { muted: false, volume: 80 }, diceAnimation: false, handle: "pill", tabsLeftOut: 3 });
    assert.equal(s.tabRow, "3 only in More");
    assert.equal(s.size, "130%");
    // Past 130%, a window too small for the size chosen shows a smaller one (fit.ts), and the summary says both.
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 2, shownScale: 1.5 }).size, "200%, shown at 150%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 2, shownScale: 2 }).size, "200%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 1.5, shownScale: 1.3 }).size, "150%, shown at 130%");
    assert.equal(s.theme, "Auto");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, theme: "light" }).theme, "Light");
    assert.equal(s.screen, "Full screen on");
    assert.equal(s.battery, "Low power on");
    assert.equal(s.sounds, "Volume 80%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, volume: { muted: true, volume: 80 } }).sounds, "Muted", "never the level a muted device keeps");
    assert.equal(s.rolls, "Roll animation off");
    assert.equal(s.handle, "Plain pill");
  });

  test("Map detail says the images the cards show, Low power's phone size over a full size choice, then the animated maps choice where the server offers it", () => {
    assert.equal(deviceSummaries({ ...NEW_DEVICE, variant: "full" }).mapDetail, "Full size");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, variant: "full", lowPower: true }).mapDetail, "Phone size");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, variant: "full", animatedMaps: "moving" }).mapDetail, "Full size · Moving");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, animatedMaps: "still" }).mapDetail, "Phone size · Still");
  });

  test("Map detail says Held still after Moving while any reason holds the maps, as Weather does", () => {
    // ThisDevice sets animatedHeld to useDeviceStillReason() !== null, which is deviceStillReason as the device stands: Low power, reduced motion and each step-down give a reason, and none gives null.
    const held = (lowPower: boolean, reducedMotion: boolean, stepped: StepResult | null) => deviceSummaries({ ...NEW_DEVICE, animatedMaps: "moving", animatedHeld: deviceStillReason(lowPower, reducedMotion, stepped) !== null }).mapDetail;
    assert.equal(deviceStillReason(true, false, null), "lowPower");
    assert.equal(deviceStillReason(false, true, null), "reducedMotion");
    assert.equal(deviceStillReason(false, false, "slowing"), "slowing");
    assert.equal(deviceStillReason(false, false, "slowingOrSaving"), "slowingOrSaving");
    assert.equal(deviceStillReason(true, true, "slowing"), "lowPower", "Low power is named first");
    assert.equal(deviceStillReason(false, true, "slowing"), "reducedMotion");
    assert.equal(deviceStillReason(false, false, null), null);
    for (const [lowPower, reducedMotion, stepped] of [[true, false, null], [false, true, null], [false, false, "slowing"], [false, false, "slowingOrSaving"]] as const) {
      assert.equal(held(lowPower, reducedMotion, stepped), "Phone size · Moving · Held still", `${lowPower} ${reducedMotion} ${stepped}`);
    }
    assert.equal(held(false, false, null), "Phone size · Moving");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, animatedMaps: "moving" }).mapDetail, "Phone size · Moving");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, animatedMaps: "still", animatedHeld: true }).mapDetail, "Phone size · Still", "Still is still already");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, animatedMaps: null, animatedHeld: true }).mapDetail, "Phone size");
  });

  test("Weather says the choice, then Held still while a reason keeps Moving still", () => {
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weather: "still" }).weather, "Still");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weather: "off" }).weather, "Off");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weatherHeld: true }).weather, "Moving · Held still");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weather: "still", weatherHeld: true }).weather, "Still", "Still is still already");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weather: "off", weatherHeld: true }).weather, "Off");
  });
});
