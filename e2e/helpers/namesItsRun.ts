import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isMainThread } from "node:worker_threads";

/** The variable that hands a test server the value made for its start. */
export const RUN_ENV = "E2E_SERVER_RUN";
/** The header its /healthz answers bring that value back in. */
export const RUN_HEADER = "x-e2e-server-run";

/**
 * Loaded into a test server before its own code (harness.ts startServer),
 * so that an answer proves which process holds the port. The server itself
 * returns nothing that differs from one start to the next, and needs no
 * such thing outside the tests.
 */
const run = process.env[RUN_ENV];
if (isMainThread && run) {
  subscribe("http.server.request.start", (message) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    if (request.url === "/healthz") response.setHeader(RUN_HEADER, run);
  });
}
