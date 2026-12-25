import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { END_WITH_PARENT, OpSocket, sleep, startServer, untilItAnswers } from "./harness.ts";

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

/** Another lane's server: it answers /healthz as any test server does. */
async function otherServer(host: string): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer((_req, res) => res.end("ok"));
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

/** A child that runs one line of code, with what it printed. */
function child(code: string): { process: ChildProcess; output(): string } {
  const process_ = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  process_.stdout.on("data", (b: Buffer) => (out += b.toString("utf8")));
  return { process: process_, output: () => out };
}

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

test("an answer from another server does not count while the child has not said that it listens", async () => {
  const other = await otherServer("127.0.0.1");
  const boots = child("setTimeout(() => process.exit(1), 600)");
  try {
    await assert.rejects(untilItAnswers(boots.process, other.port, boots.output), /exited during startup/);
  } finally {
    boots.process.kill("SIGKILL");
    await other.close();
  }
});

test("the child's own answer counts once it has said that it listens", async () => {
  const own = child('const s = require("node:http").createServer((q, r) => r.end("ok")); s.listen(0, "127.0.0.1", () => console.log(`Server listening at ${s.address().port}`));');
  try {
    while (!own.output().includes("listening")) await sleep(20);
    await untilItAnswers(own.process, Number(/at (\d+)/.exec(own.output())?.[1]), own.output);
  } finally {
    own.process.kill("SIGKILL");
  }
});

test("a test server ends when the process that started it is killed", async () => {
  const server = JSON.stringify([...END_WITH_PARENT, "-e", 'console.log("up"); setInterval(() => {}, 1000)']);
  const parent = child(`const c = require("node:child_process").spawn(process.execPath, ${server}, { stdio: ["pipe", "pipe", "inherit"] }); c.stdout.once("data", () => console.log("pid " + c.pid));`);
  while (!/pid \d+/.test(parent.output())) await sleep(20);
  const pid = Number(/pid (\d+)/.exec(parent.output())?.[1]);
  const alive = (): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  try {
    assert.ok(alive(), "it runs while its parent does");
    parent.process.kill("SIGKILL");
    for (let i = 0; i < 250 && alive(); i++) await sleep(20);
    assert.equal(alive(), false, "nothing is left of it 5 s after its parent");
  } finally {
    if (alive()) process.kill(pid, "SIGKILL");
  }
});
