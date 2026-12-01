import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import pg from "pg";
import { loggerOptions } from "./app.ts";
import { CommitOutcomeUnknown } from "./auth/tx.ts";
import { testConfig } from "./auth/testing.ts";

/**
 * The server's own logger (server/app.ts loggerOptions) over a capture
 * stream: no line it writes holds what Postgres quoted of a refused row,
 * wherever the database error sits in what is logged (docs/design/design.md
 * 7.2).
 */

const MARKER = "rcd-secret-words";

/** A DatabaseError as Postgres's 22P02 for a jsonb value reads, quoting the marker everywhere it can, a line like a stack frame included. */
function quoting(): pg.DatabaseError {
  const err = new pg.DatabaseError(`invalid input syntax for type json: "${MARKER}"\n    at ${MARKER}`, 64, "error");
  Object.assign(err, { code: "22P02", where: `JSON data, line 1: {"t":"log.chat","text":"${MARKER}`, detail: `Failing row contains (${MARKER}).`, hint: MARKER, internalQuery: MARKER, routine: "json_errsave_error" });
  return err;
}

function capture(): { app: ReturnType<typeof Fastify>; lines: string[] } {
  const lines: string[] = [];
  const app = Fastify({ logger: loggerOptions(testConfig(), { write: (line) => void lines.push(line) }) });
  return { app, lines };
}

function wrapped(err: unknown, times: number): Error {
  let out: unknown = err;
  for (let i = 0; i < times; i++) out = new Error(`wrapper ${i}`, { cause: out });
  return out as Error;
}

test("no line holds a database error's text, wherever it sits", () => {
  const { app, lines } = capture();
  const cases: Array<[string, unknown]> = [
    ["alone", quoting()],
    ["inside CommitOutcomeUnknown", new CommitOutcomeUnknown(quoting())],
    ["in an AggregateError", new AggregateError([new Error("fine"), quoting()], "several")],
    ["below ten wrappers, past the walk's depth", wrapped(quoting(), 10)],
    ["at index 70 of an AggregateError, past the walk's width", new AggregateError([...Array.from({ length: 70 }, (_, i) => new Error(`fine ${i}`)), quoting()], "many")],
    ["in a field of a plain error", Object.assign(new Error("holder"), { original: quoting() })],
  ];
  for (const [what, err] of cases) {
    const before = lines.length;
    app.log.error({ err }, `case ${what}`);
    assert.equal(lines.length, before + 1, `${what}: one line`);
    const line = lines.at(-1)!;
    assert.ok(!line.includes(MARKER), `${what}: the line holds no quoted text: ${line}`);
    assert.ok(line.includes("22P02") || line.includes("unwalked"), `${what}: the line still says what failed: ${line}`);
  }
});

test("an error read whole with no database error in it is logged as before, causes and stacks", () => {
  const { app, lines } = capture();
  app.log.error({ err: new Error("outer", { cause: Object.assign(new Error("inner"), { code: "ECONNRESET" }) }) }, "clean");
  const logged = JSON.parse(lines.at(-1)!) as { err: { type: string; message: string; stack: string } };
  assert.equal(logged.err.message, "outer: inner");
  assert.match(logged.err.stack, /caused by: Error: inner/);
});

test("the logger is off under test without a stream, and writes through the stream with one", () => {
  assert.equal(loggerOptions(testConfig()), false);
  const options = loggerOptions(testConfig(), { write: () => undefined });
  assert.ok(options !== false && typeof options.serializers.err === "function");
});
