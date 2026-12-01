import pg from "pg";

/**
 * How the server reads and logs Postgres's errors (docs/design/design.md
 * 7.2, "The database refuses what the batch holds").
 *
 * A refusal of what a batch holds, as opposed to a fault of the connection,
 * the server or the build, is a `pg.DatabaseError` in SQLSTATE class 22
 * (data exception), class 54 (program limit) or 23514 (check). Everything
 * else reads as other: a lost connection, a Node error code, a statement
 * the build got wrong, and the integrity codes a server-filled column or a
 * missing room row raise alike for every row. The test is the class, never
 * a code's shape: a Node code such as EPIPE has five characters too.
 */
export function refusesContent(err: unknown): err is pg.DatabaseError {
  if (!(err instanceof pg.DatabaseError)) return false;
  const code = err.code;
  if (typeof code !== "string" || code.length !== 5) return false;
  return code.startsWith("22") || code.startsWith("54") || code === "23514";
}

/** The fields of a DatabaseError that name where it failed, never what the row held. */
export type DbFields = { code: string | null; routine: string | null; table: string | null; column: string | null; constraint: string | null };

export function dbFields(err: unknown): DbFields {
  const e = err instanceof pg.DatabaseError ? err : null;
  return { code: e?.code ?? null, routine: e?.routine ?? null, table: e?.table ?? null, column: e?.column ?? null, constraint: e?.constraint ?? null };
}

/**
 * The code an error carries, for a log line that names it alone: a
 * DatabaseError's SQLSTATE or a Node error's code, read through a wrapper
 * such as CommitOutcomeUnknown to its cause. Never longer than a code is.
 */
export function errorCode(err: unknown): string | null {
  for (let e: unknown = err, depth = 0; e !== null && typeof e === "object" && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0 && code.length <= 32) return code;
  }
  return null;
}

/** How deep the log serializer reads an error's causes, and how many of an `errors` list (narrowErr). */
const WALK_DEPTH = 8;
const WALK_WIDTH = 64;
/** How many errors one log call reads in all, so depth and width together cannot make it slow. */
const WALK_TOTAL = 256;

type ErrorLike = Error | { message: string; [key: string]: unknown };

function isErrorLike(value: unknown): value is ErrorLike {
  return value !== null && typeof value === "object" && typeof (value as { message?: unknown }).message === "string";
}

/** An error as narrowErr logs it when it holds a database error: nothing a row held. */
type Narrowed = { type: string; code?: string; message?: string; routine?: string; table?: string; column?: string; constraint?: string; cause?: Narrowed; errors?: Narrowed[] };

/**
 * The logger's `err` serializer (server/app.ts loggerOptions). Postgres
 * quotes what it refused in an error's message, detail, where and hint,
 * and a stack's first lines repeat the message, so an error that holds a
 * DatabaseError anywhere in its causes or an AggregateError's `errors` is
 * logged by type and code alone, plus where it failed for a DatabaseError,
 * and other errors in it by their own message, with no stack anywhere. A
 * walk that stops at its bounds with errors still unread narrows the whole
 * error too, since pino's own serializer follows causes without limit:
 * the errors left unread are only counted. An error read whole with no
 * DatabaseError in it is logged as pino logs it.
 */
export function narrowErr(err: unknown): unknown {
  if (!isErrorLike(err)) return err;
  const seen = new Set<object>();
  let unwalked = 0;
  let found = false;
  const walk = (e: ErrorLike, depth: number): Narrowed => {
    seen.add(e);
    const out: Narrowed = { type: typeName(e) };
    if (e instanceof pg.DatabaseError) {
      found = true;
      if (e.code !== undefined) out.code = e.code;
      for (const field of ["routine", "table", "column", "constraint"] as const) {
        const value = e[field];
        if (value !== undefined) out[field] = value;
      }
    } else {
      const code = (e as { code?: unknown }).code;
      if (typeof code === "string") out.code = code;
      out.message = e.message;
    }
    const children = childrenOf(e);
    unwalked += children.hidden;
    // An error already in the walk is a cycle, and is neither read again nor counted.
    if (children.cause !== undefined && !seen.has(children.cause)) {
      if (depth >= WALK_DEPTH || seen.size >= WALK_TOTAL) unwalked++;
      else out.cause = walk(children.cause, depth + 1);
    }
    const errors: Narrowed[] = [];
    for (const [i, child] of children.errors.entries()) {
      if (seen.has(child)) continue;
      if (depth >= WALK_DEPTH || i >= WALK_WIDTH || seen.size >= WALK_TOTAL) unwalked++;
      else errors.push(walk(child, depth + 1));
    }
    if (errors.length > 0) out.errors = errors;
    return out;
  };
  const narrowed = walk(err, 1);
  if (!found && unwalked === 0) return standardErr(err);
  return unwalked > 0 ? { ...narrowed, unwalked } : narrowed;
}

/**
 * What an error leads to that a logger reads: its cause, and its `errors`
 * list and any other field holding an error, which pino's serializer reads
 * too. A cause given as a function is counted as hidden, since the walk
 * never calls one.
 */
function childrenOf(e: ErrorLike): { cause: ErrorLike | undefined; errors: ErrorLike[]; hidden: number } {
  const raw = (e as { cause?: unknown }).cause;
  const errors: ErrorLike[] = [];
  const list = (e as { errors?: unknown }).errors;
  if (Array.isArray(list)) for (const item of list) if (isErrorLike(item)) errors.push(item);
  for (const key in e) {
    if (key === "cause" || key === "errors") continue;
    const value = (e as Record<string, unknown>)[key];
    if (isErrorLike(value)) errors.push(value);
  }
  return { cause: isErrorLike(raw) ? raw : undefined, errors, hidden: typeof raw === "function" ? 1 : 0 };
}

function typeName(e: ErrorLike): string {
  const ctor = (e as { constructor?: unknown }).constructor;
  return typeof ctor === "function" && ctor.name !== "" ? ctor.name : typeof e.name === "string" ? e.name : "Error";
}

/**
 * pino's own `err` serializer (pino-std-serializers 7.1.0, MIT), which
 * Fastify sets and the server does not depend on directly: type, the
 * message and stack with every cause's appended, an AggregateError's
 * errors, and every other enumerable field.
 */
function standardErr(err: ErrorLike, seen = new Set<object>()): Record<string, unknown> {
  seen.add(err);
  const out: Record<string, unknown> = {
    type: typeName(err),
    message: withCauses(err, (e) => e.message, ": ", ": ..."),
    stack: withCauses(err, (e) => (typeof e.stack === "string" ? e.stack : ""), "\ncaused by: ", "\ncauses have become circular..."),
  };
  const list = (err as { errors?: unknown }).errors;
  if (Array.isArray(list)) out.aggregateErrors = list.map((e) => (isErrorLike(e) ? standardErr(e, new Set()) : e));
  for (const key in err) {
    if (out[key] !== undefined) continue;
    const value = (err as Record<string, unknown>)[key];
    if (!isErrorLike(value)) out[key] = value;
    else if (key !== "cause" && !seen.has(value)) out[key] = standardErr(value, seen);
  }
  seen.delete(err);
  return out;
}

/** An error's text and each cause's after it, as pino joins them, stopping where the causes loop. */
function withCauses(err: ErrorLike, part: (e: ErrorLike) => string, join: string, loop: string): string {
  const seen = new Set<object>();
  const go = (e: ErrorLike): string => {
    const text = part(e);
    if (seen.has(e)) return text + loop;
    const cause = (e as { cause?: unknown }).cause;
    if (!isErrorLike(cause)) return text;
    seen.add(e);
    return text + join + go(cause);
  };
  return go(err);
}
