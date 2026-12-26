import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import type { ApiErrorCode } from "#shared/apiErrors.ts";
import { pageScript } from "#shared/pageScript.ts";

/**
 * The token icons' folder (docs/design/design-v1-dm-tools.md 3.12). Its name holds
 * the first 8 characters of the pinned commit, so a new pin is a new URL
 * and a file under one name never changes: browsers may keep each icon for
 * good and never ask again, which is what lets a device that fetched an
 * icon once draw it offline.
 */
export const IMMUTABLE = "public, max-age=31536000, immutable";

/** A font file named for its hash, such as fonts/InterVariable-8a540aa8.woff2, by its path on disk. */
const FONT_FILE = /[/\\]fonts[/\\][^/\\]+-[0-9a-f]{8}\.woff2$/;

/**
 * A build file Vite names for its hash, such as assets/room-Bt3UaMHt.js: 8
 * characters of base64url before the extension, in the build's assets folder
 * alone. A new build is a new name, so the file under one name never changes.
 */
const BUILD_FILE = /[/\\]assets[/\\][^/\\]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9.]+$/;

/**
 * The built SPA from `dist`. Client-side routes such as /r/K7QH-2MXA all
 * load the same page, except under /api/, /ws, /game-icons/ and /starter/:
 * an icon key the build does not know answers 404, so the client draws
 * initials instead of trying to read the page as an icon, and a starter
 * thumbnail that is gone shows as missing rather than as a page.
 *
 * The rest of the build is served one route per file, found at boot. The
 * 4,180 icons get one wildcard route of their own instead: a route each
 * made boot about 0.4 s slower and held about 50 MB more heap for routes
 * nothing else needs. The starter packs' files and thumbnails, about a
 * thousand (docs/design/design-v1-starter-art.md 8), get one too. They keep the
 * default revalidation: a rebuilt work keeps its name, so a browser must
 * ask again.
 *
 * The interface font's files are cached for good too: each name holds its
 * content's hash (client/lib/interFont.ts). Revalidated, a reload's preload
 * of the font asked the server again while the page drew from the copy the
 * browser held, and Chrome warned that the preload went unused. The build's
 * hashed files under /assets/ are cached the same way, so a load no longer
 * asks again for every script and style. index.html and any file without a
 * hash keep revalidating, since they name the hashed files.
 */
export async function registerStatic(app: FastifyInstance, dist: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: dist,
    wildcard: false,
    globIgnore: ["game-icons/**", "starter/**"],
    setHeaders(reply, path) {
      if (FONT_FILE.test(path) || BUILD_FILE.test(path)) reply.header("cache-control", IMMUTABLE);
      // The service worker keeps no name of its own build, so Cloudflare and the browser ask for it each time
      // (docs/design/design-v1-turn-alerts.md 4.8).
      if (path === join(dist, "sw.js")) reply.header("cache-control", "no-cache");
    },
  });
  await app.register(fastifyStatic, {
    root: join(dist, "game-icons"),
    prefix: "/game-icons/",
    wildcard: true,
    // The first registration already gave replies sendFile.
    decorateReply: false,
    setHeaders(reply) {
      reply.header("cache-control", IMMUTABLE);
    },
  });
  // A build from before the starter packs has no folder, and the plugin warns at boot about a root that does not exist.
  if (existsSync(join(dist, "starter"))) {
    await app.register(fastifyStatic, {
      root: join(dist, "starter"),
      prefix: "/starter/",
      wildcard: true,
      decorateReply: false,
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/ws") && !req.url.startsWith("/game-icons/") && !req.url.startsWith("/starter/")) {
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ error: "not_found" satisfies ApiErrorCode });
  });
}

/**
 * The build of the client in `dist` (shared/pageScript.ts), which the socket
 * tells each page. Read once at start, as `registerStatic` finds the files it
 * serves: a build put in place under a running server is not served whole
 * before the next start. Null without a build, as in development.
 */
export function builtPage(dist: string): string | null {
  let html: string;
  try {
    html = readFileSync(join(dist, "index.html"), "utf8");
  } catch {
    return null;
  }
  const src = /<script\b[^>]*\ssrc="([^"]+)"/.exec(html)?.[1];
  return src === undefined ? null : pageScript(src);
}
