import assert from "node:assert/strict";
import { test } from "node:test";
import { GUARD_READS, guardPath, lockLocation, ownSocketName, readGuard, type GuardIo, type LocationDeps } from "./lock.ts";

/**
 * Where the lock lives (docs/design/design-v1-local-app.md 8.1,
 * D-261113-092, 105): a per-user folder no caller's environment can move,
 * a fallback under the home folder when that folder is missing, not
 * private, or would make the socket's path too long, and words instead of a
 * lock when even the fallback is too long. The processes themselves are in
 * lock.itest.ts.
 */

const HASH = "0123456789abcdef";
const made: string[] = [];

function deps(over: Partial<LocationDeps> & Pick<LocationDeps, "platform">): LocationDeps {
  return {
    uid: 1000,
    home: "/home/dm",
    ownPrivateDir: () => true,
    makeFallbackDir: (dir) => made.push(dir),
    ...over,
  };
}

test("Linux uses /run/user/<uid> by its fixed name when it is the user's own", () => {
  const seen: string[] = [];
  const at = lockLocation(HASH, deps({ platform: "linux", ownPrivateDir: (dir) => (seen.push(dir), true) }));
  assert.deepEqual(at, { path: "/run/user/1000/raccoonvtt-0123456789abcdef.sock" });
  assert.equal(seen[0], "/run/user/1000");
});

test("Linux falls back to ~/.cache/RaccoonVTT when /run/user/<uid> is missing or open to others", () => {
  made.length = 0;
  const at = lockLocation(HASH, deps({ platform: "linux", ownPrivateDir: (dir) => dir !== "/run/user/1000" }));
  assert.deepEqual(at, { path: "/home/dm/.cache/RaccoonVTT/raccoonvtt-0123456789abcdef.sock" });
  assert.deepEqual(made, ["/home/dm/.cache/RaccoonVTT"]);
});

test("a socket path past 107 bytes on Linux falls back to the home folder", () => {
  const long = `/run/${"x".repeat(80)}`;
  const at = lockLocation(HASH, deps({ platform: "linux", runtimeDir: () => long }));
  assert.deepEqual(at, { path: "/home/dm/.cache/RaccoonVTT/raccoonvtt-0123456789abcdef.sock" });
  // 107 bytes exactly still fits.
  const name = "/raccoonvtt-0123456789abcdef.sock";
  const exact = `/r${"y".repeat(107 - name.length - 2)}`;
  assert.equal(Buffer.byteLength(exact + name), 107);
  assert.deepEqual(lockLocation(HASH, deps({ platform: "linux", runtimeDir: () => exact })), { path: exact + name });
});

test("macOS uses its per-user temp folder, up to 103 bytes", () => {
  const name = "/raccoonvtt-0123456789abcdef.sock";
  const fits = `/usertemp/${"a".repeat(103 - name.length - "/usertemp/".length)}`;
  assert.deepEqual(lockLocation(HASH, deps({ platform: "darwin", runtimeDir: () => fits })), { path: fits + name });
  const over = `${fits}b`;
  assert.deepEqual(lockLocation(HASH, deps({ platform: "darwin", home: "/Volumes/home/dm", runtimeDir: () => over })), {
    path: "/Volumes/home/dm/.cache/RaccoonVTT/raccoonvtt-0123456789abcdef.sock",
  });
  assert.deepEqual(lockLocation(HASH, deps({ platform: "darwin", home: "/Volumes/home/dm", runtimeDir: () => null })), {
    path: "/Volumes/home/dm/.cache/RaccoonVTT/raccoonvtt-0123456789abcdef.sock",
  });
});

test("a home folder too long for even the fallback stops with words, and makes no folder", () => {
  made.length = 0;
  const home = `/home/${"z".repeat(90)}`;
  assert.deepEqual(lockLocation(HASH, deps({ platform: "linux", home, ownPrivateDir: () => false })), { error: "pathTooLong" });
  assert.deepEqual(made, []);
});

test("a fallback folder that is not the user's own is refused, never used", () => {
  assert.throws(() => lockLocation(HASH, deps({ platform: "linux", ownPrivateDir: () => false })), /must belong to this user/);
});

test("Windows uses a named pipe, which Windows removes with its owner", () => {
  assert.deepEqual(lockLocation(HASH, deps({ platform: "win32" })), { path: "\\\\.\\pipe\\raccoonvtt-0123456789abcdef" });
});

test("the guard sits beside the socket", () => {
  assert.equal(guardPath("/run/user/1000/raccoonvtt-0123456789abcdef.sock"), "/run/user/1000/raccoonvtt-0123456789abcdef.sock.recover");
});

test("a contender's own socket sits beside the lock's, as long as its name, never its name, guard or a staging folder", () => {
  const socket = "/run/user/1000/raccoonvtt-0123456789abcdef.sock";
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const own = ownSocketName(socket);
    assert.match(own, /^\/run\/user\/1000\/raccoonvtt-0123456789abcdef\.[0-9a-hjkmnp-tv-z]{4}$/);
    assert.equal(Buffer.byteLength(own), Buffer.byteLength(socket));
    seen.add(own);
  }
  assert.ok(seen.size > 1900, `names of their own repeat too often (${seen.size} of 2000)`);
});

const RECORD = { pid: 41, start: 7, boot: "boot-1" };
const noRecord = (): Error => Object.assign(new Error("no owner.json"), { code: "ENOENT" });

/** A guard read that replays its steps in order: a record's text, or the error its read meets. */
function replay(reads: (string | Error)[], there: boolean[]): GuardIo & { reads: () => number; looks: () => number } {
  let read = 0;
  let look = 0;
  return {
    readRecord: async () => {
      const next = reads[Math.min(read++, reads.length - 1)];
      if (next instanceof Error) throw next;
      return next as string;
    },
    exists: () => there[Math.min(look++, there.length - 1)] as boolean,
    reads: () => read,
    looks: () => look,
  };
}

test("a guard swapped between the read and the look is read again, and is the newer owner's", async () => {
  // Its owner moved it aside as it was read, and another contender's guard took its place before the look.
  const io = replay([noRecord(), JSON.stringify(RECORD)], [true]);
  assert.deepEqual(await readGuard("/run/user/1000/x.sock.recover", io), RECORD);
  assert.deepEqual([io.reads(), io.looks()], [2, 1]);
});

test("a guard that stays without its record is unreadable after a bounded number of reads, one after another", async () => {
  const io = replay([noRecord()], [true]);
  assert.equal(await readGuard("/run/user/1000/x.sock.recover", io), "unreadable");
  assert.equal(io.reads(), GUARD_READS);
});

test("a guard gone at the look is gone, at the first read or a later one", async () => {
  assert.equal(await readGuard("/g", replay([noRecord()], [false])), "gone");
  assert.equal(await readGuard("/g", replay([noRecord()], [true, false])), "gone");
});

test("a read that fails otherwise, a look that fails, or a record that is no record is unreadable at once", async () => {
  const denied = Object.assign(new Error("denied"), { code: "EACCES" });
  const blind: GuardIo = {
    ...replay([noRecord(), JSON.stringify(RECORD)], [true]),
    exists: () => {
      throw denied;
    },
  };
  for (const io of [
    replay([denied, JSON.stringify(RECORD)], [true]),
    blind,
    replay(["{", JSON.stringify(RECORD)], [true]),
    replay([JSON.stringify({ pid: 41 }), JSON.stringify(RECORD)], [true]),
  ]) {
    assert.equal(await readGuard("/g", io), "unreadable");
  }
});
