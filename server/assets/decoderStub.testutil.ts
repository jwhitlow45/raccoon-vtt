import { openSync } from "node:fs";
import { join } from "node:path";
import type { DecoderMessage, DecoderRequest } from "./decoder.ts";

/**
 * A stand-in for the decoder's child (decoder.test.ts) that does what its
 * job's `src` names: dies at once, exits, loops until it is ended, holds a
 * file open in its temporary directory as libvips does and waits to be
 * ended, answers with its own environment's names or its temporary
 * directory, or answers with the `src` itself.
 *
 * `hold` says on its output that it has the file, and only then, since a
 * test that waits for a real decode's file can miss it when the decode
 * finishes first.
 */
const send = process.send!.bind(process);
process.on("disconnect", () => process.exit(0));
process.once("message", ({ job }: DecoderRequest) => {
  const answer = (message: DecoderMessage) => send(message, () => process.exit(0));
  if (job.src === "crash") process.kill(process.pid, "SIGKILL");
  else if (job.src === "exit") process.exit(3);
  else if (job.src === "hang") {
    for (;;) {
      // Spins on purpose: a decoder stuck in a loop never reads a message or a timer.
    }
  } else if (job.src === "hold") {
    openSync(join(process.env.TMPDIR!, "vips-held.v"), "w");
    process.stdout.write("holding\n");
  } else if (job.src === "env") answer({ t: "done", value: Object.keys(process.env) });
  else if (job.src === "tmp") answer({ t: "done", value: { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP } });
  else if (job.src === "refuse") answer({ t: "failed", failure: { kind: "refusal", status: 422, code: "image_size", extra: { format: "gif", maxPixels: 7 } } });
  else answer({ t: "done", value: job.src });
});
// Reports what a real child reports on this platform, so the decoder logs no OOM or memory warning for a stand-in.
send({ t: "ready", oomScoreRaised: process.platform === "linux", memoryCapped: process.platform === "linux" } satisfies DecoderMessage);
