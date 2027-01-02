import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, apply, DM, effect, room, token } from "#shared/testutil.ts";

const { useState } = await import("react");
const { hookPage } = await import("../../components/testing/hooks.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useLogAlerts } = await import("./alertHooks.ts");

const host = globalThis as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: () => void };
afterEach(() => {
  delete host.requestIdleCallback;
  delete host.cancelIdleCallback;
});

for (const preview of [false, true]) test(`the concentration saves that stand as a ${preview ? "preview as a player" : "page"} opens wait until it is idle, for the map to be drawn first, and one asked since comes at once`, () => {
  let idle: (() => void) | null = null;
  host.requestIdleCallback = (cb) => ((idle = cb), 1);
  host.cancelIdleCallback = () => void (idle = null);
  let seq = 1;
  let state: RoomState = room({ tokens: { hag: token("hag", { kind: "monster", actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 }, effects: [effect("conc", { key: "concentrating", spell: "Hex" })] }) } }) } });
  const hit = () => (state = apply(state, { t: "actor.hp", target: { tokenId: "hag" }, change: { kind: "damage", amount: 30 } } as Op, DM, ++seq));
  // A preview's store has no confirmed sequence (dm/preview.ts).
  const held = () => ({ view: projectState(state, DM, { sceneId: "s1" }), ...(preview ? {} : { seq }) });
  hit();
  // The room mounts before its snapshot is in.
  const store = createStore<object>(() => ({ view: null, ...(preview ? {} : { seq: 0 }), you: DM, sceneId: "s1", roomId: "r", pending: [] }));
  const page = hookPage(RoomProvider({ store: store as never, actions: {} as never, ui: {} as never, children: null }) as ReactElement, RoomScopeProvider({ scope: new RoomScope(), children: null }) as ReactElement);
  let redraw: (to: number) => void = () => {};
  const alerts = page.mount(() => {
    redraw = useState(0)[1];
    return useLogAlerts();
  });
  const asked = () => alerts.now.prompts.map((p) => Number(p.logId.split(":")[0]));
  const hear = () => {
    store.setState(held());
    redraw(seq);
    page.settle();
  };
  hear();
  assert.deepEqual(asked(), []);
  hit();
  hear();
  assert.deepEqual(asked(), [3], "a hit after the snapshot");
  assert.ok(idle);
  (idle as () => void)();
  page.settle();
  assert.deepEqual(asked(), [2, 3]);
  alerts.unmount();
});
