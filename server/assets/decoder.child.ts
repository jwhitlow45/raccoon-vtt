import { writeFileSync } from "node:fs";
import { failureOf, type DecodeJob, type DecoderMessage, type DecoderRequest } from "./decoder.ts";
import { configureSharp, processImage, uprightSize } from "./process.ts";

/**
 * The image decoder's process (decoder.ts): one job, then it exits. Every
 * libvips decode and encode the server makes runs in one of these, so a
 * decode that needs more memory than the machine has ends this process
 * rather than the server and its rooms.
 *
 * On Linux it first raises its own OOM score to the most, which any process
 * may do to itself without privileges. When the container or the machine
 * runs out of memory, the kernel then ends this process before the server.
 * Where /proc is missing or read-only it carries on, and says so in its
 * ready message for the server to log.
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

function run(job: DecodeJob): Promise<unknown> {
  return job.op === "process" ? processImage(job.src, job.kind, job.tmpDir, job.token) : uprightSize(job.src);
}

// The server's end of the channel closed: it stopped or was killed, and nothing waits for an answer.
process.on("disconnect", () => process.exit(0));

process.once("message", (request: DecoderRequest) => {
  const answer = (message: DecoderMessage) => send(message, () => process.exit(0));
  void run(request.job).then(
    (value) => answer({ t: "done", value }),
    (err: unknown) => answer({ t: "failed", failure: failureOf(err) }),
  );
});

send({ t: "ready", oomScoreRaised } satisfies DecoderMessage);
