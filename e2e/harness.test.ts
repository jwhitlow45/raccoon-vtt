import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { createServer, type RequestListener, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { request } from "playwright-core";
import { END_WITH_PARENT, launchOptions, NAME_ITS_RUN, OpSocket, sleep, startServer, untilItAnswers } from "./harness.ts";
import { LOCALHOST_IN_CHROME } from "./helpers/localhost.ts";
import { RUN_ENV, RUN_HEADER } from "./helpers/namesItsRun.ts";

class FakeSocket extends EventEmitter {
  sent: string[] = [];
  send(value: string) { this.sent.push(value); }
  close() { this.emit("close", 1000, Buffer.alloc(0)); }
}

// The private constructor keeps browser callers on open(). No network is needed to exercise its waiter lifecycle.
const construct = OpSocket as unknown as new (socket: FakeSocket, history: null) => OpSocket;

for (const end of ["close", "resync"] as const) test(`op socket history waiter rejects promptly on ${end}, including later steps`, async (t) => {
  const wire = new FakeSocket();
  const socket = new construct(wire, null);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = socket.step("undo");
  let rejection: unknown;
  void pending.catch((error: unknown) => { rejection = error; });
  if (end === "close") socket.close();
  else wire.emit("message", Buffer.from(JSON.stringify({ t: "resync", reason: "test" })));
  await Promise.resolve();
  await Promise.resolve();
  // Keep the failing baseline test from leaving its ten-second timeout behind.
  const immediate = rejection;
  t.mock.timers.tick(10_001);
  await pending.catch(() => undefined);
  assert.ok(immediate instanceof Error, "closing must end history waiters without waiting for their timeout");
  assert.match(immediate.message, /closed|resynced/);
  const later = socket.step("redo");
  const checked = assert.rejects(later, /closed|resynced/);
  await Promise.resolve();
  t.mock.timers.tick(10_001);
  await checked;
  assert.deepEqual(wire.sent, []);
});

test("op socket sends every unanswered op again in number order when a later op is answered busy before an earlier one", async (t) => {
  const wire = new FakeSocket();
  const socket = new construct(wire, null);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answered = [1, 2, 3].map((i) => socket.send({ t: "log.chat", text: `Line ${i}` }));
  wire.sent = [];
  const hear = (msg: object) => wire.emit("message", Buffer.from(JSON.stringify(msg)));
  // Op 2's asset lookup answers at once while op 1 still waits behind a commit, so busy(2) comes first.
  hear({ t: "retry", n: 2, code: "busy" });
  hear({ t: "retry", n: 1, code: "busy" });
  hear({ t: "retry", n: 3, code: "gap" });
  t.mock.timers.tick(200);
  assert.deepEqual(wire.sent.map((text) => (JSON.parse(text) as { n: number }).n), [1, 2, 3]);
  hear({ t: "ev", acks: [1, 2, 3] });
  await Promise.all(answered);
});

/** Another lane's server: it answers /healthz as any server does, unless told otherwise. */
async function otherServer(host: string, answer: RequestListener = (_req, res) => res.end("ok")): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer(answer);
  server.listen(0, host);
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

type Child = { process: ChildProcess; output(): string; closed(): boolean };

/** A child that runs one line of code, with what it printed. */
function child(code: string, preload: string[] = [], env: NodeJS.ProcessEnv = {}): Child {
  const process_ = spawn(process.execPath, [...preload, "-e", code], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let closed = false;
  process_.stdout.on("data", (b: Buffer) => (out += b.toString("utf8")));
  process_.stderr.on("data", (b: Buffer) => (out += b.toString("utf8")));
  process_.once("close", () => (closed = true));
  return { process: process_, output: () => out, closed: () => closed };
}

const IDLE = "setInterval(() => {}, 1000);";

/** Waits for words the child prints. A child that ended or stays silent fails the test, where waiting on would keep the test runner alive. */
async function untilItSays(of: Child, words: RegExp, withinMs = 10_000): Promise<RegExpExecArray> {
  const deadline = Date.now() + withinMs;
  for (;;) {
    // Read before the output, which is whole once the child has closed.
    const closed = of.closed();
    const said = words.exec(of.output());
    if (said) return said;
    if (closed) throw new Error(`The child ended and never said ${words}:\n${of.output()}`);
    if (Date.now() > deadline) throw new Error(`The child did not say ${words} within ${withinMs} ms:\n${of.output()}`);
    await sleep(20);
  }
}

test("waiting for a child's words ends when the child has ended", { timeout: 9_000 }, async () => {
  await assert.rejects(untilItSays(child('console.log("no port"); process.exit(1)'), /listening/), /ended and never said \/listening\/:\nno port/);
});

test("waiting for a child's words ends at its deadline", { timeout: 9_000 }, async () => {
  const silent = child(IDLE);
  try {
    await assert.rejects(untilItSays(silent, /listening/, 200), /did not say \/listening\/ within 200 ms/);
  } finally {
    silent.process.kill("SIGKILL");
  }
});

const hasIpv6 = Object.values(networkInterfaces()).some((of) => of?.some((a) => a.address === "::1"));

for (const host of ["127.0.0.1", "::1"]) test(`a test server refuses a port another server holds on ${host}, and names its process`, { skip: host === "::1" && !hasIpv6 ? "no IPv6 here" : false }, async () => {
  const other = await otherServer(host);
  try {
    // The process is left out where lsof is missing.
    await assert.rejects(startServer({ port: other.port, assetDir: "unused", databaseUrl: "postgres://nobody@127.0.0.1:1/none" }), new RegExp(`^Error: Port ${other.port} is taken( by .+, process ${process.pid})?, so`));
  } finally {
    await other.close();
  }
});

for (const [names, header] of [["no run", null], ["another run", "theirs"]] as const) test(`an answer that names ${names} does not count, also once the child has said that it listens`, async () => {
  const other = await otherServer("127.0.0.1", (_req, res) => {
    if (header !== null) res.setHeader(RUN_HEADER, header);
    res.end("ok");
  });
  const own = child('console.log("Server listening at"); setTimeout(() => process.exit(1), 600)');
  try {
    await assert.rejects(untilItAnswers(own.process, other.port, "ours", own.output), /exited during startup/);
  } finally {
    own.process.kill("SIGKILL");
    await other.close();
  }
});

test("a child that ended while the answer was on its way has not started", async () => {
  const own = child(IDLE);
  const other = await otherServer("127.0.0.1", (_req, res) => {
    own.process.once("exit", () => res.setHeader(RUN_HEADER, "ours").end("ok"));
    own.process.kill("SIGKILL");
  });
  try {
    await assert.rejects(untilItAnswers(own.process, other.port, "ours", own.output), /exited during startup/);
  } finally {
    own.process.kill("SIGKILL");
    await other.close();
  }
});

test("an answer that comes after the deadline does not count, and the child is ended", { timeout: 9_000 }, async (t) => {
  const asked = Promise.withResolvers<ServerResponse>();
  const other = await otherServer("127.0.0.1", (_req, res) => asked.resolve(res));
  const own = child(IDLE);
  const ended = once(own.process, "exit");
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const waits = untilItAnswers(own.process, other.port, "ours", own.output);
    const refused = assert.rejects(waits, /within 20 s/);
    const answer = await asked.promise;
    t.mock.timers.tick(25_000);
    answer.setHeader(RUN_HEADER, "ours").end("ok");
    await refused;
    assert.deepEqual(await ended, [null, "SIGKILL"]);
  } finally {
    own.process.kill("SIGKILL");
    await other.close();
  }
});

test("the child's own answer names its run, and counts", async () => {
  const own = child('const s = require("node:http").createServer((q, r) => r.end("ok")); s.listen(0, "127.0.0.1", () => console.log(`port ${s.address().port}`));', NAME_ITS_RUN, { [RUN_ENV]: "ours" });
  try {
    const [, port] = await untilItSays(own, /port (\d+)/);
    await untilItAnswers(own.process, Number(port), "ours", own.output);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).headers.get(RUN_HEADER), null, "no other answer names it");
  } finally {
    own.process.kill("SIGKILL");
  }
});

test("localhost is 127.0.0.1 alone for this process and for Playwright's requests", { skip: hasIpv6 ? false : "no IPv6 here" }, async () => {
  const other = await otherServer("::1");
  try {
    assert.equal(await (await fetch(`http://[::1]:${other.port}/`)).text(), "ok");
    await assert.rejects(fetch(`http://localhost:${other.port}/`), "a program on ::1 answers for no test server");
    const playwright = await request.newContext();
    await assert.rejects(playwright.get(`http://localhost:${other.port}/`), /ECONNREFUSED 127\.0\.0\.1/);
    await playwright.dispose();
  } finally {
    await other.close();
  }
});

test("Chrome starts with localhost as one address, beside what a file asks for", () => {
  assert.deepEqual(launchOptions({ channel: "chrome", args: ["--mute-audio"] }).args, ["--mute-audio", LOCALHOST_IN_CHROME]);
  assert.deepEqual(launchOptions(undefined).args, [LOCALHOST_IN_CHROME]);
});

test("a server that a file starts on localhost listens on 127.0.0.1", async () => {
  const vite = child('const s = require("node:net").createServer(); s.listen(0, "localhost", () => { console.log(`on ${s.address().address}.`); s.close(); });');
  assert.equal((await untilItSays(vite, /on (.+)\./))[1], "127.0.0.1");
});

test("a test server ends when the process that started it is killed", async () => {
  const server = JSON.stringify([...END_WITH_PARENT, "-e", 'console.log("up"); setInterval(() => {}, 1000)']);
  const parent = child(`const c = require("node:child_process").spawn(process.execPath, ${server}, { stdio: ["pipe", "pipe", "inherit"] }); c.stdout.once("data", () => console.log("pid " + c.pid));`);
  let pid = 0;
  const alive = (): boolean => {
    try {
      return pid !== 0 && process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  try {
    pid = Number((await untilItSays(parent, /pid (\d+)/))[1]);
    assert.ok(alive(), "it runs while its parent does");
    parent.process.kill("SIGKILL");
    for (let i = 0; i < 250 && alive(); i++) await sleep(20);
    assert.equal(alive(), false, "nothing is left of it 5 s after its parent");
  } finally {
    parent.process.kill("SIGKILL");
    if (alive()) process.kill(pid, "SIGKILL");
  }
});
