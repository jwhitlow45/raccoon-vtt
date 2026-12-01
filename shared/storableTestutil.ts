import fc from "fast-check";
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
