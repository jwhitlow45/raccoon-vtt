import fc from "fast-check";
import type { z } from "zod";
import type { Viewer } from "./model.ts";
import { clientMessageSchema, clientOpSchema } from "./protocol.ts";
import { DM, P1, P2, randomOp, randomState, rng } from "./testutil.ts";

/*
 * Frames with characters jsonb refuses planted in their strings and keys,
 * for the property that every frame the schemas accept is one jsonb stores
 * (storable.prop.test.ts, and the same against Postgres in
 * server/rooms/surrogate.itest.ts).
 */

/** An escape jsonb refuses, after an even run of backslashes, so `\\u0000` (an escaped backslash, then text) is not one. */
export const REFUSED_ESCAPE = /(?:^|[^\\])(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/;

const who = fc.constantFrom<Viewer>(DM, P1, P2);
const op = fc.tuple(fc.nat(), fc.nat(), who).map(([room, seed, viewer]) => randomOp(rng(seed), randomState(rng(room)), viewer) as unknown);
const message = fc.oneof(
  fc.record({ t: fc.constant("hello"), clientId: fc.constantFrom("c1", "client-2"), resumeFrom: fc.integer({ min: 1, max: 1_000 }), sceneId: fc.constant("s1") }),
  fc.record({ t: fc.constant("scene"), sceneId: fc.constant("s1") }),
  fc.record({ t: fc.constant("ids"), k: fc.nat(), ids: fc.constant(["0192f0aa-0000-7000-8000-000000000001"]) }),
  fc.tuple(fc.integer({ min: 1, max: 1_000 }), op, fc.boolean()).map(([n, o, grouped]) => ({ t: "op", n, op: o, ...(grouped ? { g: "0192f0aa-0000-7000-8000-000000000002" } : {}) })),
);
/** Characters jsonb refuses, and a whole pair, which it takes. */
const hazard = fc.constantFrom("\ud800", "\udbff", "\udc00", "\udfff", "\u0000", "\ud83d\ude00", "\udc00\ud800");

type Slot = { parent: Record<string, unknown> | unknown[]; key: string | number; isKey: boolean };

function stringSlots(value: unknown, out: Slot[] = []): Slot[] {
  if (Array.isArray(value)) {
    value.forEach((child, i) => {
      if (typeof child === "string") out.push({ parent: value, key: i, isKey: false });
      else stringSlots(child, out);
    });
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key !== "t") out.push({ parent: value as Record<string, unknown>, key, isKey: true });
      if (typeof child === "string") {
        if (key !== "t") out.push({ parent: value as Record<string, unknown>, key, isKey: false });
      } else stringSlots(child, out);
    }
  }
  return out;
}

/** The message with each planting put into one of its strings or keys, at a place in it. */
function planted(msg: unknown, plants: ReadonlyArray<{ at: number; offset: number; text: string }>): unknown {
  const root = JSON.parse(JSON.stringify(msg)) as unknown;
  for (const p of plants) {
    const slots = stringSlots(root);
    const slot = slots[p.at % Math.max(1, slots.length)];
    if (!slot) continue;
    const insert = (s: string) => {
      const at = p.offset % (s.length + 1);
      return s.slice(0, at) + p.text + s.slice(at);
    };
    if (slot.isKey && !Array.isArray(slot.parent)) {
      const value = slot.parent[slot.key as string];
      delete slot.parent[slot.key as string];
      Object.defineProperty(slot.parent, insert(slot.key as string), { value, writable: true, enumerable: true, configurable: true });
    } else {
      (slot.parent as Record<string | number, unknown>)[slot.key] = insert(slot.parent[slot.key as keyof typeof slot.parent] as string);
    }
  }
  return root;
}

const plant = fc.record({ at: fc.nat(), offset: fc.nat(), text: hazard });

/** A valid frame with one or two plantings in its strings or keys. */
export const plantedFrame: fc.Arbitrary<unknown> = fc.tuple(message, fc.array(plant, { minLength: 1, maxLength: 2 })).map(([msg, plants]) => planted(msg, plants));

/** The frame as the server would store it once both schemas accept it, its op parsed, or null when either refuses it. */
export function accepted(raw: unknown): unknown {
  const frame = clientMessageSchema.safeParse(raw);
  if (!frame.success) return null;
  if (frame.data.t !== "op") return frame.data;
  const op = clientOpSchema.safeParse(frame.data.op);
  return op.success ? { ...frame.data, op: op.data } : null;
}

/**
 * The control characters JSON writes as a 6-character `\u00XX` escape. The
 * rest of 0x01 to 0x1F (backspace, tab, line feed, form feed, carriage
 * return) are written in 2 (`\b`, `\t`, `\n`, `\f`, `\r`).
 */
export const SIX_BYTE_CODES: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 11, ...Array.from({ length: 18 }, (_, i) => 14 + i)];

/**
 * An id of 64 UTF-16 units that each write as a 6-byte escape, so its JSON
 * is 386 bytes with quotes, the widest an id is: `i` in base 26 over
 * SIX_BYTE_CODES in its first units, so each `i` below 26^64 gives its own
 * id. An id refuses half a surrogate pair, so these are control characters.
 */
export function widestEscapedId(i: number): string {
  const units: number[] = [];
  for (let rest = i; units.length < 64; rest = Math.floor(rest / SIX_BYTE_CODES.length)) units.push(SIX_BYTE_CODES[rest % SIX_BYTE_CODES.length]!);
  const id = String.fromCharCode(...units);
  const bytes = new TextEncoder().encode(JSON.stringify(id)).length;
  if (bytes !== 386) throw new Error(`id ${i} is ${bytes} bytes as JSON, not 386`);
  return id;
}

/*
 * A walk of zod's own definitions, for the tests that every string schema
 * a client sends or a room stores refuses what jsonb cannot store.
 */

type Def = { type: string; [k: string]: unknown };
const defOf = (s: unknown): Def => (s as { _zod: { def: Def } })._zod.def;

/** Every string schema inside `root`, with the path of object keys that reaches it. */
export function stringSchemas(root: z.ZodType): Array<{ path: string; schema: z.ZodType }> {
  const out: Array<{ path: string; schema: z.ZodType }> = [];
  const seen = new Set<unknown>();
  const visit = (s: unknown, path: string): void => {
    if (seen.has(s)) return;
    seen.add(s);
    const d = defOf(s);
    const child = (c: unknown, p = path): void => {
      if (c) visit(c, p);
    };
    switch (d.type) {
      case "string":
        out.push({ path, schema: s as z.ZodType });
        return;
      case "object":
        for (const [k, v] of Object.entries(d.shape as Record<string, unknown>)) child(v, `${path}.${k}`);
        child(d.catchall);
        return;
      case "array":
        return child(d.element, `${path}[]`);
      case "union":
        for (const o of d.options as unknown[]) child(o);
        return;
      case "intersection":
        child(d.left);
        child(d.right);
        return;
      case "tuple":
        for (const i of d.items as unknown[]) child(i, `${path}[]`);
        child(d.rest, `${path}[]`);
        return;
      case "record":
        child(d.keyType, `${path}{key}`);
        child(d.valueType, `${path}{}`);
        return;
      case "pipe":
        child(d.in);
        child(d.out);
        return;
      case "lazy":
        return child((d.getter as () => unknown)());
      case "optional":
      case "nullable":
      case "default":
      case "prefault":
      case "catch":
      case "readonly":
      case "nonoptional":
        return child(d.innerType);
      default:
        return;
    }
  };
  visit(root, "");
  return out;
}

/** Strings of the lengths an id, a key or a bounded text takes, each ending in a character jsonb cannot store. */
const probes = [1, 2, 3, 8, 12, 16, 24, 32, 40, 43, 64, 80, 120, 200].flatMap((n) => ["\ud800", "\udc00", "\u0000"].map((bad) => "a".repeat(n - 1) + bad));

/** The paths of the string schemas inside `root` that take a probe: each should be none. */
export function taking(root: z.ZodType): string[] {
  return [...new Set(stringSchemas(root).filter(({ schema }) => probes.some((p) => schema.safeParse(p).success)).map(({ path }) => path))];
}
