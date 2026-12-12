import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, mock, test } from "node:test";
import { ImageDecoder, type DecoderChild, type DecoderMessage, type DecoderRequest } from "./decoder.ts";
import { AssetError } from "./errors.ts";

/**
 * The decoder (decoder.ts) under random orders of what a child and the
 * clock can do: start or never start, answer, refuse, die before or during
 * a job, answer twice or late, linger after answering, and the server
 * closing in the middle. Each sequence checks these invariants:
 *
 * - SETTLES: every job settles exactly once, whatever the order.
 * - OUTCOME: the job's answer is the first thing that ended it: an answer
 *   or refusal once ready, `bad_image` for a death or the time limit once
 *   ready, `busy` for a child that never got ready or for a close, an error
 *   for an answer before ready.
 * - NO_LIVE_CHILD: once a job's promise settles, its child has exited.
 * - ONE_CHILD: no child starts while another is alive.
 * - CLOSED: after close, every job is `busy` and starts no child.
 */

const START_MS = 500;
const JOB_MS = 1_000;
const EXIT_MS = 200;

class FakeChild extends EventEmitter implements DecoderChild {
  readonly pid: number | undefined;
  exited = false;
  jobs: DecoderRequest[] = [];

  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
    // A spawn that failed has no process to exit.
    this.exited = pid === undefined;
  }

  send(message: DecoderRequest, callback: (err: Error | null) => void): boolean {
    if (this.exited) {
      queueMicrotask(() => callback(new Error("channel closed")));
      return false;
    }
    this.jobs.push(message);
    queueMicrotask(() => callback(null));
    return true;
  }

  kill(signal: NodeJS.Signals): boolean {
    if (this.exited) return false;
    queueMicrotask(() => this.exit(null, signal));
    return true;
  }

  exit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.exited) return;
    this.exited = true;
    this.emit("exit", code, signal);
  }

  say(message: DecoderMessage): void {
    if (!this.exited) this.emit("message", message);
  }
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
}

type Outcome = { kind: "value"; value: string } | { kind: "refused"; status: number; code: string } | { kind: "error" };

function outcomeOf(result: PromiseSettledResult<unknown>): Outcome {
  if (result.status === "fulfilled") return { kind: "value", value: String(result.value) };
  const err = result.reason;
  return err instanceof AssetError ? { kind: "refused", status: err.status, code: err.code } : { kind: "error" };
}

const BUSY: Outcome = { kind: "refused", status: 503, code: "busy" };
const BAD: Outcome = { kind: "refused", status: 422, code: "bad_image" };

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

test("random orders of a child's and the clock's events keep every invariant", async () => {
  for (let seed = 1; seed <= 400; seed++) {
    const rand = prng(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const children: FakeChild[] = [];
    const decoder = new ImageDecoder({
      spawn: () => {
        assert.ok(
          children.every((c) => c.exited),
          `seed ${seed}: ONE_CHILD`,
        );
        const child = new FakeChild(rand() < 0.05 ? undefined : 1000 + children.length);
        children.push(child);
        return child;
      },
      startMs: START_MS,
      jobMs: JOB_MS,
      exitMs: EXIT_MS,
      log: () => undefined,
    });
    let closed = false;
    for (let jobIndex = 0; jobIndex < 4; jobIndex++) {
      const spawnedBefore = children.length;
      let settledCount = 0;
      let result: PromiseSettledResult<unknown> | undefined;
      let childGoneAtSettle = true;
      const job = decoder.run({ op: "size", src: `job ${jobIndex}` });
      const settled = (outcome: PromiseSettledResult<unknown>) => {
        settledCount++;
        result = outcome;
        childGoneAtSettle = children.length === spawnedBefore || children.at(-1)!.exited;
      };
      void job.then(
        (value) => settled({ status: "fulfilled", value }),
        (reason: unknown) => settled({ status: "rejected", reason }),
      );
      await flush();
      if (closed) {
        assert.equal(children.length, spawnedBefore, `seed ${seed}: CLOSED starts no child`);
        assert.deepEqual(outcomeOf(result!), BUSY, `seed ${seed}: CLOSED`);
        continue;
      }
      const child = children.at(-1)!;
      // The model: what the first event to end the job makes of it.
      let expected: Outcome | undefined;
      let ready = false;
      let elapsed = 0;
      let deadline = START_MS;
      if (child.pid === undefined) {
        child.emit("error", new Error("spawn failed"));
        expected = BUSY;
      }
      for (let step = 0; step < 6 && !expected; step++) {
        const event = pick(["ready", "ready", "done", "failed", "exit", "error", "tick", "tick", "close", "twice"] as const);
        if (event === "ready") {
          child.say({ t: "ready", oomScoreRaised: rand() < 0.5, memoryCapped: rand() < 0.5 });
          if (!ready) {
            ready = true;
            deadline = elapsed + JOB_MS;
          }
        } else if (event === "done") {
          child.say({ t: "done", value: `answer ${jobIndex}` });
          expected = ready ? { kind: "value", value: `answer ${jobIndex}` } : { kind: "error" };
        } else if (event === "failed") {
          // A decode out of its memory is refused in the same words as an image over its pixel limit.
          child.say({ t: "failed", failure: rand() < 0.5 ? { kind: "memory" } : { kind: "refusal", status: 422, code: "image_size" } });
          expected = ready ? { kind: "refused", status: 422, code: "image_size" } : { kind: "error" };
        } else if (event === "exit") {
          child.exit(pick([0, 1, null]), pick([null, "SIGKILL"] as const));
          expected = ready ? BAD : BUSY;
        } else if (event === "error") {
          // A failed signal on a live child is logged and changes nothing.
          child.emit("error", new Error("kill failed"));
        } else if (event === "tick") {
          const ms = Math.floor(rand() * 1_500);
          if (elapsed + ms >= deadline) expected = ready ? BAD : BUSY;
          elapsed += ms;
          mock.timers.tick(ms);
        } else if (event === "close") {
          closed = true;
          void decoder.close();
          expected = BUSY;
        } else {
          child.say({ t: "ready", oomScoreRaised: true, memoryCapped: true });
          if (!ready) {
            ready = true;
            deadline = elapsed + JOB_MS;
          }
        }
        await flush();
      }
      // Whatever happened, time runs on: the job ends by its limits, and a child that answered and lingers is ended.
      if (!expected) expected = ready ? BAD : BUSY;
      for (let i = 0; i < 10 && settledCount === 0; i++) {
        mock.timers.tick(Math.max(START_MS, JOB_MS, EXIT_MS));
        await flush();
      }
      // Late events after the job settled change nothing.
      child.say({ t: "done", value: "late" });
      child.exit(0, null);
      await flush();
      assert.equal(settledCount, 1, `seed ${seed} job ${jobIndex}: SETTLES`);
      assert.deepEqual(outcomeOf(result!), expected, `seed ${seed} job ${jobIndex}: OUTCOME`);
      assert.ok(childGoneAtSettle, `seed ${seed} job ${jobIndex}: NO_LIVE_CHILD`);
    }
  }
});
