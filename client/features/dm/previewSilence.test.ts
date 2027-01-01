import "../../components/testing/register.ts";
import { fakeWindow, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { member, room, token } from "#shared/testutil.ts";

/*
 * A preview only shows (docs/design/design-v1-audience-previews.md 5): what
 * would buzz or chime for a player or beside the TV stays silent on the DM's
 * device, whose own board under it has the same ping. Each case runs on a
 * page of its own first, so a silence is the preview's.
 */

const buzzes: unknown[] = [];
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { vibrate: (pattern: unknown) => (buzzes.push(pattern), true), userAgent: "" } });
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {} });
/** A part of an audio context that takes any call, and notes its start. */
const node = (sound: string) => (): unknown => new Proxy(() => {}, { get: (_of, name) => (name === "start" ? () => void buzzes.push(sound) : name === "length" ? 0 : node(sound)()), set: () => true, apply: () => node(sound)() });
class Audio {
  state = "running";
  currentTime = 0;
  sampleRate = 1;
  createOscillator = node("tone");
  createBufferSource = node("noise");
  createBuffer = node("");
  createBiquadFilter = node("");
  createGain = node("");
}
Object.assign(fakeWindow, { AudioContext: Audio });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PingController } = await import("../pings/PingController.ts");
const { useYourTurnNotice } = await import("../encounter/InitiativeStrip.tsx");
const { setSoundOn, useAnnounceTurn } = await import("../encounter/alerts.ts");
const { useTrapAlerts } = await import("../traps/useTrapAlerts.ts");
const { setLowPower } = await import("../device/settings.ts");
const { PreviewContext } = await import("./previewContext.ts");
// A ping's ring runs a frame clock for as long as it shows, which the test page would wait out.
setLowPower(true);

const ends = new Set<() => void>();
afterEach(() => {
  for (const end of ends) end();
  ends.clear();
});

type Kind = "member" | "party" | "tv";

/** Ana's page, her own or a preview, with what stands on it. */
async function open(Part: () => unknown, kind: Kind | null) {
  const state: RoomState = room({ tokens: { a: token("a", { ownerIds: ["p1"] }), b: token("b") } });
  state.members = { dm1: member("dm1", "dm"), p1: { ...member("p1"), name: "Ana" } };
  const { store, ui } = createRoomStore({ roomId: "ROOM", you: { memberId: "p1", role: "player" } });
  store.setState({ view: state, you: { memberId: "p1", role: "player" }, sceneId: "s1" } as never);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(PreviewContext, {
      value: kind && { kind, memberId: "p1", name: "Ana" },
      children: createElement(RoomProvider, { store, actions: {} as never, ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Part as never) }) }),
    }),
  );
  await settled();
  ends.add(() => (root.unmount(), at.remove()));
  buzzes.length = 0;
  const now = async (change: object) => {
    store.setState(change as never);
    await settled();
    return buzzes.splice(0);
  };
  return Object.assign(now, { toasts: () => store.getState().toasts.map((t) => t.text) });
}

const PREVIEWS: readonly Kind[] = ["member", "party", "tv"];

describe("a preview is silent", () => {
  test("for a ping of somebody else's and for the DM's look here", async () => {
    const pings = () => createElement(PingController, { stage: null } as never);
    const ping = { id: 7, by: "dm1", x: 1, y: 1, sceneId: "s1", at: 0, local: false };
    const ephemeral = { drags: {}, rulers: {}, aoes: {}, pings: [], lasers: {}, focus: null };
    for (const kind of [null, ...PREVIEWS]) {
      const now = await open(pings, kind);
      assert.deepEqual(await now({ ephemeral: { ...ephemeral, pings: [ping] } }), kind ? [] : ["tone", 60], `a ping, ${kind}`);
      assert.deepEqual(await now({ ephemeral: { ...ephemeral, focus: { id: 9, x: 1, y: 1, sceneId: "s1" } } }), kind ? [] : [120], `look here, ${kind}`);
    }
  });

  test("as the previewed player's turn comes, which still shows", async () => {
    let shown = false;
    const turn = () => ((shown = useYourTurnNotice()), null);
    const fight = (activeEntryId: string) => ({ round: 1, activeEntryId, entries: [{ id: "one", tokenId: "a", initiative: 12, order: 0 }, { id: "two", tokenId: "b", initiative: 15, order: 1 }] });
    for (const kind of [null, "member"] as const) {
      const now = await open(turn, kind);
      const state = room({ tokens: { a: token("a", { ownerIds: ["p1"] }), b: token("b") } });
      await now({ view: { ...state, encounter: fight("two") } });
      assert.deepEqual(await now({ view: { ...state, encounter: fight("one") } }), kind ? [] : [[120, 80, 120]], String(kind));
      assert.equal(shown, true, String(kind));
    }
  });

  test("as a trap springs on the previewed player's creature, which still says so", async (t) => {
    setSoundOn(true);
    t.after(() => setSoundOn(false));
    for (const kind of [null, "member"] as const) {
      const now = await open(() => (useTrapAlerts(), null), kind);
      const state = room({ tokens: { a: token("a", { ownerIds: ["p1"] }) } });
      const sprung = { id: "12:1", at: "", kind: "event", data: { type: "trapSeen", by: ["a"], message: "The floor gives way!", sound: "crash" } };
      assert.deepEqual(await now({ view: { ...state, trapSeen: [sprung] } }), kind ? [] : ["noise"], String(kind));
      assert.match(now.toasts().join(), /The floor gives way!/, String(kind));
    }
  });

  test("for what else calls for a player: time that is up and a roll asked for, which go by the same call", async () => {
    for (const kind of [null, ...PREVIEWS]) {
      let call = () => {};
      await open(() => ((call = useAnnounceTurn()), null), kind);
      call();
      assert.equal(buzzes.length, kind ? 0 : 1, String(kind));
    }
  });
});
