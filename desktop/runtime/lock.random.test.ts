import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { acquireLock, type HeldLock, type Listener, type LockIo, type LockOutcome } from "./lock.ts";

/**
 * The lock over many orders of its contenders' system calls
 * (docs/design/design-v1-local-app.md 8.1, D-261211-050). A model system
 * holds the socket names, the guard and a clock, and runs one contender's
 * step at a time in the order a scheduler picks. A bind and the listen after
 * it are two steps, as they are to the system, which can pause a process
 * between them while others run: a socket bound and not yet listening
 * refuses connections, as a dead one does. A close is Node's: whatever the
 * bound name names is unlinked, then the socket stops. Contenders are also
 * killed at random steps, leaving their files, and owners let go at random
 * steps. A contender that ends without the lock, or lets it go, exits, as
 * the app does, so a guard record it left behind names a process that is
 * gone. The rules, checked after every step and at the end:
 *
 * - one owner: never two contenders holding the lock at once
 * - an owner answers at the path: while a contender holds the lock, the path names its listening socket
 * - a guard goes only by its owner's hand
 * - every contender ends, with the lock, as already running, or with
 *   guardLeft only once a guard's owner was killed
 * - a free folder is taken: with nobody killed and nobody letting go, one contender holds it at the end
 * - a clean end leaves nothing: once every owner lets go, only killed contenders' files remain
 */

const PATH = "/run/user/1000/raccoonvtt-0123456789abcdef.sock";
const MAX_STEPS = 20_000;

type Sock = { owner: number; nonce: string; state: "bound" | "listening" | "closed" };
type Step = { who: number; kind: string; run: () => void };

type Contender = {
  id: number;
  alive: boolean;
  outcome: LockOutcome | null;
  error: unknown;
  /** Set once it starts to let the lock go: from then on it no longer holds it. */
  letGo: boolean;
  /** Set once it ends without the lock or has let it go: its process is gone, as a killed one's is. */
  exited: boolean;
};

type StartOptions = { claim?: () => Promise<boolean>; mayThrow?: boolean };

class World {
  readonly files = new Map<string, Sock>();
  guard: { owner: number } | null = null;
  /** Whether a guard's owner was ever killed while it held it, the one case that ends in guardLeft. */
  deadGuard = false;
  clock = 0;
  pending: Step[] = [];
  readonly violations: string[] = [];
  readonly contenders = new Map<number, Contender>();
  readonly socks: Sock[] = [];

  ioFor(c: Contender): LockIo {
    const step = <T>(kind: string, act: () => T): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        this.pending.push({
          who: c.id,
          kind,
          run: () => {
            try {
              resolve(act());
            } catch (err) {
              reject(err);
            }
          },
        });
      });
    const socks = new Map<Listener, Sock>();
    const sockOf = (listener: Listener): Sock => {
      const sock = socks.get(listener);
      if (!sock) throw new Error("a listener this contender never made");
      return sock;
    };
    return {
      listen: async (name, nonce) => {
        const sock = await step("bind", () => {
          if (this.files.has(name)) return null;
          const made: Sock = { owner: c.id, nonce, state: "bound" };
          this.files.set(name, made);
          this.socks.push(made);
          return made;
        });
        if (!sock) return null;
        await step("listen", () => {
          if (sock.state === "bound") sock.state = "listening";
        });
        const listener: Listener = {
          name,
          close: async () => {
            await step("closeUnlink", () => this.files.delete(name));
            await step("closeSocket", () => {
              sock.state = "closed";
            });
          },
        };
        socks.set(listener, sock);
        return listener;
      },
      probe: async (path) => {
        const at = await step("connect", () => {
          const sock = this.files.get(path);
          if (!sock) return "gone" as const;
          return sock.state === "listening" ? sock : ("refused" as const);
        });
        if (typeof at === "string") return at;
        return step("read", () => ({ answer: at.state === "listening" ? at.nonce : "" }));
      },
      link: (listener, path) =>
        step("link", () => {
          if (this.files.has(path)) return false;
          const sock = sockOf(listener);
          if (this.files.get(listener.name) !== sock) throw Object.assign(new Error(`${listener.name} is gone`), { code: "ENOENT" });
          this.files.set(path, sock);
          return true;
        }),
      names: (path, listener) => step("lstat", () => this.files.get(path) === sockOf(listener)),
      unlink: (path) =>
        step("unlink", () => {
          this.files.delete(path);
        }),
      takeGuard: (_guard, self) =>
        step("takeGuard", () => {
          if (this.guard) return false;
          this.guard = { owner: self.pid };
          return true;
        }),
      releaseGuard: () =>
        step("releaseGuard", () => {
          if (this.guard?.owner !== c.id) this.violations.push(`contender ${c.id} removed a guard it does not hold`);
          this.guard = null;
        }),
      readGuard: () => step("readGuard", () => (this.guard ? { pid: this.guard.owner, start: 1, boot: "boot" } : ("gone" as const))),
      stillRunning: (record) =>
        step("stillRunning", () => {
          const holder = this.contenders.get(record.pid);
          return holder !== undefined && holder.alive && !holder.exited;
        }),
      sleep: () =>
        step("sleep", () => {
          this.clock += 200;
        }),
      now: () => this.clock,
    };
  }

  start(id: number, opts: StartOptions = {}): Contender {
    const c: Contender = { id, alive: true, outcome: null, error: null, letGo: false, exited: false };
    this.contenders.set(id, c);
    const self = { pid: id, start: 1, boot: "boot" };
    acquireLock(PATH, { platform: "linux", self, io: this.ioFor(c), ...(opts.claim ? { claim: opts.claim } : {}) }).then(
      (outcome) => {
        c.outcome = outcome;
        if (!outcome.ok) c.exited = true;
      },
      (err: unknown) => {
        c.error = err;
        c.exited = true;
        if (!opts.mayThrow) this.violations.push(`contender ${id} threw: ${String(err)}`);
      },
    );
    return c;
  }

  kill(c: Contender): void {
    c.alive = false;
    this.pending = this.pending.filter((s) => s.who !== c.id);
    // The system closes a killed process's sockets. Their files stay.
    for (const sock of this.socks) if (sock.owner === c.id) sock.state = "closed";
    if (this.guard?.owner === c.id) this.deadGuard = true;
  }

  letGo(c: Contender): void {
    const outcome = c.outcome;
    if (!outcome?.ok) throw new Error("only an owner lets go");
    c.letGo = true;
    void (outcome.lock as HeldLock).close().then(() => {
      c.exited = true;
    });
  }

  owners(): Contender[] {
    return [...this.contenders.values()].filter((c) => c.alive && c.outcome?.ok && !c.letGo);
  }

  check(when: string): void {
    const owners = this.owners();
    if (owners.length > 1) this.violations.push(`two owners, ${owners.map((o) => o.id).join(" and ")}, ${when}`);
    for (const o of owners) {
      const at = this.files.get(PATH);
      if (at?.owner !== o.id || at.state !== "listening") this.violations.push(`owner ${o.id} does not answer at the path ${when}`);
    }
  }

  /** Runs one step and every move it lets a contender make up to its next step. */
  async run(s: Step): Promise<void> {
    this.pending = this.pending.filter((p) => p !== s);
    s.run();
    await settle();
    this.check(`after ${s.who}'s ${s.kind}`);
  }

  /** One contender's steps alone, until it ends, or stops before or after a step of a kind. */
  async drive(id: number, stop: { before?: string; after?: string } = {}): Promise<void> {
    for (let n = 0; n < MAX_STEPS; n++) {
      await settle();
      const s = this.pending.find((p) => p.who === id);
      if (!s || s.kind === stop.before) return;
      await this.run(s);
      if (s.kind === stop.after) return;
    }
    this.violations.push(`contender ${id} never ended`);
  }

  /** Each contender left alone in turn, until none has a step left. */
  async finish(): Promise<void> {
    for (let n = 0; n < MAX_STEPS && this.pending.length > 0; n++) {
      for (const c of this.contenders.values()) await this.drive(c.id);
      await settle();
    }
  }

  /** The rules that hold once every contender has ended and every owner has let go. */
  async endRules(): Promise<void> {
    await this.finish();
    for (const c of this.contenders.values()) {
      if (c.alive && c.outcome === null && c.error === null) this.violations.push(`contender ${c.id} never ended`);
      const failure = c.outcome && !c.outcome.ok ? c.outcome.error.kind : null;
      if (failure !== null && failure !== "alreadyRunning" && !(failure === "guardLeft" && this.deadGuard)) {
        this.violations.push(`contender ${c.id} ended ${failure}`);
      }
    }
    if (this.guard && this.contenders.get(this.guard.owner)?.alive) this.violations.push(`contender ${this.guard.owner} left its guard`);
    for (const o of this.owners()) this.letGo(o);
    await this.finish();
    for (const [name, sock] of this.files) {
      if (this.contenders.get(sock.owner)?.alive) this.violations.push(`${name} is left by contender ${sock.owner}, which ended cleanly`);
    }
  }
}

/** Lets every contender run to its next step: each moves only on promises, so one turn of the event loop drains them all. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** mulberry32, so a seed replays one order of steps exactly. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Before = "empty" | "stale" | "owner" | "guardLeft";
type Scenario = { seed: number; contenders: number; before: Before; killRate: number; letGoRate: number };

async function scenario({ seed, contenders, before, killRate, letGoRate }: Scenario): Promise<void> {
  const world = new World();
  const rnd = random(seed);
  // Contender 1 sets the folder up alone: it owns it, was killed owning it, or was also killed holding the guard.
  if (before !== "empty") {
    const first = world.start(1);
    await world.drive(1);
    assert.equal(first.outcome?.ok, true, `the first contender took the free folder: ${world.violations.join("; ")}`);
    if (before !== "owner") world.kill(first);
    if (before === "guardLeft") {
      world.guard = { owner: 1 };
      world.deadGuard = true;
    }
  }
  const ids = Array.from({ length: contenders }, (_, i) => i + 2);
  for (const id of ids) world.start(id);
  let killed = false;
  let letGo = false;

  let steps = 0;
  for (; steps < MAX_STEPS; steps++) {
    await settle();
    if (world.pending.length === 0) break;
    const roll = rnd();
    if (roll < killRate) {
      const living = ids.map((id) => world.contenders.get(id) as Contender).filter((c) => c.alive);
      const victim = living[Math.floor(rnd() * living.length)];
      if (victim) {
        world.kill(victim);
        killed = true;
        world.check(`after ${victim.id} was killed`);
        continue;
      }
    } else if (roll < killRate + letGoRate) {
      const owner = world.owners()[0];
      if (owner) {
        world.letGo(owner);
        letGo = true;
        continue;
      }
    }
    await world.run(world.pending[Math.floor(rnd() * world.pending.length)] as Step);
  }
  if (steps === MAX_STEPS) world.violations.push(`no end after ${MAX_STEPS} steps`);

  const won = ids.filter((id) => world.contenders.get(id)?.outcome?.ok).length;
  const firstHolds = before === "owner" && !letGo && world.contenders.get(1)?.alive;
  if (!killed && !letGo && (before === "empty" || before === "stale") && won !== 1) world.violations.push(`${won} contenders took a free folder`);
  if (firstHolds && won !== 0) world.violations.push(`${won} contenders took a folder its first owner still holds`);
  if (before === "guardLeft" && won !== 0) world.violations.push(`${won} contenders passed a dead owner's guard`);
  await world.endRules();
  assert.deepEqual(world.violations, [], JSON.stringify({ seed, contenders, before, killRate, letGoRate }));
}

test("a contender the system pauses between its bind and its listen, while another takes the folder, leaves one owner", async () => {
  // The order run 48690542452 met on macOS: 2 stalls after its bind, and 3 runs alone to its end.
  const world = new World();
  world.start(2);
  world.start(3);
  await world.drive(2, { after: "bind" });
  await world.drive(3);
  await world.drive(2);
  assert.equal(world.owners().length, 1, world.violations.join("; "));
  await world.endRules();
  assert.deepEqual(world.violations, []);
});

test("a contender paused between its bind and its listen, whose rival stops before its unlink, leaves one owner", async () => {
  // The rival saw the stalled socket refuse, took the guard and saw it refuse again. The stalled one then ends before the rival goes on.
  const world = new World();
  world.start(2);
  world.start(3);
  await world.drive(2, { after: "bind" });
  await world.drive(3, { before: "unlink" });
  await world.drive(2);
  await world.drive(3);
  assert.equal(world.owners().length, 1, world.violations.join("; "));
  await world.endRules();
  assert.deepEqual(world.violations, []);
});

/** A folder whose owner, contender 1, was killed holding it: its socket refuses at the path. */
async function staleWorld(): Promise<World> {
  const world = new World();
  const first = world.start(1);
  await world.drive(1);
  assert.equal(first.outcome?.ok, true);
  world.kill(first);
  return world;
}

test("a guard holder whose second look finds the path gone never unlinks the socket a new owner linked there", async () => {
  // Review round 1's order: 2 saw the stale socket and stalls before the guard. 3 recovers it and lets
  // go. 2 takes the guard and finds the path gone, then stalls. 4 links its socket there and owns the lock.
  const world = await staleWorld();
  world.start(2);
  world.start(3);
  const last = world.start(4);
  await world.drive(2, { before: "takeGuard" });
  await world.drive(3);
  world.letGo(world.contenders.get(3) as Contender);
  await world.drive(3);
  await world.drive(2, { after: "takeGuard" });
  await world.drive(2, { after: "connect" });
  await world.drive(4);
  assert.equal(last.outcome?.ok, true);
  await world.drive(2);
  assert.deepEqual(
    world.owners().map((o) => o.id),
    [4],
    world.violations.join("; "),
  );
  await world.endRules();
  assert.deepEqual(world.violations, []);
});

test("a contender that read a guard whose holder then let it go and exited goes on, and never ends as guardLeft", async () => {
  // 2 holds the guard. 3 reads its record and stalls. 2 recovers the socket, lets the guard go, then lets
  // the lock go and exits. 3 finds 2 gone, but the guard it read is no longer there.
  const world = await staleWorld();
  world.start(2);
  const reader = world.start(3);
  await world.drive(2, { after: "takeGuard" });
  await world.drive(3, { after: "readGuard" });
  await world.drive(2);
  world.letGo(world.contenders.get(2) as Contender);
  await world.drive(2);
  await world.drive(3);
  assert.equal(reader.outcome?.ok, true, JSON.stringify(reader.outcome));
  await world.endRules();
  assert.deepEqual(world.violations, []);
});

test("a guard holder whose owner record throws lets the guard go, so the next start takes the folder", async () => {
  const world = await staleWorld();
  const failing = world.start(2, {
    claim: async () => {
      throw new Error("supervisor.json could not be written");
    },
    mayThrow: true,
  });
  await world.drive(2);
  assert.match(String(failing.error), /could not be written/);
  assert.equal(world.guard, null, "the guard is gone");
  const next = world.start(3);
  await world.drive(3);
  assert.equal(next.outcome?.ok, true, JSON.stringify(next.outcome));
  await world.endRules();
  assert.deepEqual(world.violations, []);
});

test("the lock keeps one owner over random orders of steps, kills and letting go", async () => {
  // A failing run's counterexample, as fast-check prints it, runs alone with LOCK_RANDOM_REPLAY.
  const replay = process.env.LOCK_RANDOM_REPLAY;
  if (replay) {
    await scenario((JSON.parse(replay) as [Scenario])[0]);
    return;
  }
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        seed: fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        contenders: fc.integer({ min: 2, max: 8 }),
        before: fc.constantFrom<Before>("empty", "stale", "owner", "guardLeft"),
        killRate: fc.constantFrom(0, 0, 0.005, 0.02),
        letGoRate: fc.constantFrom(0, 0, 0.01, 0.05),
      }),
      scenario,
    ),
    { numRuns: Number(process.env.LOCK_RANDOM_RUNS ?? 400) },
  );
});
