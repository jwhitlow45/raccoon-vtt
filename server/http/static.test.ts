import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { builtPage, IMMUTABLE, registerStatic } from "./static.ts";

describe("the built SPA", () => {
  let dist: string;
  let app: FastifyInstance;

  before(async () => {
    dist = await mkdtemp(join(tmpdir(), "rvtt-static-"));
    await mkdir(join(dist, "game-icons", "82d94881", "lorc"), { recursive: true });
    await writeFile(join(dist, "index.html"), "<!doctype html><title>RaccoonVTT</title>");
    await writeFile(join(dist, "app.js"), "export {};");
    await writeFile(join(dist, "sw.js"), "self.addEventListener('install', () => self.skipWaiting());");
    await writeFile(join(dist, "game-icons", "82d94881", "lorc", "wolf-head.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await writeFile(join(dist, "game-icons", "82d94881", "index.json"), "{}");
    await mkdir(join(dist, "fonts"));
    await writeFile(join(dist, "fonts", "InterVariable-8a540aa8.woff2"), "wOF2");
    await writeFile(join(dist, "fonts", "Inter-LICENSE.txt"), "SIL Open Font License");
    await mkdir(join(dist, "assets"));
    await writeFile(join(dist, "assets", "room-Bt3UaMHt.js"), "export {};");
    await writeFile(join(dist, "assets", "index-B_x-9Zq1.css"), "body{}");
    await writeFile(join(dist, "assets", "readme.txt"), "no hash");
    await mkdir(join(dist, "starter", "test-pack", "thumbs"), { recursive: true });
    await writeFile(join(dist, "starter", "test-pack", "knight.webp"), "RIFF knight");
    await writeFile(join(dist, "starter", "test-pack", "thumbs", "knight.webp"), "RIFF thumb");
    app = Fastify();
    await registerStatic(app, dist);
  });

  after(async () => {
    await app.close();
    await rm(dist, { recursive: true, force: true });
  });

  test("a token icon and the icon index are cached for good, since a new pin is a new folder", async () => {
    for (const url of ["/game-icons/82d94881/lorc/wolf-head.svg", "/game-icons/82d94881/index.json"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 200, url);
      assert.equal(res.headers["cache-control"], IMMUTABLE, url);
    }
  });

  test("the interface font, named for its hash, is cached for good, so a reload's preload of it is used", async () => {
    const res = await app.inject({ method: "GET", url: "/fonts/InterVariable-8a540aa8.woff2" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], IMMUTABLE);
  });

  test("the build's hashed files under /assets/ are cached for good, ASSET-CACHE", async () => {
    for (const url of ["/assets/room-Bt3UaMHt.js", "/assets/index-B_x-9Zq1.css"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 200, url);
      assert.equal(res.headers["cache-control"], IMMUTABLE, url);
    }
  });

  test("a hashed file the build does not have gets the page, revalidated, never cached for good", async () => {
    const res = await app.inject({ method: "GET", url: "/assets/missing-Bt3UaMHt.js" });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /RaccoonVTT/);
    assert.notEqual(res.headers["cache-control"], IMMUTABLE);
  });

  test("the service worker is asked for each time, so a changed one installs at the next room open (docs/design/design-v1-turn-alerts.md 4.8)", async () => {
    const res = await app.inject({ method: "GET", url: "/sw.js" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-cache");
    assert.match(String(res.headers["content-type"]), /javascript/);
    const page = await app.inject({ method: "GET", url: "/app.js" });
    assert.notEqual(page.headers["cache-control"], "no-cache", "only the worker");
  });

  test("other files keep the default revalidation", async () => {
    for (const url of ["/app.js", "/index.html", "/assets/readme.txt", "/fonts/Inter-LICENSE.txt"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 200, url);
      assert.notEqual(res.headers["cache-control"], IMMUTABLE, url);
    }
  });

  test("an icon the build does not have is a 404, never the page", async () => {
    const res = await app.inject({ method: "GET", url: "/game-icons/82d94881/lorc/no-such-icon.svg" });
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "not_found" });
  });

  /**
   * A dot segment spelled with escapes is resolved before routing (WHATWG
   * URL parsing), so "/game-icons/%2e%2e/app.js" is the build's own app.js,
   * served as any request for it is. What matters is that the icons' route,
   * whose answers are cached for good, never serves a file outside its
   * folder, and lists none.
   */
  test("the icons' route serves nothing outside their folder, and lists none of it", async () => {
    for (const url of ["/game-icons/82d94881/", "/game-icons/%2e%2e/index.html", "/game-icons/%2e%2e/app.js", "/game-icons/..%2fapp.js", "/game-icons/82d94881/lorc/..%2f..%2f..%2fapp.js"]) {
      const res = await app.inject({ method: "GET", url });
      assert.notEqual(res.headers["cache-control"], IMMUTABLE, url);
    }
    const listing = await app.inject({ method: "GET", url: "/game-icons/82d94881/" });
    assert.equal(listing.statusCode, 404);
    assert.doesNotMatch(listing.body, /wolf-head/);
  });

  test("a starter work and its thumbnail are served from one route, revalidated, since a rebuilt file keeps its name", async () => {
    for (const [url, body] of [["/starter/test-pack/knight.webp", "RIFF knight"], ["/starter/test-pack/thumbs/knight.webp", "RIFF thumb"]] as const) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 200, url);
      assert.equal(res.body, body, url);
      assert.notEqual(res.headers["cache-control"], IMMUTABLE, url);
    }
  });

  test("a starter file the build does not have is a 404, never the page, and the route lists nothing", async () => {
    for (const url of ["/starter/test-pack/owlbear.webp", "/starter/test-pack/", "/starter/"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 404, url);
      assert.doesNotMatch(res.body, /RaccoonVTT|knight/, url);
    }
  });

  test("client routes still load the page", async () => {
    const res = await app.inject({ method: "GET", url: "/r/K7QH-2MXA" });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /RaccoonVTT/);
  });
});

describe("the build of the client a server says it serves", () => {
  test("is its page's entry script, past what else the page loads, and none without a build or an entry script of one", async () => {
    const dist = await mkdtemp(join(tmpdir(), "rvtt-built-"));
    try {
      assert.equal(builtPage(dist), null, "no index.html");
      const page = (script: string) => writeFile(join(dist, "index.html"), `<!doctype html><link rel="modulepreload" crossorigin href="/assets/react-DlmbjZJV.js">${script}<link rel="stylesheet" href="/assets/index-DSdkOMYz.css">`);
      await page('<script type="module" crossorigin src="/assets/index-C-sP_lAP.js"></script>');
      assert.equal(builtPage(dist), "index-C-sP_lAP.js");
      for (const script of ["", '<script type="module" src="./main.tsx"></script>', '<script type="module" src="https://elsewhere.example/assets/index-CsPplAPf.js"></script>']) {
        await page(script);
        assert.equal(builtPage(dist), null, script);
      }
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });
});
