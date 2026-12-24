import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { THIS_DEVICE_SECTIONS } from "../../lib/folds.ts";
import { deviceStillReason } from "../animmap/status.ts";
import type { StepResult } from "../animmap/stepDown.ts";
import { deviceSummaries, type DeviceValues } from "./summaries.ts";

/* This device's folded summaries (docs/design/design-v1-panel-groups.md 6.2 and 10), each branch. */

const NEW_DEVICE: DeviceValues = {
  scale: 1,
  shownScale: 1,
  theme: "dark",
  lowPower: false,
  variant: "mobile",
  animatedMaps: null,
  weather: "moving",
  weatherHeld: false,
  animatedHeld: false,
  weatherShown: true,
  volume: { muted: true, volume: 100 },
  soundShown: true,
  diceAnimation: true,
  handle: "tail",
  tabsLeftOut: 0,
};

describe("This device's folded summaries", () => {
  test("a new device's, one for every part that folds", () => {
    const summaries = deviceSummaries(NEW_DEVICE);
    assert.deepEqual(Object.keys(summaries).sort(), [...THIS_DEVICE_SECTIONS].sort());
    assert.deepEqual(summaries, {
      size: "100%",
      theme: "Dark",
      map: "Phone size · Weather moving",
      sounds: "Muted",
      rolls: "Animation on",
      handle: "Ringed tail",
      tabRow: "Every panel",
    });
  });

  test("Map leaves Weather out while its part hides, and Sounds says nothing while Sound does (docs/design/design-v1-features.md 3)", () => {
    assert.equal(deviceSummaries({ ...NEW_DEVICE, weatherShown: false }).map, "Phone size");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, soundShown: false }).sounds, undefined);
  });

  test("each setting's other values", () => {
    const s = deviceSummaries({ ...NEW_DEVICE, scale: 1.3, shownScale: 1.3, theme: "auto", volume: { muted: false, volume: 80 }, diceAnimation: false, handle: "pill", tabsLeftOut: 3 });
    assert.equal(s.tabRow, "3 only in More");
    assert.equal(s.size, "130%");
    // Past 130%, a window too small for the size chosen shows a smaller one (fit.ts), and the summary says both.
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 2, shownScale: 1.5 }).size, "200%, shown at 150%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 2, shownScale: 2 }).size, "200%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, scale: 1.5, shownScale: 1.3 }).size, "150%, shown at 130%");
    assert.equal(s.theme, "Auto");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, theme: "light" }).theme, "Light");
    assert.equal(s.sounds, "Volume 80%");
    assert.equal(deviceSummaries({ ...NEW_DEVICE, volume: { muted: true, volume: 80 } }).sounds, "Muted", "never the level a muted device keeps");
    assert.equal(s.rolls, "Animation off", "Roll animation's switch is Dice animation");
    assert.equal(s.handle, "Plain pill");
  });

  test("Map says the images the cards show, Low power's phone size over a full size choice, then the animated maps where the server offers them", () => {
    const map = (v: Partial<DeviceValues>) => deviceSummaries({ ...NEW_DEVICE, weatherShown: false, ...v }).map;
    assert.equal(map({ variant: "full" }), "Full size");
    assert.equal(map({ variant: "full", lowPower: true }), "Phone size");
    assert.equal(map({ variant: "full", animatedMaps: "moving" }), "Full size · Maps moving");
    assert.equal(map({ animatedMaps: "still" }), "Phone size · Maps still");
    assert.equal(map({ animatedMaps: null, animatedHeld: true }), "Phone size");
    assert.equal(map({ weatherShown: true, animatedMaps: "moving", weather: "off" }), "Phone size · Maps moving · Weather off");
  });

  test("Map says still while any reason holds the maps or the weather still, whatever is chosen", () => {
    // ThisDevice sets animatedHeld to useDeviceStillReason() !== null, which is deviceStillReason as the device stands: Low power, reduced motion and each step-down give a reason, and none gives null.
    const held = (lowPower: boolean, reducedMotion: boolean, stepped: StepResult | null) => deviceSummaries({ ...NEW_DEVICE, weatherShown: false, animatedMaps: "moving", animatedHeld: deviceStillReason(lowPower, reducedMotion, stepped) !== null }).map;
    assert.equal(deviceStillReason(true, false, null), "lowPower");
    assert.equal(deviceStillReason(false, true, null), "reducedMotion");
    assert.equal(deviceStillReason(false, false, "slowing"), "slowing");
    assert.equal(deviceStillReason(false, false, "slowingOrSaving"), "slowingOrSaving");
    assert.equal(deviceStillReason(true, true, "slowing"), "lowPower", "Low power is named first");
    assert.equal(deviceStillReason(false, true, "slowing"), "reducedMotion");
    assert.equal(deviceStillReason(false, false, null), null);
    for (const [lowPower, reducedMotion, stepped] of [[true, false, null], [false, true, null], [false, false, "slowing"], [false, false, "slowingOrSaving"]] as const) {
      assert.equal(held(lowPower, reducedMotion, stepped), "Phone size · Maps still", `${lowPower} ${reducedMotion} ${stepped}`);
    }
    assert.equal(held(false, false, null), "Phone size · Maps moving");
    const weather = (v: Partial<DeviceValues>) => deviceSummaries({ ...NEW_DEVICE, ...v }).map;
    assert.equal(weather({ weatherHeld: true }), "Phone size · Weather still");
    assert.equal(weather({ weather: "still", weatherHeld: true }), "Phone size · Weather still");
    assert.equal(weather({ weather: "off", weatherHeld: true }), "Phone size · Weather off");
  });
});
