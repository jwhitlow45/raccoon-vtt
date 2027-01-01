import type pg from "pg";
import { request, type Dispatcher } from "undici";
import type { SearchResult } from "#shared/protocol.ts";
import { readJson, untilAborted } from "./egress.ts";
import { AssetError } from "./errors.ts";
import { CACHE_DAYS, MAX_SEARCH_ANSWER, SearchCache, type UsageCheck } from "./searchCache.ts";
import { isThumbnailUrl } from "#shared/searchThumbnails.ts";
import { cutText, wellFormed } from "#shared/storable.ts";

/**
 * Image search through SerpApi's Google Images engine (design section 11.3).
 *
 * The free plan allows 250 searches a month and 50 an hour, and nothing
 * stops a public site from spending them all, so every search that reaches
 * SerpApi is reserved against three budgets first: SerpApi's own count of
 * what is left (global), the room's month, and the client IP's day. Results
 * are cached by normalized query for 7 days, so a repeated search is free.
 *
 * The API key travels only in the request to serpapi.com, through the strict
 * egress port. It is never logged, never cached, and never in a response.
 * The Account API answer even echoes the key back, which is why only two
 * numbers are ever read from it.
 */

export type HttpJson = (url: string) => Promise<{ status: number; body: unknown }>;

export const MAX_RESULTS = 40;
export const MAX_QUERY_LENGTH = 100;
const ACCOUNT_TTL_MS = 60_000;
const MIN_SEARCHES_LEFT = 10;
const MAX_THIS_HOUR = 45;
const ROOM_PER_MONTH = 60;
const YOUNG_ROOM_PER_MONTH = 5;
const IP_PER_DAY = 15;

/** The cache key, and also what is sent, so the cache always matches what was asked. */
export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase();
}

/**
 * Keeps up to 40 results with the six fields the picker uses. A thumbnail
 * must be on a thumbnail host (shared/searchThumbnails.ts), because those are
 * the only third-party image hosts the SPA's CSP allows and the only ones the
 * import's thumbnail fallback accepts.
 */
export function sanitizeResults(body: unknown): SearchResult[] {
  const list = (body as { images_results?: unknown } | null)?.images_results;
  if (!Array.isArray(list)) return [];
  const out: SearchResult[] = [];
  for (const item of list) {
    if (out.length >= MAX_RESULTS) break;
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const thumbnail = httpsUrl(r.thumbnail);
    const original = httpsUrl(r.original) ?? httpUrl(r.original);
    if (!thumbnail || !isThumbnailUrl(thumbnail) || !original) continue;
    const result: SearchResult = {
      thumbnail,
      original,
      title: text(r.title, 200),
      source: text(r.source, 100),
    };
    const w = dimension(r.original_width);
    const h = dimension(r.original_height);
    if (w !== undefined) result.original_width = w;
    if (h !== undefined) result.original_height = h;
    out.push(result);
  }
  return out;
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Originals on plain http are kept: the import refuses them and falls back to the thumbnail. */
function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One line the cache can store as jsonb: control and line separator
 * characters become spaces, half a character becomes U+FFFD, and the cut
 * falls between whole characters.
 */
function text(value: unknown, max: number): string {
  return typeof value === "string" ? cutText(wellFormed(value).replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim(), max) : "";
}

function dimension(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value < 1_000_000 ? value : undefined;
}

/**
 * SerpApi's own count of searches left, read from the Account API (which
 * costs no search), cached for a minute and decremented locally for each
 * search in between. SerpApi counts on its own cycle, so its numbers are the
 * only reliable global budget. When the account cannot be read, search is
 * refused: an unknown budget is treated as spent.
 */
export class SerpApiAccount {
  #http: HttpJson;
  #apiKey: string;
  #now: () => number;
  #state: { left: number; thisHour: number; at: number } | undefined;
  #loading: Promise<{ left: number; thisHour: number; at: number }> | undefined;

  constructor(apiKey: string, http: HttpJson, now: () => number = Date.now) {
    this.#apiKey = apiKey;
    this.#http = http;
    this.#now = now;
  }

  /** Spends one search from the global budget, or returns false when it is too low. */
  async reserve(): Promise<boolean> {
    const state = await this.#current();
    if (state.left < MIN_SEARCHES_LEFT || state.thisHour >= MAX_THIS_HOUR) return false;
    state.left--;
    state.thisHour++;
    return true;
  }

  async #current(): Promise<{ left: number; thisHour: number; at: number }> {
    if (this.#state && this.#now() - this.#state.at < ACCOUNT_TTL_MS) return this.#state;
    this.#loading ??= this.#load().finally(() => {
      this.#loading = undefined;
    });
    return this.#loading;
  }

  async #load(): Promise<{ left: number; thisHour: number; at: number }> {
    const url = `https://serpapi.com/account.json?${new URLSearchParams({ api_key: this.#apiKey })}`;
    let res: { status: number; body: unknown };
    try {
      res = await this.#http(url);
    } catch {
      throw new AssetError(502, "search_failed");
    }
    const body = res.body as { plan_searches_left?: unknown; this_hour_searches?: unknown } | null;
    const left = body?.plan_searches_left;
    const thisHour = body?.this_hour_searches;
    if (res.status !== 200 || typeof left !== "number" || typeof thisHour !== "number") {
      throw new AssetError(502, "search_failed");
    }
    this.#state = { left, thisHour, at: this.#now() };
    return this.#state;
  }
}

export type SearchContext = { roomId: string; roomCreatedAt: Date; ip: string };

export class ImageSearch {
  #http: HttpJson;
  #apiKey: string;
  #account: SerpApiAccount;
  #now: () => number;
  #cache: SearchCache;

  constructor(opts: { pool: pg.Pool; apiKey: string; http: HttpJson; now?: () => number }) {
    this.#apiKey = opts.apiKey;
    this.#http = opts.http;
    this.#now = opts.now ?? Date.now;
    this.#account = new SerpApiAccount(opts.apiKey, opts.http, this.#now);
    this.#cache = new SearchCache({
      pool: opts.pool,
      now: this.#now,
      dropPastUsage: (now) =>
        opts.pool.query(
          `delete from search_usage
           where (bucket like 'r:%' and right(bucket, 7) <> $1) or (bucket like 'ip:%' and right(bucket, 10) <> $2)`,
          [now.toISOString().slice(0, 7), now.toISOString().slice(0, 10)],
        ),
    });
  }

  async search(rawQuery: string, ctx: SearchContext): Promise<SearchResult[]> {
    const q = normalizeQuery(rawQuery);
    if (q.length === 0 || q.length > MAX_QUERY_LENGTH) throw new AssetError(400, "bad_query");

    const cached = (await this.#cache.stored(q)) as SearchResult[] | undefined;
    return cached || this.#cache.once(q, () => this.#searchUncached(q, ctx));
  }

  async #searchUncached(q: string, ctx: SearchContext): Promise<SearchResult[]> {
    const checks = this.#checks(ctx);
    await this.#cache.reserve(checks);
    try {
      if (!(await this.#account.reserve())) throw new AssetError(429, "quota_global");
      const results = await this.#callSerpApi(q);
      await this.#cache.store(q, results);
      return results;
    } catch (err) {
      // The room and IP get their search back when nothing usable came of
      // it. The global count is not refunded locally: SerpApi may have
      // counted the call, and the next account read a minute later corrects
      // the local count either way.
      await this.#cache.refund(checks.map((check) => check.bucket));
      throw err;
    }
  }

  /** The room's month and the IP's day. */
  #checks(ctx: SearchContext): UsageCheck[] {
    const now = new Date(this.#now());
    const month = now.toISOString().slice(0, 7);
    const day = now.toISOString().slice(0, 10);
    const young = now.getTime() - ctx.roomCreatedAt.getTime() < 24 * 3600_000;
    return [
      { bucket: `r:${ctx.roomId}:${month}`, limit: young ? YOUNG_ROOM_PER_MONTH : ROOM_PER_MONTH, over: () => new AssetError(429, "quota_room") },
      { bucket: `ip:${ctx.ip}:${day}`, limit: IP_PER_DAY, over: () => new AssetError(429, "quota_ip") },
    ];
  }

  async #callSerpApi(q: string): Promise<SearchResult[]> {
    const params = new URLSearchParams({ engine: "google_images", safe: "active", q, api_key: this.#apiKey });
    let res: { status: number; body: unknown };
    try {
      res = await this.#http(`https://serpapi.com/search.json?${params}`);
    } catch {
      throw new AssetError(502, "search_failed");
    }
    const error = (res.body as { error?: unknown } | null)?.error;
    if (typeof error === "string") {
      // SerpApi reports an empty result page as an error. It is an answer,
      // and caching it keeps a typo from costing a search every time.
      if (/hasn't returned any results/i.test(error)) return [];
      throw new AssetError(502, "search_failed");
    }
    if (res.status !== 200) throw new AssetError(502, "search_failed");
    return sanitizeResults(res.body);
  }
}

/**
 * True when `url` is the thumbnail of a result cached in the last 7 days.
 * The import fallback may only fetch a thumbnail a search handed out, so a
 * client cannot point it anywhere else (a serpapi.com one goes through the
 * strict egress port, a Google one through the public port).
 */
export async function isCachedThumbnail(pool: pg.Pool, url: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `select 1 from search_cache where fetched_at > now() - make_interval(days => $1) and results @> $2::jsonb limit 1`,
    [CACHE_DAYS, JSON.stringify([{ thumbnail: url }])],
  );
  return Boolean(rowCount);
}

/**
 * GETs JSON through `dispatcher` with a time limit and a 2 MiB cap. The limit
 * is 30 s because Google Images through SerpApi has answered in 19 s in
 * production, and 15 s failed searches that would have succeeded.
 */
export function httpJson(dispatcher: Dispatcher, timeoutMs = 30_000): HttpJson {
  return async (url) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const pending = request(url, {
      dispatcher,
      method: "GET",
      headers: { accept: "application/json", "accept-encoding": "identity" },
      signal,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    });
    const res = await untilAborted(pending, signal, (late) => late.body.destroy());
    const read = await readJson(res, MAX_SEARCH_ANSWER);
    if (!read) throw new Error("response too large");
    return { status: res.statusCode, body: read.json };
  };
}
