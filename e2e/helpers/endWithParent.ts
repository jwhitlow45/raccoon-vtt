import { isMainThread } from "node:worker_threads";

/**
 * Loaded into a test server before its own code (harness.ts startServer).
 * The parent holds the other end of stdin and writes nothing to it, so it
 * ends when the parent does, killed outright included. A server left over
 * would hold its port, and answer the tests of the next file there.
 */
if (isMainThread) {
  process.stdin.on("end", () => process.exit(1));
  process.stdin.resume();
  process.stdin.unref();
}
