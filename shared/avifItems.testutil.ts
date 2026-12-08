/**
 * AVIF files built box by box for the item reader's tests
 * (imageHeader.ts readAvifItems), so each test names exactly the items its
 * file lists. The reader looks only at the `meta` box, so the media data
 * is zeros: nothing here would decode.
 */

export type TestItem = {
  id: number;
  /** The item type, such as `av01`, `grid`, `iovl` or `Exif`. */
  type: string;
  /** Its `ispe`, when it has one. */
  size?: readonly [number, number];
  /** The items a derived item is drawn from (`dimg`). */
  from?: readonly number[];
  /** The item whose alpha this one is (`auxl`). */
  alphaOf?: number;
};

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const u16 = (v: number) => Uint8Array.of(v >>> 8, v & 0xff);
const u32 = (v: number) => Uint8Array.of(v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function box(type: string, ...payload: readonly Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  return concat(u32(8 + body.length), text(type), body);
}

function fullBox(type: string, version: number, flags: number, ...payload: readonly Uint8Array[]): Uint8Array {
  return box(type, Uint8Array.of(version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff), ...payload);
}

export const ftyp = (brand = "avif") => box("ftyp", text(brand), u32(0), text("mif1"), text("miaf"));

/** An `infe` of the given version: 2 and 3 name the item's type, 0 and 1 do not. */
export function infe(id: number, type: string, version = 2): Uint8Array {
  if (version < 2) return fullBox("infe", version, 0, u16(id), u16(0), Uint8Array.of(0));
  return fullBox("infe", version, 0, version === 2 ? u16(id) : u32(id), u16(0), text(type), Uint8Array.of(0));
}

/** The `meta` box for these items, the first of them primary. `infes` replaces the item entries. */
export function meta(items: readonly TestItem[], infes: readonly Uint8Array[] = items.map((item) => infe(item.id, item.type))): Uint8Array {
  const properties: Uint8Array[] = [];
  const associations = items.map((item) => {
    const indices: number[] = [];
    if (item.size) {
      properties.push(fullBox("ispe", 0, 0, u32(item.size[0]), u32(item.size[1])));
      indices.push(properties.length);
    }
    if (item.alphaOf !== undefined) {
      properties.push(fullBox("auxC", 0, 0, text("urn:mpeg:mpegB:cicp:systems:auxiliary:alpha"), Uint8Array.of(0)));
      indices.push(properties.length);
    }
    return concat(u16(item.id), Uint8Array.of(indices.length), ...indices.map((i) => Uint8Array.of(i)));
  });
  const references = [
    ...items.filter((item) => item.from).map((item) => box("dimg", u16(item.id), u16(item.from!.length), ...item.from!.map(u16))),
    ...items.filter((item) => item.alphaOf !== undefined).map((item) => box("auxl", u16(item.id), u16(1), u16(item.alphaOf!))),
  ];
  return fullBox(
    "meta",
    0,
    0,
    fullBox("hdlr", 0, 0, u32(0), text("pict"), new Uint8Array(12), Uint8Array.of(0)),
    fullBox("pitm", 0, 0, u16(items[0]!.id)),
    fullBox("iinf", 0, 0, u16(infes.length), ...infes),
    ...(references.length > 0 ? [fullBox("iref", 0, 0, ...references)] : []),
    box("iprp", box("ipco", ...properties), fullBox("ipma", 0, 0, u32(items.length), ...associations)),
  );
}

/**
 * A grid's payload (ISO/IEC 23008-12 6.6.2.3.2): its rows and columns, and
 * the canvas it is drawn on, which its own `ispe` need not match.
 */
export function gridPayload(rows: number, columns: number, width: number, height: number): Uint8Array {
  return concat(Uint8Array.of(0, 1, rows - 1, columns - 1), u32(width), u32(height));
}

/** An AVIF of these items: `ftyp`, then `meta`, then an `mdat` of zeros after `payload`. */
export function avifWithItems(items: readonly TestItem[], payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  return concat(ftyp(), meta(items), box("mdat", payload, new Uint8Array(64)));
}
