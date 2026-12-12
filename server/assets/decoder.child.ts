import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { DECODE_MEMORY_ENV, failureAfter, type DecodeJob, type DecoderMessage, type DecoderRequest } from "./decoder.ts";
import { configureSharp, decodesAtAll, processImage, uprightSize } from "./process.ts";

/**
 * The image decoder's process (decoder.ts): one job, then it exits. Every
 * libvips decode and encode the server makes runs in one of these, so a
 * decode that needs more memory than it may have fails here rather than in
 * the server and its rooms.
 *
 * On Linux it first raises its own OOM score to the most, which any process
 * may do to itself without privileges, so the kernel picks it first should
 * the container run out of memory all the same. Then, once libvips is
 * loaded, it holds its own memory to the budget the server gave it, over
 * what it holds at that moment (decoder.ts says why). Where /proc is
 * missing or read-only, or prlimit is not installed, it says so in its
 * ready message, and the server decides: under a cgroup's limit it ends
 * the child, and elsewhere it logs that once and lets the job run.
 */

const send = process.send?.bind(process);
if (!send) throw new Error("the image decoder runs only as a child process with an IPC channel");

let oomScoreRaised = false;
if (process.platform === "linux") {
  try {
    writeFileSync("/proc/self/oom_score_adj", "1000");
    oomScoreRaised = true;
  } catch {
    // Reported in the ready message.
  }
}

await configureSharp();

/**
 * Sets this process's data limit (RLIMIT_DATA, its private writable memory:
 * the heap, every mmap of its own and its threads' stacks) to what it holds
 * now plus `budget`, as both the soft and the hard limit, so it can never
 * be raised again. An allocation past it fails in this process alone:
 * libvips and libwebp return an error, and glib or V8 end the process.
 * What it holds now counts whole, though most of it is address space no
 * image fills (decoder.ts jobMemoryBytes), and it goes to the server in the
 * ready message, which logs it beside the budget when a job runs out.
 * Core dumps are turned off too, since such an end would otherwise write
 * one the size of the process. Node cannot set a limit itself, so
 * util-linux's prlimit sets it from outside, which a process may do to one
 * of its own user without privileges.
 */
function capMemory(budget: string | undefined): { capped: boolean; vmDataBytes?: number } {
  if (process.platform !== "linux" || budget === undefined || !/^\d+$/.test(budget)) return { capped: false };
  try {
    const held = /^VmData:\s+(\d+) kB$/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1];
    if (held === undefined) return { capped: false };
    const vmDataBytes = Number(held) * 1024;
    const limit = vmDataBytes + Number(budget);
    execFileSync("prlimit", [`--pid=${process.pid}`, `--data=${limit}:${limit}`, "--core=0:0"], { stdio: "ignore", timeout: 5_000 });
    return { capped: true, vmDataBytes };
  } catch {
    return { capped: false };
  }
}

const memory = capMemory(process.env[DECODE_MEMORY_ENV]);

function run(job: DecodeJob): Promise<unknown> {
  return job.op === "process" ? processImage(job.src, job.kind, job.tmpDir, job.token) : uprightSize(job.src);
}

// The server's end of the channel closed: it stopped or was killed, and nothing waits for an answer.
process.on("disconnect", () => process.exit(0));

process.once("message", (request: DecoderRequest) => {
  const answer = (message: DecoderMessage) => send(message, () => process.exit(0));
  const { job } = request;
  const readable = () => (job.op === "process" ? decodesAtAll(job.src) : Promise.resolve(false));
  void run(job).then(
    (value) => answer({ t: "done", value }),
    (err: unknown) => failureAfter(err, memory.capped, readable).then((failure) => answer({ t: "failed", failure })),
  );
});

send({ t: "ready", oomScoreRaised, memoryCapped: memory.capped, ...(memory.vmDataBytes === undefined ? {} : { vmDataBytes: memory.vmDataBytes }) } satisfies DecoderMessage);
