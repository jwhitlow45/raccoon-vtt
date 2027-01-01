/**
 * The DM guide's pictures of the desktop app (docs/dm-guide.md, "Hosting from
 * your computer"), all in the light theme:
 *
 * - desktop-window.webp: the app's window at its own size, taken from its
 *   page with the fake bridge. Its address is an example from the 10.0.0.x
 *   range.
 * - local-join-only.webp and local-host-page.webp: Home on a phone, as
 *   another device on the network and as the host computer's own network
 *   address show it, from the real server in local mode.
 *
 * It needs `pnpm build` first and a Postgres in DATABASE_URL, and serves the
 * window's page on GUIDE_PORT + 1. scripts/guideRoom.ts has the rest.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { ROOT } from "../e2e/harness.ts";
import { guideStage, PHONE, picture, PORT } from "./guideRoom.ts";

const WINDOW = { width: 440, height: 720 };
const WINDOW_OUT = path.join(ROOT, "desktop", "out", "window");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const SHARE = "http://10.0.0.20:3170";

const files = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const file = path.join(WINDOW_OUT, url.pathname === "/" ? "index.html" : url.pathname);
  if (!file.startsWith(WINDOW_OUT) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});

execFileSync("pnpm", ["exec", "vite", "build", "--config", "desktop/window/vite.config.ts"], { cwd: ROOT, stdio: "pipe" });
await new Promise<void>((resolve) => files.listen(PORT + 1, "127.0.0.1", resolve));
try {
  await guideStage("local", { local: { host: "127.0.0.1" } }, async ({ server: { origin }, context }) => {
    const window = await (await context(WINDOW, { colorScheme: "light", reducedMotion: "reduce" })).newPage();
    await window.goto(`http://127.0.0.1:${PORT + 1}/?scenario=running`);
    await window.locator("main").waitFor();
    await picture(window, "desktop-window");

    const phone = await context(PHONE, { colorScheme: "light" });
    for (const [name, local] of [
      ["local-join-only", { shareOrigin: SHARE, createHere: false, hostPage: null }],
      ["local-host-page", { shareOrigin: SHARE, createHere: false, hostPage: `${origin}/` }],
    ] as const) {
      const page = await phone.newPage();
      // The server runs here on loopback, so the answer a device on the network would get is put in by hand.
      await page.route("**/api/config", async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        await route.fulfill({ response: res, json: { ...body, local } });
      });
      await page.goto(`${origin}/`);
      await page.getByRole("heading", { name: "New rooms" }).waitFor();
      await picture(page, name);
      await page.close();
    }
  });
} finally {
  await new Promise<void>((resolve) => files.close(() => resolve()));
}
