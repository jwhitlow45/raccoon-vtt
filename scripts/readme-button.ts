import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { writePngText } from "./pngText.ts";

/**
 * Renders the README's buttons, Docker Hub (docs/images/docker-hub-button.html)
 * and the desktop app (docs/images/desktop-button.html), each to the PNG of the
 * same name beside it, at 3x for high-density screens, with package.json's
 * version in its chip and in the PNG's "Version" text, which
 * scripts/readme-button.test.ts checks. Run it with `pnpm readme-button` when
 * a release bumps the version (docs/releasing.md). It needs Chrome.
 */

const root = new URL("../", import.meta.url);
const version = (JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as { version: string }).version;
const buttons = ["docker-hub-button", "desktop-button"];

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 3 });
  for (const name of buttons) {
    await page.goto(`file://${fileURLToPath(new URL(`docs/images/${name}.html`, root))}`);
    await page.locator("#version").evaluate((el, v) => (el.textContent = `v${v}`), version);
    // The server project types scripts without the DOM library, so the page's document is reached through globalThis.
    await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);
    const shot = await page.locator("#button").screenshot({ omitBackground: true });
    writeFileSync(new URL(`docs/images/${name}.png`, root), writePngText(shot, "Version", version));
    console.log(`docs/images/${name}.png: v${version}`);
  }
} finally {
  await browser.close();
}
