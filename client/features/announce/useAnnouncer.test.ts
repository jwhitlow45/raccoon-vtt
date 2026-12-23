import "../../components/testing/register.ts";
import { live as mount } from "../../components/testing/live.ts";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DM, room, token } from "#shared/testutil.ts";
import type { ViewAsTarget } from "../dm/viewAs.tsx";

/* While any preview covers the DM's room, the room behind it says nothing (docs/design/design-v1-audience-previews.md 6). */

Object.assign(globalThis, { document: Object.assign(new EventTarget(), { visibilityState: "visible", querySelectorAll: () => [] }) });
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });

const { createElement } = await import("react");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { viewAsSlot } = await import("../dm/viewAs.tsx");
const { LocalServer } = await import("../../dev/localServer.ts");
const { announcerSlot } = await import("./service.ts");
const { useAnnounceHost } = await import("./useAnnouncer.ts");

function Host() {
  useAnnounceHost();
  return null;
}

mock.timers.enable({ apis: ["setTimeout", "Date"] });

/** What the DM's room says of a token's move, made while `target` is open. */
function saidOver(target: ViewAsTarget | null): string[] {
  const server = new LocalServer(room({ tokens: { g1: token("g1", { name: "Goblin", x: 3, y: 3 }) } }), DM, "s1");
  const store = createRoomStore({ roomId: "ROOM", you: { memberId: DM.memberId, role: "dm" } });
  store.applySnapshot(server.hello({ resumeFrom: 1, sceneId: "s1" }) as never);
  store.setConnection("open");
  const scope = new RoomScope();
  const said: string[] = [];
  const announcer = scope.get(announcerSlot);
  for (const channel of ["room", "tool", "alert"] as const) announcer.listen(channel, ({ text }) => text !== "" && said.push(text));
  const live = mount(createElement(RoomProvider, { store: store.store, actions: {} as never, ui: store.ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope, children: createElement(Host) }) }));
  if (target) scope.get(viewAsSlot).open(target);
  live.settled(() => store.applyEv(server.external({ t: "token.move", tokenId: "g1", x: 9, y: 9 }, DM) as never));
  // Past the wait a token has to stand still for.
  mock.timers.tick(10_000);
  live.unmount();
  return said;
}

test("a move behind View as the party or the TV is not said, as behind a player's", () => {
  assert.ok(saidOver(null).some((words) => words.includes("Goblin")), "with no preview it is");
  for (const target of [{ kind: "party", returnFocus: null }, { kind: "tv", returnFocus: null }, { kind: "member", memberId: "p1", name: "Ana", returnFocus: null }] as const) assert.deepEqual(saidOver(target), [], target.kind);
});
