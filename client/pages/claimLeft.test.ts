import { fakeWindow, PageEvent, place, settled, type as typeText } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { api, ApiError } from "../lib/api.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Claim } = await import("./Claim.tsx");
const { DmLinkEntry } = await import("./DmLinkEntry.tsx");

/* A DM link on a slow line, left with Back before its answer came, used to take the page the person went to on to the room. */

const replaced: string[] = [];
const pushed: string[] = [];
const history = { state: null, replaceState: (_state: unknown, _title: string, path: string) => void replaced.push(path), pushState: (_state: unknown, _title: string, path: string) => void pushed.push(path) };
Object.assign(globalThis, { history });
Object.assign(fakeWindow, { history });

const real = { getMe: api.getMe, claimDm: api.claimDm };
afterEach(() => Object.assign(api, real));

type Step = "check" | "claim";

/** A link opened and answered up to `until`, left there or not, and answered on. */
async function opened(secret: string, left: Step | null, refused = false) {
  let me!: () => void;
  let claimed!: () => void;
  let posts = 0;
  replaced.length = 0;
  api.getMe = () => new Promise((_resolve, reject) => (me = () => reject(new ApiError(401, "no member", undefined, null))));
  api.claimDm = () => {
    posts++;
    return new Promise((resolve, reject) => (claimed = () => (refused ? reject(new ApiError(404, "no such link", undefined, null)) : resolve(undefined as never))));
  };
  const at = place();
  const root = createRoot(at.root as never);
  let done = 0;
  root.render(createElement(Claim, { roomId: "K7QH2MXA", fragment: { kind: "dm", secret }, onDone: () => done++ }));
  await settled();
  if (left === "check") root.unmount();
  me();
  await settled();
  if (left === "claim") root.unmount();
  claimed?.();
  await settled();
  if (left === null) root.unmount();
  at.remove();
  return { done, posts, replaced: [...replaced] };
}

test("a DM link signs this device in and goes on to the room", async () => {
  assert.deepEqual(await opened("s1", null), { done: 1, posts: 1, replaced: ["/r/K7QH-2MXA"] });
});

test("left before its answer, it goes nowhere, whatever the answer", async () => {
  assert.deepEqual(await opened("s2", "claim"), { done: 0, posts: 1, replaced: [] });
  assert.deepEqual(await opened("s3", "claim", true), { done: 0, posts: 1, replaced: [] });
});

test("an invite pasted on Home goes on to its room, unless the person left Home while it was checked", async () => {
  const realInvite = api.redeemBareInvite;
  try {
    for (const [leaves, refused] of [[false, false], [false, true], [true, false], [true, true]]) {
      let answer!: () => void;
      const chooses = new ApiError(409, "choose", "choose_member", null, { roomId: "K7QH2MXA" });
      api.redeemBareInvite = () => new Promise((resolve, reject) => (answer = () => (refused ? reject(chooses) : resolve({ roomId: "K7QH2MXA" } as never))));
      pushed.length = 0;
      const at = place();
      const root = createRoot(at.root as never);
      root.render(createElement(DmLinkEntry, {}));
      await settled();
      const secret = `${leaves}${refused}`.padEnd(43, "x");
      at.root.querySelector("input")!.focus();
      await typeText(secret);
      at.root.querySelector("form")!.dispatchEvent(new PageEvent("submit"));
      await settled();
      if (leaves) root.unmount();
      answer();
      await settled();
      assert.deepEqual(pushed, leaves ? [] : [refused ? `/r/K7QH-2MXA#invite=${secret}` : "/r/K7QH-2MXA"]);
      if (!leaves) root.unmount();
      at.remove();
    }
  } finally {
    api.redeemBareInvite = realInvite;
  }
});

test("left while it still asks who this device is, it signs nobody in", async () => {
  assert.deepEqual(await opened("s4", "check"), { done: 0, posts: 0, replaced: [] });
});
