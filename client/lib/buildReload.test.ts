import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { OP_VERSION } from "#shared/migrate.ts";
import { browserBuildReload, shouldReloadForBuild, type AppBuild, type Tried } from "./buildReload.ts";
import { leaveTab, memoryStorage as memory, useScripts, useStorage } from "./buildReload.testutil.ts";

const A = "index-AAAAAAAA.js";
const B = "index-BBBBBBBB.js";
const C = "index-CCCCCCCC.js";
const at = (op: number, page: string | null = null): AppBuild => ({ op, page });
const tried = (op: number | null, ...pages: string[]): Tried => ({ op, pages, agreed: false });
/** The same, and a server has named the page's own build since. */
const agreed = (op: number | null, ...pages: string[]): Tried => ({ op, pages, agreed: true });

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

  test("a server naming the page's own build is kept until the next reload", () => {
    useStorage(memory());
    browserBuildReload().remember(at(70, B));
    browserBuildReload().agree();
    assert.deepEqual(browserBuildReload().tried(), agreed(70, B));
    browserBuildReload().remember(at(70, C));
    assert.deepEqual(browserBuildReload().tried(), tried(70, B, C));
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
    reload.agree();
    assert.deepEqual(reload.tried(), tried(null));
  });

  test("storage that takes a write and keeps nothing is not a record either, for any part of it", () => {
    useStorage(memory({ setItem: () => undefined }));
    assert.equal(browserBuildReload().remember(at(70)), false);
    for (const lost of [B, "no"]) {
      const some = memory();
      useStorage({ getItem: some.getItem, setItem: (key, value) => (value === lost ? undefined : some.setItem(key, value)) });
      assert.equal(browserBuildReload().remember(at(70, B)), false, lost);
    }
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
    ["another build tried last", false, at(10, B), at(10, A), tried(10, C, B)],
    ["another build already tried, and the page's own named since", true, at(10, B), at(10, A), agreed(10, B, C)],
    ["another build tried twice, and the page's own named since", true, at(10, B), at(10, A), agreed(10, B, A, B)],
    ["another build tried three times", false, at(10, B), at(10, A), agreed(10, B, A, B, A, B)],
    ["another build when a third was tried three times", true, at(10, B), at(10, A), agreed(10, C, A, C, A, C)],
    ["a server set back to an older build", true, at(9, B), at(10, A), tried(null)],
    ["a server set back, already tried", false, at(9, B), at(10, A), tried(9, B)],
    ["the higher op version again after a server set back", true, at(11, B), at(10, A), agreed(11, B, A)],
    ["a higher op version of a build tried three times", false, at(11, B), at(10, A), tried(10, B, B, B)],
    ["a higher op version already tried, of a server that names no build", false, at(11), at(10, A), agreed(11, B)],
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
  type Lands = (server: AppBuild, own: AppBuild, i: number) => AppBuild;
  const onServer: Lands = (server) => server;
  const onCache: Lands = (_server, own) => own;

  /** A tab on `start` that meets the servers one by one: the builds it reloads for, in order, and the build it ends on. */
  function run(start: AppBuild, servers: readonly AppBuild[], lands: Lands): { reloads: AppBuild[]; own: AppBuild } {
    useStorage(memory());
    const tab = browserBuildReload();
    let own = start;
    const reloads: AppBuild[] = [];
    servers.forEach((server, i) => {
      // The page a reload brings connects again at once, to the same server.
      for (let again = 0; again < 10; again++) {
        if (server.page !== null && server.page === own.page) tab.agree();
        if (!shouldReloadForBuild(server, own, tab.tried())) break;
        assert.equal(tab.remember(server), true);
        reloads.push(server);
        own = lands(server, own, i);
      }
    });
    return { reloads, own };
  }
  const times = <T,>(n: number, of: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => of(i));

  test("a new page after one reload", () => assert.equal(run(at(10, A), times(20, () => at(10, B)), onServer).reloads.length, 1));

  test("a cached page, or a proxy that serves an old one: one reload per build, in a row or by turns", () => {
    assert.equal(run(at(10, A), times(20, () => at(10, B)), onCache).reloads.length, 1);
    assert.equal(run(at(10, A), [...times(5, () => at(10, B)), ...times(5, () => at(10, C))], onCache).reloads.length, 2);
    assert.equal(run(at(10, A), times(50, (i) => at(10, i % 2 ? B : C)), onCache).reloads.length, 2);
  });

  test("a cached page behind a higher op version and another build at once: one reload, not one for each", () => {
    assert.equal(run(at(10, A), times(20, () => at(11, B)), onCache).reloads.length, 1);
  });

  test("two servers behind one address: at most three reloads for each of their builds", () => {
    const pair = (a: AppBuild, b: AppBuild) => times(50, (i) => (i % 2 ? a : b));
    for (const [a, b] of [[at(10, A), at(10, B)], [at(10, A), at(11, B)], [at(11, A), at(10, B)]] as const) {
      // Each reload lands on the server it was for, on the other one, or on either in turn.
      for (const lands of [onServer, (s: AppBuild) => (s === a ? b : a), (_s: AppBuild, _o: AppBuild, i: number) => (i % 3 ? a : b)]) {
        const { reloads } = run(a, pair(a, b), lands);
        assert.ok(reloads.length >= 1);
        for (const s of [a, b]) assert.ok(reloads.filter((r) => r === s).length <= 3, `${reloads.map((r) => r.page).join(" ")}`);
      }
    }
  });

  test("a server set back to the build before, and forward again: the page follows it each time, three times to each build", () => {
    // The second pair as a raised change format goes: the server set back is below the page, and forward again it has the version already tried.
    for (const [a, b] of [[at(10, A), at(10, B)], [at(10, A), at(11, B)]] as const) {
      for (let n = 1; n <= 6; n++) {
        const servers = times(n, (i) => (i % 2 ? a : b));
        assert.deepEqual(run(a, servers, onServer), { reloads: servers, own: servers.at(-1) });
      }
      assert.equal(run(a, times(20, (i) => (i % 2 ? a : b)), onServer).reloads.length, 6);
    }
  });

  test("told of a build by a server that then went back, the page still follows once only the new build is left", () => {
    const [a, b] = [at(10, A), at(11, B)];
    // The first reload is answered by the server set back meanwhile, and so brings the old page.
    assert.deepEqual(run(a, [b, a, ...times(5, () => b)], (server, own, i) => (i === 0 ? own : server)), { reloads: [b, b], own: b });
  });

  test("a reload by hand back to the old build, which the tab keeps no record of, does not keep it there", () => {
    const [a, b] = [at(10, A), at(11, B)];
    useStorage(memory());
    const tab = browserBuildReload();
    assert.ok(shouldReloadForBuild(b, a, tab.tried()));
    tab.remember(b);
    tab.agree();
    // The server goes back while a form holds the page, whose person presses Reload now, and the old page finds its own build.
    tab.agree();
    assert.ok(shouldReloadForBuild(b, a, tab.tried()), "the new build comes back");
  });

  test("whatever servers a tab meets and whatever each reload brings, no build gets more than three", () => {
    let seed = 11;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const builds = [at(10, A), at(11, B), at(11, C), at(10, null), at(12, null)];
    for (let round = 0; round < 300; round++) {
      const { reloads } = run(builds[pick(3)]!, times(60, () => builds[pick(5)]!), () => builds[pick(3)]!);
      for (const s of builds) assert.ok(reloads.filter((r) => r === s).length <= (s.page === null ? 1 : 3), `round ${round}`);
    }
  });
});
