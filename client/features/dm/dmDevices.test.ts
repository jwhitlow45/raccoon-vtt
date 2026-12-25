import { page, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api, ApiError } = await import("../../lib/api.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { DmDevices } = await import("./Access.tsx");

/*
 * The DM devices ask before each sign out, and more than one question may
 * stand open. Each says it is at work only while its own device is on the
 * way out.
 */

// The test page has no layout, so nothing scrolls, and the link's address never changes.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }), addEventListener() {}, removeEventListener() {} });

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  Object.assign(api, real);
});

type Answer = { sessionId: string; ok(): void; no(why?: Error): void };

/** The list with a laptop and a tablet in it, and the sign outs that wait for the server's answer, in the order they came. */
async function drawn() {
  let left = ["laptop", "tablet"];
  const waiting: Answer[] = [];
  api.getConfig = (async () => ({})) as unknown as typeof api.getConfig;
  api.listDmDevices = async () => ({ devices: left.map((sessionId) => ({ sessionId, memberId: "dm1", device: sessionId, lastSeenAt: new Date().toISOString(), online: true, current: false })), invites: [] });
  api.revokeDmDevice = (_roomId, sessionId) =>
    new Promise<void>((done, fail) => {
      waiting.push({
        sessionId,
        ok() {
          left = left.filter((id) => id !== sessionId);
          done();
        },
        no: (why = new Error("refused")) => fail(why),
      });
    });
  const store = createStore(() => ({ view: room(), you: DM, roomId: "r1", online: [], accessVersion: 0 }));
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(DmDevices) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
  };
  const rows = () => at.root.querySelectorAll("li");
  const row = (device: string) => rows().find((li) => li.textContent.includes(device))!;
  /** The question's red button, the last one of its row. */
  const deed = (device: string) => row(device).querySelectorAll("button").at(-1)!;
  const ask = (device: string) => pointer(row(device).querySelector("button")!);
  const answer = (on: PageElement) => pointer(on, { at: performance.now() + PRESS_AGAIN_MS + 100 });
  return { waiting, rows, deed, ask, answer, busy: (device: string) => deed(device).getAttribute("aria-busy") === "true", words: () => at.root.textContent };
}

describe("two questions open among the DM devices", () => {
  test("only the one answered is at work, and the other's answer waits its turn", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.ask("tablet");
    await r.answer(r.deed("laptop"));
    assert.deepEqual([r.busy("laptop"), r.busy("tablet")], [true, false]);
    assert.deepEqual(r.waiting.map((w) => w.sessionId), ["laptop"]);
    await r.answer(r.deed("tablet"));
    assert.deepEqual([r.busy("laptop"), r.busy("tablet")], [true, true]);
    assert.equal(r.waiting.length, 1, "one at a time");
    r.waiting[0]!.ok();
    await settled();
    assert.deepEqual(r.waiting.map((w) => w.sessionId), ["laptop", "tablet"]);
    assert.equal(r.rows().length, 1);
    assert.equal(r.busy("tablet"), true);
    r.waiting[1]!.ok();
    await settled();
    assert.equal(r.rows().length, 0);
    assert.ok(page.body.textContent.includes("No DM devices."));
  });

  test("a sign out the server refused says so after the next one went through", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.ask("tablet");
    await r.answer(r.deed("laptop"));
    await r.answer(r.deed("tablet"));
    r.waiting[0]!.no();
    await settled();
    r.waiting[1]!.ok();
    await settled();
    assert.equal(r.rows().length, 1);
    assert.match(r.words(), /Something went wrong/);
  });

  test("a device that is out already is no failure", async () => {
    const r = await drawn();
    await r.ask("laptop");
    await r.answer(r.deed("laptop"));
    r.waiting[0]!.no(new ApiError(404, "Not found.", "not_found", null));
    await settled();
    assert.doesNotMatch(r.words(), /went wrong|Not found/);
  });
});
