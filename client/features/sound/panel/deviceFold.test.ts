import "../../../lib/testing/touchDevice.ts";
import "../../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { room } from "#shared/testutil.ts";
import { RoomScope } from "../../../state/scope.ts";

/*
 * On this device in the DM's Sound panel: a line with the volume, which
 * gives way to what this device has to say where nothing above says it.
 */

const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });

const { createElement } = await import("react");
const { live, LiveNode } = await import("../../../components/testing/live.ts");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScopeProvider } = await import("../../../state/scope.ts");
const { setSoundHere } = await import("../engine/store.ts");
const { setRoomSoundChoice, setSoundMix, soundMix } = await import("../../device/settings.ts");
const words = await import("./words.ts");
const { DeviceFold } = await import("./SoundPanel.tsx");

Object.assign(globalThis, { HTMLElement: LiveNode, document: { activeElement: null, body: null, querySelectorAll: () => [] } });

const noop = () => {};
const NAME = "On this device";

function fold(line: boolean) {
  const store = createStore(() => ({ view: room(), you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", serverOffset: 0, connection: "open", pending: [], online: [], displays: 0, local: { selectedIds: [], multi: false } }));
  const at = live(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x", sendEph: noop } as never,
      ui: { notify: noop, openPanel: noop } as never,
      display: false,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(DeviceFold, { line }) }),
    }),
  );
  const button = () => at.page.body.all().find((n) => n.type === "button" && n.shown.startsWith(NAME))!;
  return { ...at, says: () => button().shown, open: () => button().props["aria-expanded"], tap: () => at.click(button(), 1) };
}

describe("On this device in the DM's Sound panel", () => {
  const mix = soundMix();
  afterEach(() => {
    kept.clear();
    setSoundHere({ here: "off", music: "none" });
    setSoundMix(mix);
    setRoomSoundChoice(null);
  });

  test("starts folded and says the volume, or Muted, and stays open on this device once it is opened", () => {
    setSoundMix({ ...mix, volume: 60 });
    setRoomSoundChoice("on");
    const f = fold(false);
    assert.deepEqual([f.says(), f.open()], [`${NAME}Volume 60%`, false]);
    f.tap();
    assert.deepEqual([f.says(), f.open()], [NAME, true]);
    assert.equal(kept.get("rvtt.soundFolds"), JSON.stringify({ device: true }));
    f.unmount();
    setRoomSoundChoice("off");
    kept.clear();
    const muted = fold(false);
    assert.equal(muted.says(), `${NAME}Muted`);
    muted.unmount();
  });

  test("says this device's status in place of the volume where no line above does, and the volume where one does", () => {
    setRoomSoundChoice("on");
    for (const [here, says] of [["tap", words.TAP_TO_START], ["other", words.ANOTHER_WINDOW], ["cannot", words.CANNOT_PLAY]] as const) {
      setSoundHere({ here, music: "none" });
      const alone = fold(true);
      assert.equal(alone.says(), `${NAME}${says}`);
      alone.unmount();
      const under = fold(false);
      assert.match(under.says(), /Volume \d+%$/);
      under.unmount();
    }
  });
});
