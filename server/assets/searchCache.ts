import type pg from "pg";
import type { SearchResult } from "#shared/protocol.ts";
import { AssetError } from "./errors.ts";

/** How long an image search's results stay cached, in days. */
export const CACHE_DAYS = 7;

/** The most of a search service's answer the server reads. */
export const MAX_SEARCH_ANSWER = 2 * 1024 * 1024;

/** One count a search takes from before it goes out: the bucket it is kept under, the most it may reach, and the refusal past that. */
export type UsageCheck = { bucket: string; limit: number; over: () => AssetError };

/**
 * What Google's image search and Openverse's both keep in the database: the
 * results of each search by its key, and the counts their budgets read. The
 * two share the tables and never a key or a bucket, so each passes its own
 * `dropPastUsage`, which deletes the buckets of days gone by that are its.
 */
export class SearchCache {
  #pool: pg.Pool;
  #now: () => number;
  #dropPastUsage: (now: Date) => Promise<unknown>;
  #inFlight = new Map<string, Promise<SearchResult[]>>();
  #lastCleanup = 0;

  constructor(opts: { pool: pg.Pool; now: () => number; dropPastUsage: (now: Date) => Promise<unknown> }) {
    this.#pool = opts.pool;
    this.#now = opts.now;
    this.#dropPastUsage = opts.dropPastUsage;
  }

  /** The results cached under `key` in the last 7 days, as stored, or undefined. */
  async stored(key: string): Promise<unknown> {
    const { rows } = await this.#pool.query<{ results: unknown }>(
      `select results from search_cache where q = $1 and fetched_at > now() - make_interval(days => $2)`,
      [key, CACHE_DAYS],
    );
    return rows[0]?.results;
  }

  /**
   * Two people searching the same new words at once share one search and
   * one charge, which goes to whoever asked first. If that search is
   * refused (the first asker's budget is not this caller's), this caller
   * runs its own.
   */
  async once(key: string, search: () => Promise<SearchResult[]>): Promise<SearchResult[]> {
    const pending = this.#inFlight.get(key);
    if (pending) {
      const shared = await pending.catch(() => undefined);
      if (shared) return shared;
    }
    const run: Promise<SearchResult[]> = search().finally(() => {
      if (this.#inFlight.get(key) === run) this.#inFlight.delete(key);
    });
    this.#inFlight.set(key, run);
    return run;
  }

  /**
   * Takes one from every count in one transaction, each with a conditional
   * increment, so concurrent searches cannot both take the last one. The
   * first count that is spent refuses, and then none is taken.
   */
  async reserve(checks: readonly UsageCheck[]): Promise<void> {
    const client = await this.#pool.connect();
    try {
      await client.query("begin");
      for (const { bucket, limit, over } of checks) {
        const { rowCount } = await client.query(
          `insert into search_usage (bucket, count) values ($1, 1)
           on conflict (bucket) do update set count = search_usage.count + 1 where search_usage.count < $2
           returning count`,
          [bucket, limit],
        );
        if (!rowCount) {
          await client.query("rollback");
          throw over();
        }
      }
      await client.query("commit");
    } catch (err) {
      if (!(err instanceof AssetError)) await client.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** Gives counts back after a search nothing usable came of. A failure here only leaves them spent. */
  async refund(buckets: readonly string[]): Promise<void> {
    await this.#pool.query(`update search_usage set count = greatest(count - 1, 0) where bucket = any($1)`, [buckets]).catch(() => undefined);
  }

  async store(key: string, results: SearchResult[]): Promise<void> {
    await this.#pool.query(
      `insert into search_cache (q, results, fetched_at) values ($1, $2, now())
       on conflict (q) do update set results = excluded.results, fetched_at = excluded.fetched_at`,
      [key, JSON.stringify(results)],
    );
    await this.#cleanup();
  }

  /** At most hourly: drop expired cache rows and the search's own buckets from past days and months. */
  async #cleanup(): Promise<void> {
    const now = this.#now();
    if (now - this.#lastCleanup < 3600_000) return;
    this.#lastCleanup = now;
    await this.#pool.query(`delete from search_cache where fetched_at < now() - make_interval(days => $1)`, [CACHE_DAYS]);
    await this.#dropPastUsage(new Date(now));
  }
}
