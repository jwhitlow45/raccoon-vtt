import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { CommitOutcomeUnknown } from "./auth/tx.ts";
import { errorCode, narrowErr, refusesContent } from "./dbErrors.ts";

/**
 * Which errors read as a refusal of what a batch holds (docs/design/design.md
 * 7.2): only a pg.DatabaseError in class 22, class 54 or 23514. Each row is
 * built the way pg builds them.
 */

function dbError(code: string): pg.DatabaseError {
  const err = new pg.DatabaseError(`refused ${code}`, 64, "error");
  err.code = code;
  return err;
}

function nodeError(message: string, code?: string): Error {
  return code === undefined ? new Error(message) : Object.assign(new Error(message), { code });
}

const CONTENT: Array<[string, string]> = [
  ["22P02", "json or integer syntax"],
  ["22P05", "\\u0000 in jsonb"],
  ["22021", "NUL in text"],
  ["22001", "too long"],
  ["22003", "out of range"],
  ["54000", "index row too large"],
  ["54001", "statement too complex"],
  ["23514", "a check"],
];

const OTHER_CODES: Array<[string, string]> = [
  ["23502", "not null: only a server-filled column raises it today"],
  ["23505", "unique: only room_ops_pkey, storage ahead of memory"],
  ["23503", "foreign key: the room row is gone"],
  ["08006", "connection failure"],
  ["08003", "connection does not exist"],
  ["57P01", "admin shutdown"],
  ["57P02", "crash shutdown"],
  ["57P03", "cannot connect now"],
  ["53100", "disk full"],
  ["53300", "too many connections"],
  ["40001", "serialization failure"],
  ["40P01", "deadlock"],
  ["55P03", "lock not available"],
  ["57014", "statement timeout"],
  ["58030", "io error"],
  ["XX000", "internal error"],
  ["42703", "undefined column: a build's statement bug"],
  ["42P01", "undefined table"],
  ["0A000", "feature not supported"],
  ["25P02", "in failed transaction"],
];

test("a DatabaseError in class 22, class 54 or 23514 reads as content", () => {
  for (const [code, what] of CONTENT) assert.equal(refusesContent(dbError(code)), true, `${code} ${what}`);
});

test("every other SQLSTATE reads as other", () => {
  for (const [code, what] of OTHER_CODES) assert.equal(refusesContent(dbError(code)), false, `${code} ${what}`);
  assert.equal(refusesContent(new pg.DatabaseError("no code", 10, "error")), false, "a DatabaseError with no code");
});

test("a lost connection, a Node error code and a wrapper read as other, whatever they look like", () => {
  const rows: Array<[string, unknown]> = [
    ["Connection terminated unexpectedly", nodeError("Connection terminated unexpectedly")],
    ["Connection terminated due to connection timeout", nodeError("Connection terminated due to connection timeout")],
    ["timeout exceeded when trying to connect", nodeError("timeout exceeded when trying to connect")],
    ["Client has encountered a connection error and is not queryable", nodeError("Client has encountered a connection error and is not queryable")],
    ["ECONNRESET", nodeError("read ECONNRESET", "ECONNRESET")],
    ["ECONNREFUSED", nodeError("connect ECONNREFUSED", "ECONNREFUSED")],
    // Five characters, as a SQLSTATE is: only the class of a real DatabaseError counts.
    ["EPIPE", nodeError("write EPIPE", "EPIPE")],
    ["ETIMEDOUT", nodeError("ETIMEDOUT", "ETIMEDOUT")],
    ["ENOTFOUND", nodeError("getaddrinfo ENOTFOUND", "ENOTFOUND")],
    ["EAI_AGAIN", nodeError("getaddrinfo EAI_AGAIN", "EAI_AGAIN")],
    ["a plain Error coded like a data exception", nodeError("not from Postgres", "22P02")],
    ["CommitOutcomeUnknown around a content refusal", new CommitOutcomeUnknown(dbError("22P02"))],
    ["a string", "22P02"],
    ["null", null],
  ];
  for (const [what, err] of rows) assert.equal(refusesContent(err), false, what);
});

test("errorCode reads a code through a wrapper and nothing longer than a code", () => {
  assert.equal(errorCode(dbError("22P02")), "22P02");
  assert.equal(errorCode(new CommitOutcomeUnknown(nodeError("lost", "ECONNRESET"))), "ECONNRESET");
  assert.equal(errorCode(nodeError("plain")), null);
  assert.equal(errorCode(Object.assign(new Error("long"), { code: "x".repeat(200) })), null);
});

test("narrowErr keeps a database error's place and drops what it quoted", () => {
  const err = dbError("22P02");
  Object.assign(err, { where: "JSON data, line 1: MARKER", detail: "MARKER", hint: "MARKER", routine: "json_errsave_error", table: "room_ops", column: "op" });
  const out = narrowErr(new CommitOutcomeUnknown(err));
  assert.deepEqual(out, { type: "CommitOutcomeUnknown", message: "commit outcome unknown", cause: { type: "DatabaseError", code: "22P02", routine: "json_errsave_error", table: "room_ops", column: "op" } });
});

test("narrowErr logs an error with no database error in it as pino does", () => {
  const inner = Object.assign(new Error("inner words"), { code: "ECONNRESET" });
  const out = narrowErr(new Error("outer words", { cause: inner })) as { type: string; message: string; stack: string };
  assert.equal(out.type, "Error");
  assert.equal(out.message, "outer words: inner words");
  assert.match(out.stack, /outer words[\s\S]*caused by: Error: inner words/);
  assert.equal(narrowErr("not an error"), "not an error");
});
