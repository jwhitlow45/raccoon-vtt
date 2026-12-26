import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { OP_VERSION } from "#shared/migrate.ts";
import { browserBuildReload, shouldReloadForBuild, type AppBuild, type Tried } from "./buildReload.ts";
import { leaveTab, memoryStorage as memory, useScripts, useStorage } from "./buildReload.testutil.ts";

const A = "index-AAAAAAAA.js";
const B = "index-BBBBBBBB.js";
const C = "index-CCCCCCCC.js";
const at = (op: number, page: string | null = null): AppBuild => ({ op, page });
const tried = (op: number | null, ...pages: string[]): Tried => ({ op, pages });

beforeEach(() => useScripts(`/assets/${A}`));
afterEach(leaveTab);

describe("the tab's record of the server builds it reloaded for", () => {
  test("a fresh tab holds nothing, and a kept build reads back", () => {
    useStorage(memory());
    const reload = browserBuildReload();
    assert.deepEqual(reload.tried(), tried(null));
    assert.equal(reload.remember(at(70)), true);
    assert.deepEqual(reload.tried(), tried(70));
    assert.equal(reload.remember(at(70, B)), true);
    assert.deepEqual(reload.tried(), tried(70, B));
  });

  test("every build of the client is kept, and a lower op version never lowers the one kept", () => {
    useStorage(memory());
    const reload = browserBuildReload();
    reload.remember(at(71, B));
    reload.remember(at(70, C));
    assert.deepEqual(reload.tried(), tried(71, B, C));
  });

  test("the op version stays under its own key as one number, which a page from before `page` reads, and its record reads here", () => {
    const storage = memory();
    useStorage(storage);
    storage.kept.set("raccoon.buildReloadFor", "69");
    assert.deepEqual(browserBuildReload().tried(), tried(69));
    browserBuildReload().remember(at(70, B));
    assert.equal(storage.kept.get("raccoon.buildReloadFor"), "70");
  });

  test("storage that reads but refuses writes keeps nothing, and remember says so", () => {
    useStorage(memory({ setItem: () => { throw new Error("QuotaExceededError"); } }));
    const reload = browserBuildReload();
    assert.deepEqual(reload.tried(), tried(null));
    assert.equal(reload.remember(at(70, B)), false);
  });

  test("storage that takes a write and keeps nothing is not a record either, for either half", () => {
    useStorage(memory({ setItem: () => undefined }));
    assert.equal(browserBuildReload().remember(at(70)), false);
    const half = memory();
    useStorage({ getItem: half.getItem, setItem: (key, value) => (value.includes(B) ? undefined : half.setItem(key, value)) });
    assert.equal(browserBuildReload().remember(at(70, B)), false);
  });

  test("storage that cannot be read says unknown, and so does a value that is no version", () => {
    useStorage(memory({ getItem: () => { throw new Error("SecurityError"); } }));
    const reload = browserBuildReload();
    assert.equal(reload.tried(), "unknown");
    assert.equal(reload.remember(at(70, B)), false);
    const odd = memory();
    odd.kept.set("raccoon.buildReloadFor", "soon");
    useStorage(odd);
    assert.equal(browserBuildReload().tried(), "unknown");
  });

  test("no storage at all says unknown", () => {
    useStorage(undefined);
    assert.equal(browserBuildReload().tried(), "unknown");
  });
});

describe("the build a page says it was loaded from", () => {
  test("its entry script's name, whatever other module scripts stand on the page", () => {
    useScripts("/@vite/client", "/injected.js", `/assets/${B}?v=1`);
    assert.deepEqual(browserBuildReload().own, at(OP_VERSION, B));
  });

  test("none in development, where the page loads the sources", () => {
    useScripts("/@vite/client", "/main.tsx?t=1");
    assert.deepEqual(browserBuildReload().own, at(OP_VERSION, null));
  });
});

describe("whether a page reloads for the server's build", () => {
  const rows: [string, boolean, AppBuild, AppBuild, Tried | "unknown"][] = [
    ["a higher op version", true, at(11), at(10), tried(null)],
    ["a higher op version than the one tried", true, at(11), at(10), tried(10)],
    ["an op version already tried", false, at(11), at(10), tried(11)],
    ["a lower op version than the one tried", false, at(11), at(10), tried(12)],
    ["the same op version", false, at(10), at(10), tried(null)],
    ["a higher op version with the same client", true, at(11, A), at(10, A), tried(null)],
    ["the same build", false, at(10, A), at(10, A), tried(null)],
    ["another build at the same op version", true, at(10, B), at(10, A), tried(null)],
    ["another build when a third was tried", true, at(10, B), at(10, A), tried(10, C)],
    ["another build already tried", false, at(10, B), at(10, A), tried(10, B, C)],
    ["a server set back to an older build", true, at(9, B), at(10, A), tried(null)],
    ["a server set back, already tried", false, at(9, B), at(10, A), tried(9, B)],
    ["a server that names no build", false, at(10, null), at(10, A), tried(null)],
    ["an older server that names no build", false, at(9, null), at(10, A), tried(null)],
    ["a page that cannot name its own build", false, at(10, B), at(10, null), tried(null)],
    ["neither names one", false, at(10, null), at(10, null), tried(null)],
    ["a tab that cannot say what it tried", false, at(11, B), at(10, A), "unknown"],
  ];
  for (const [name, reloads, server, own, before] of rows) {
    test(`${name}: ${reloads ? "reloads" : "stays"}`, () => assert.equal(shouldReloadForBuild(server, own, before), reloads));
  }
});

describe("no loop, whatever the reload brings back", () => {
  /** How often a tab reloads over a run of servers it meets, each reload bringing the build `lands` says. */
  function reloads(start: AppBuild, servers: readonly AppBuild[], lands: (server: AppBuild, own: AppBuild, i: number) => AppBuild): number {
    useStorage(memory());
    const tab = browserBuildReload();
    let own = start;
    let count = 0;
    servers.forEach((server, i) => {
      // The page a reload brings connects again at once, to the same server.
      for (let again = 0; again < 10 && shouldReloadForBuild(server, own, tab.tried()); again++) {
        assert.equal(tab.remember(server), true);
        own = lands(server, own, i);
        count++;
      }
    });
    return count;
  }
  const times = <T,>(n: number, of: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => of(i));

  test("a new page after one reload", () => assert.equal(reloads(at(10, A), times(20, () => at(10, B)), (server) => server), 1));

  test("a cached page, or a proxy that serves an old one: one reload per build", () => {
    assert.equal(reloads(at(10, A), times(20, () => at(10, B)), (_server, own) => own), 1);
    assert.equal(reloads(at(10, A), [...times(5, () => at(10, B)), ...times(5, () => at(10, C))], (_server, own) => own), 2);
  });

  test("a cached page behind a higher op version and another build at once: one reload, not one for each", () => {
    assert.equal(reloads(at(10, A), times(20, () => at(11, B)), (_server, own) => own), 1);
  });

  test("two servers behind one address: at most one reload for each of their builds", () => {
    const pair = (a: AppBuild, b: AppBuild) => times(50, (i) => (i % 2 ? a : b));
    for (const [a, b] of [[at(10, A), at(10, B)], [at(10, A), at(11, B)], [at(11, A), at(10, B)]] as const) {
      // Each reload lands on the server it was for, on the other one, or on either in turn.
      for (const lands of [(s: AppBuild) => s, (s: AppBuild) => (s === a ? b : a), (_s: AppBuild, _o: AppBuild, i: number) => (i % 3 ? a : b)]) {
        const count = reloads(a, pair(a, b), lands);
        assert.ok(count >= 1 && count <= 2, `${count} reloads`);
      }
    }
  });

  test("a server set back to the build before, and forward again: one reload each way, then no more for either", () => {
    assert.equal(reloads(at(10, A), [at(10, B), at(10, A), at(10, B), at(10, A)], (server) => server), 2);
  });
});
