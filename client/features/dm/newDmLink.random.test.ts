import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { rng } from "#shared/testutil.ts";

/*
 * Two or three tabs of one browser that replace one room's DM link, with the
 * server's answers and the tabs' messages to each other in any order. The
 * server makes one link after another and only its last one works, so once
 * all is quiet no tab may hold another, and the last one may not be lost.
 */

type Module = typeof import("./newDmLink.ts");
type Message = { room: string; revision: number };

/** Messages on their way, each to one tab, until a test lets them land. */
const onTheWay: (() => void)[] = [];
const ears = new Set<FakeChannel>();
class FakeChannel {
  onmessage: ((e: { data: Message }) => void) | null = null;
  constructor() {
    ears.add(this);
  }
  postMessage(data: Message) {
    for (const ear of ears) if (ear !== this) onTheWay.push(() => ear.onmessage?.({ data }));
  }
}
Object.assign(globalThis, { BroadcastChannel: FakeChannel, window: { addEventListener() {}, removeEventListener() {} } });

const settled = () => new Promise<void>((done) => setImmediate(done));
const load = async (n: number) => (await import(`./newDmLink.ts?random=${n}`)) as Module;

test("whatever order the answers and the messages come in, the last link made is the one that stays, in the tab that made it", async () => {
  const all = await Promise.all([0, 1, 2].map(load));
  let overlapped = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const random = rng(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
    const room = `r${seed}`;
    const tabs = all.slice(0, 2 + Math.floor(random() * 2));
    let revision = 0;
    let lastBy: Module | null = null;
    /** Requests the server has not taken yet, and its answers on their way back. */
    const requests: (() => void)[] = [];
    const answers: (() => void)[] = [];
    let presses = 2 + Math.floor(random() * 3);
    while (presses > 0 || requests.length > 0 || answers.length > 0 || onTheWay.length > 0) {
      const next = pick([...(presses > 0 ? ["press"] : []), ...(requests.length > 0 ? ["serve"] : []), ...(answers.length > 0 ? ["answer"] : []), ...(onTheWay.length > 0 ? ["message"] : [])]);
      const take = (from: (() => void)[]) => from.splice(Math.floor(random() * from.length), 1)[0]!();
      if (next === "press") {
        presses--;
        const tab = pick(tabs);
        void tab.replaceDmLink(room, () => new Promise((done) => requests.push(() => {
          const made = ++revision;
          lastBy = tab;
          answers.push(() => done({ path: `/r/${room}#dm=${made}`, revision: made }));
        })), String);
      } else if (next === "serve") take(requests);
      else if (next === "answer") take(answers);
      else take(onTheWay);
      if (answers.length > 1) overlapped++;
      await settled();
    }
    const held = tabs.map((tab) => tab.newDmLinkOf(room));
    assert.deepEqual(held.filter((link) => link?.at === "made"), [{ at: "made", path: `/r/${room}#dm=${revision}`, revision }], `seed ${seed}: ${JSON.stringify(held)}`);
    assert.equal(tabs[held.findIndex((link) => link?.at === "made")], lastBy, `seed ${seed}`);
    assert.ok(held.every((link) => link === null || link.at !== "asked"), `seed ${seed}: one still waits`);
    for (const tab of tabs) tab.forgetDmLink(room);
  }
  assert.ok(overlapped > 100, `${overlapped} moments with two answers under way`);
});
