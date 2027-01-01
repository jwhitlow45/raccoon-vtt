/**
 * The DM guide's picture of turn alerts (docs/dm-guide.md, "Turn alerts"):
 * turn-alerts.webp, a player's This device on a phone held upright, with the
 * switch Alert me on my turn turned on.
 *
 * The server runs with TURN_ALERTS=1 and sends to the e2e fake push service
 * (e2e/harness.ts FakePush) on GUIDE_PORT + 1, so nothing leaves the machine.
 * The phone's browser has no push service in a headless run, so the page's
 * push manager is stubbed with real P-256 keys, as e2e/turnalerts.e2e.ts does.
 * Run as scripts/guideRoom.ts says.
 */
import type { webcrypto } from "node:crypto";
import { uuidv7 } from "../shared/ids.ts";
import { FakePush, waitFor } from "../e2e/harness.ts";
import { actor, enter, guideRoom, openSheet, picture, PORT, scrollToTop } from "./guideRoom.ts";

/** The page's push manager, answering with an endpoint the server's list takes and keys made here. */
function stubPush(): void {
  const b64 = (buf: ArrayBuffer | Uint8Array) =>
    btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const pm = (globalThis as unknown as { PushManager?: { prototype: Record<string, unknown> } }).PushManager;
  if (!pm) return;
  let made: { endpoint: string; key: string; p256dh: string; auth: string } | null = null;
  const wrap = (rec: NonNullable<typeof made>) => ({
    endpoint: rec.endpoint,
    expirationTime: null,
    options: { userVisibleOnly: true, applicationServerKey: bytes(rec.key).buffer },
    getKey: (name: string) => bytes(name === "p256dh" ? rec.p256dh : rec.auth).buffer,
    toJSON: () => ({ endpoint: rec.endpoint, expirationTime: null, keys: { p256dh: rec.p256dh, auth: rec.auth } }),
    unsubscribe: async () => {
      made = null;
      return true;
    },
  });
  pm.prototype.getSubscription = async () => (made ? wrap(made) : null);
  pm.prototype.subscribe = async (options: { applicationServerKey: ArrayBuffer | Uint8Array }) => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as webcrypto.CryptoKeyPair;
    made = {
      endpoint: `https://fcm.googleapis.com/fcm/send/guide-${crypto.randomUUID()}`,
      key: b64(options.applicationServerKey),
      p256dh: b64(await crypto.subtle.exportKey("raw", pair.publicKey)),
      auth: b64(crypto.getRandomValues(new Uint8Array(16))),
    };
    return wrap(made);
  };
}

const push = await FakePush.start(PORT + 1);
try {
  await guideRoom("turn-alerts", { server: { turnAlerts: { fakePush: push.origin } } }, async (room) => {
    const seat = await room.join("Pat", "#30a46c");
    // With a character of Pat's own on the map, so no notice offers to make or place one.
    const bree = uuidv7();
    await room.ops.send({ t: "character.create", character: { id: bree, name: "Bree", size: "medium", ownerIds: [seat.id], actor: actor(20) } });
    await room.ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: room.sceneId, kind: "pc", name: "Bree", size: "medium", x: 14, y: 4, visibility: "all", disposition: "ally", actor: { ref: bree } } });
    await seat.context.addInitScript(stubPush);
    await seat.context.grantPermissions(["notifications"], { origin: room.origin });
    const pat = await enter(room, seat);
    const menu = await openSheet(pat, "Menu");
    await menu.getByRole("button", { name: /^This device/ }).tap();
    await menu.locator('[data-turn-alerts-storage="ready"]').waitFor({ state: "attached" });
    const turnSwitch = menu.getByRole("switch", { name: "Alert me on my turn" });
    await turnSwitch.tap();
    await waitFor("the switch on", async () => ((await turnSwitch.getAttribute("aria-checked")) === "true" ? true : null), 20_000);
    await menu.locator("[data-turn-alerts-line]").filter({ hasText: "On for every room you play in on this device." }).waitFor();
    await scrollToTop(turnSwitch, 24);
    await picture(pat, "turn-alerts");
  });
} finally {
  await push.close();
}
