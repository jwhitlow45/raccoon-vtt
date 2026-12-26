import { OP_VERSION } from "#shared/migrate.ts";
import { pageScript } from "#shared/pageScript.ts";

/** A build of the app: the op version of its code, and its client's entry script (shared/pageScript.ts), or null where nobody can say, as in development or on a server from before it said so. */
export type AppBuild = { op: number; page: string | null };

/** What this tab already reloaded for: the newest server op version, or null for none, and every build of the client. */
export type Tried = { op: number | null; pages: readonly string[] };

/**
 * The server runs a newer op version than this page's own code, or serves
 * another build of the client, so the page reloads to pick that build up. It
 * reloads once per server version and once per build: what it tried is kept
 * for the tab, so a reload that lands on the same old code (a cached page)
 * never starts another. Every build is kept, not only the last: two servers
 * behind one address, each with a build of its own, would else send the tab
 * back and forth for good.
 */
export type BuildReload = {
  /** The build of this page's own code. */
  own: AppBuild;
  /** What this tab already reloaded for, or "unknown" when the tab cannot say, which never reloads. */
  tried(): Tried | "unknown";
  /** Keeps the server's build for the tab. False when it could not be kept, which must stop the reload: nothing would stop the next one. */
  remember(server: AppBuild): boolean;
  reload(): void;
};

const OP_KEY = "raccoon.buildReloadFor";
/** Apart from the op version, whose key a page from before this one still reads as one number. */
const PAGES_KEY = "raccoon.pageReloadsFor";

export function sameBuild(a: AppBuild | null, b: AppBuild | null): boolean {
  return a === b || (a !== null && b !== null && a.op === b.op && a.page === b.page);
}

/**
 * Whether a page of the build `own` reloads for the server's, given what its
 * tab already reloaded for. Only a higher op version counts. Any other build
 * of the client does, since a build has no order and a server set back to an
 * older one serves the page that fits it.
 */
export function shouldReloadForBuild(server: AppBuild, own: AppBuild, tried: Tried | "unknown"): boolean {
  // Without a record that survives a reload there is no way to stop a second one.
  if (tried === "unknown") return false;
  if (server.op > own.op && (tried.op === null || tried.op < server.op)) return true;
  return server.page !== null && own.page !== null && server.page !== own.page && !tried.pages.includes(server.page);
}

/** The build this page was loaded from, read off the page itself. Null in development, where the page loads the sources. */
function loadedPage(): string | null {
  for (const s of document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const page = pageScript(new URL(s.src, location.href).pathname);
    if (page !== null) return page;
  }
  return null;
}

/** A write the storage took and kept: storage that takes one and keeps nothing would loop as well. */
function kept(key: string, value: string): boolean {
  sessionStorage.setItem(key, value);
  return sessionStorage.getItem(key) === value;
}

export function browserBuildReload(): BuildReload {
  const tried = (): Tried | "unknown" => {
    try {
      const op = sessionStorage.getItem(OP_KEY);
      const n = op === null ? null : Number(op);
      if (n !== null && !Number.isSafeInteger(n)) return "unknown";
      return { op: n, pages: sessionStorage.getItem(PAGES_KEY)?.split(" ") ?? [] };
    } catch {
      return "unknown";
    }
  };
  return {
    own: { op: OP_VERSION, page: loadedPage() },
    tried,
    remember(server) {
      const before = tried();
      if (before === "unknown") return false;
      try {
        // Never lowered: a tab moved between two servers would else reload for the newer one's version each time.
        if (!kept(OP_KEY, String(Math.max(before.op ?? 0, server.op)))) return false;
        return server.page === null || kept(PAGES_KEY, [...before.pages, server.page].join(" "));
      } catch {
        return false;
      }
    },
    reload() {
      location.reload();
    },
  };
}
