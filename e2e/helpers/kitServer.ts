import { spawn } from "node:child_process";
import path from "node:path";
import { ROOT, sleep } from "../harness.ts";

export type Kit = { origin: string; output(): string; stop(): Promise<void> };

/**
 * Serves the kit page (client/dev/Kit.tsx) with Vite's dev server, since the
 * page exists only in development builds. It needs no server and no
 * database.
 */
export async function startKit(port: number): Promise<Kit> {
  const origin = `http://localhost:${port}`;
  let output = "";
  const vite = spawn(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort"], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  vite.stdout.on("data", (b: Buffer) => (output += b.toString("utf8")));
  vite.stderr.on("data", (b: Buffer) => (output += b.toString("utf8")));
  const stop = async () => {
    if (vite.exitCode !== null) return;
    const exited = new Promise((resolve) => vite.once("exit", resolve));
    vite.kill("SIGTERM");
    await exited;
  };
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (vite.exitCode !== null) throw new Error(`Vite exited during startup:\n${output}`);
    try {
      const res = await fetch(`${origin}/dev/kit`);
      if (res.ok) return { origin, output: () => output, stop };
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`Vite did not answer within 30 s:\n${output}`);
    }
    await sleep(100);
  }
}
