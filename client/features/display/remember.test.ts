import assert from "node:assert/strict";
import { test } from "node:test";

const stored = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, String(v)),
    removeItem: (k: string) => void stored.delete(k),
  },
});
const { forgetDisplayRoom, rememberDisplayRoom, rememberedDisplayRoom } = await import("./remember.ts");

test("a display forgets only its own room, so Home keeps a room another tab paired it with since", () => {
  rememberDisplayRoom("ROOMAAAA");
  // Another tab of this browser pairs the device with another room, which signs it out of the first.
  rememberDisplayRoom("ROOMBBBB");
  forgetDisplayRoom("ROOMAAAA");
  assert.equal(rememberedDisplayRoom(), "ROOMBBBB");
  forgetDisplayRoom("ROOMBBBB");
  assert.equal(rememberedDisplayRoom(), null);
});

test("a display's weather is its own, apart from a member's in the same browser, and goes back when it closes", async () => {
  const { restoreWeatherMode, setWeatherMode, weatherMode } = await import("../device/settings.ts");
  const { chooseDisplayWeather, readDisplayWeather } = await import("./remember.ts");
  setWeatherMode("still");
  assert.equal(readDisplayWeather(), "moving", "a display with no choice of its own moves");
  chooseDisplayWeather("off");
  assert.equal(stored.get("rvtt.displayWeather"), "off");
  assert.equal(stored.get("rvtt.weather"), "still", "the member's setting is unchanged");
  assert.equal(weatherMode(), "off", "the display's page shows its own");
  assert.equal(readDisplayWeather(), "off");
  stored.set("rvtt.displayWeather", "sideways");
  assert.equal(readDisplayWeather(), "moving", "an unknown choice reads as moving");
  restoreWeatherMode();
  assert.equal(weatherMode(), "still", "closing the display gives the member's back");
});

test("a display's animated maps are its own, apart from a member's in the same browser, and go back when it closes", async () => {
  const { animatedMaps, restoreAnimatedMaps, setAnimatedMaps } = await import("../device/settings.ts");
  const { chooseDisplayAnimatedMaps, readDisplayAnimatedMaps } = await import("./remember.ts");
  setAnimatedMaps("still");
  assert.equal(readDisplayAnimatedMaps(), "moving", "a display with no choice of its own moves");
  chooseDisplayAnimatedMaps("still");
  chooseDisplayAnimatedMaps("moving");
  assert.equal(stored.get("rvtt.displayAnimatedMaps"), "moving");
  assert.equal(stored.get("rvtt.animatedMaps"), "still", "the member's setting is unchanged");
  assert.equal(animatedMaps(), "moving", "the display's page shows its own");
  stored.set("rvtt.displayAnimatedMaps", "sideways");
  assert.equal(readDisplayAnimatedMaps(), "moving", "an unknown choice reads as moving");
  restoreAnimatedMaps();
  assert.equal(animatedMaps(), "still", "closing the display gives the member's back");
});

test("a display's sound is its own, on at first, apart from a member's mute in the same browser", async () => {
  const { roomSoundChoice, setRoomSoundChoice } = await import("../device/settings.ts");
  const { chooseDisplaySound, displaySound, parseDisplaySound } = await import("./remember.ts");
  setRoomSoundChoice("off");
  assert.equal(displaySound(), true, "a display with no choice of its own plays");
  chooseDisplaySound(false);
  assert.equal(stored.get("rvtt.displaySound"), "off");
  assert.equal(roomSoundChoice(), "off", "the member's setting is its own");
  chooseDisplaySound(true);
  assert.equal(stored.get("rvtt.roomSound"), "off");
  assert.equal(displaySound(), true);
  for (const raw of [null, "", "on", "sideways"]) assert.equal(parseDisplaySound(raw), true, String(raw));
  assert.equal(parseDisplaySound("off"), false);
});

test("a display shows whose turn it is and not the date at first, and each pick is kept apart", async () => {
  const { keepDisplayDate, keepDisplayTurn, readDisplayDate, readDisplayMode, readDisplayTurn } = await import("./remember.ts");
  assert.deepEqual([readDisplayMode(), readDisplayTurn(), readDisplayDate()], ["fit", true, false]);
  keepDisplayDate(true);
  assert.deepEqual([readDisplayTurn(), readDisplayDate()], [true, true]);
  keepDisplayTurn(false);
  assert.deepEqual([readDisplayTurn(), readDisplayDate()], [false, true]);
  keepDisplayTurn(true);
  keepDisplayDate(false);
  assert.deepEqual([readDisplayTurn(), readDisplayDate()], [true, false]);
});

test("the turn kept off by a display's first visit, before it started on, is forgotten and never written again", async () => {
  const { readDisplayTurn } = await import("./remember.ts");
  stored.delete("rvtt.display.turnShown");
  stored.set("rvtt.display.turn", "off");
  const others = stored.size - 1;
  assert.equal(readDisplayTurn(), true);
  assert.equal(stored.has("rvtt.display.turn"), false);
  assert.equal(stored.size, others);
});

test("a display's volume is its own, 100% at first, one of four levels, and Off keeps it", async () => {
  const { soundMix } = await import("../device/settings.ts");
  const { chooseDisplaySound, chooseDisplayVolume, displaySound, displayVolume, parseDisplayVolume, subscribeDisplayVolume } = await import("./remember.ts");
  assert.equal(displayVolume(), 100);
  let heard = 0;
  const stop = subscribeDisplayVolume(() => heard++);
  chooseDisplayVolume(75);
  assert.equal(stored.get("rvtt.displayVolume"), "75");
  assert.equal(heard, 1, "the engine hears a change at once");
  assert.equal(soundMix().volume, 100, "a member's Volume is its own");
  chooseDisplaySound(false);
  assert.equal(displayVolume(), 75, "Off keeps the level");
  chooseDisplaySound(true);
  assert.equal(displaySound(), true);
  stop();
  chooseDisplayVolume(25);
  assert.equal(heard, 1);
  for (const raw of [null, "", "0", "60", "100.5", "loud"]) assert.equal(parseDisplayVolume(raw), 100, String(raw));
  for (const v of [25, 50, 75, 100] as const) assert.equal(parseDisplayVolume(String(v)), v);
});
