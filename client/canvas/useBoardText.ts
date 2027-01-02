import { useMemo, useRef, useSyncExternalStore } from "react";
import type { Actor, Character } from "#shared/model.ts";
import { hpLess } from "#shared/rules/hp.ts";
import { boardScale, boardSizes, subscribeBoardScale } from "../lib/boardScale.ts";
import { focusLines, focusStyle, grow, holds, labelStyle, overlaps, placeLabels, scaleBox, showsNumberBadge, type Box, type LabelInput, type LabelLine, type Obstacle, type PlacedLabel } from "../lib/boardText.ts";
import { badgeNumber, labelOf, type Label, type Labels } from "../lib/labels.ts";
import { drawnAt, footprint, type ViewToken } from "../lib/scene.ts";
import { DECOR_MIN_PX, healthState, hpDisplay, type HpDisplay } from "../lib/tokenView.ts";
import { pillReach } from "../features/measure/Pill.tsx";
import type { PillSpec } from "./boardView.ts";
import { useLabels } from "../state/labels.ts";
import { measureLabel } from "./measureText.ts";
import { PLATE_PAD, PLATE_STROKE, plateBounds } from "./textBoxes.ts";
import { bloodiedNotch, numberBadgeWidth, shieldAc, tokenMarks, type Notch, type TokenMarks } from "./tokenMarks.ts";

/** A block of label lines, placed in screen pixels from the token's top-left corner. */
export type PlacedLines = { lines: LabelLine[]; x: number; y: number; width: number; height: number };

/** Everything the board draws around one token besides its body. */
export type TokenText = {
  /** The token's footprint on screen. */
  widthPx: number;
  heightPx: number;
  /** How far below the box's top the token's foot lies, where chrome under it hangs: in Isometric the bottom of its ring (5.4). Its height when absent. */
  footPx?: number;
  hp: HpDisplay;
  /** Chips, badge and HP bar, or null on a token too small for them. */
  marks: TokenMarks | null;
  label: PlacedLines | null;
  /** The selected or hovered token's whole label on its plate, over everything. */
  plate: PlacedLines | null;
  /** A numbered picture token whose name gave way shows its number on it, outlined when it is a DM's preview. Null when it shows none. */
  numberBadge: { number: number; preview: boolean } | null;
  /** The creature is Bloodied and this viewer may know it: a notch on its ring, at every zoom (tokenMarks.ts). */
  notch: Notch | null;
};

/**
 * Other layers' pills as the label pass keeps off them, in screen pixels:
 * the room each takes at this zoom, wherever the view slides it
 * (Pill.tsx pillReach), so a label never lands on a name slid in from the
 * screen's edge, and a pan never lays the labels out again. `within`, the
 * clear board, turns each pill a bar would cover to its point's other side,
 * as it is drawn there.
 */
export function pillObstacles(pills: readonly PillSpec[], scale: number, boardPx: number | null, within: Box | null = null): Obstacle[] {
  const view = within && { x0: within.x0 / scale, y0: within.y0 / scale, x1: within.x1 / scale, y1: within.y1 / scale };
  return pills.map((spec) => {
    const p = pillReach({ ...spec, scale, boardPx }, view);
    return { box: scaleBox(p, scale), kind: "pill" };
  });
}

/**
 * Every token's marks, label and plate for the zoom, laid out at once
 * (lib/boardText.ts). The selected token places first, then the
 * acting creature, then the party and the viewer's own tokens, then the
 * rest. Tokens too small for marks (a phone zoomed out to a whole scene)
 * still keep their bodies clear, and only the acting creature and the
 * viewer's own tokens there try for their names.
 *
 * `pills` are other layers' pills (an area's or a trap's name, the move marker), and
 * `mapLabels` the DM's text on the map, which labels keep off too. Each
 * layout is kept for the next, whose labels hold their shapes and sides
 * while they fit, so a pinch does not shuffle them.
 *
 * The selected token's plate is placed as its label is, and first. A hover
 * on a desktop finds its token's plate a clear side against the layout as
 * it shows, without placing anything again (decided 2026-10-14), so labels
 * under a crowd hold still while the mouse moves over it.
 */
export type BoardTextInput = {
  tokens: readonly ViewToken[];
  scale: number;
  characters: Record<string, Character | undefined> | undefined;
  role: "dm" | "player";
  ownsToken: (t: ViewToken) => boolean;
  activeTokenId: string | null;
  /** The selected token, placed first. */
  selectedId: string | null;
  /** The tokens whose plate shows: the hovered one on a desktop, and the selected one. */
  plateIds: ReadonlySet<string>;
  pills: readonly PillSpec[];
  /** The board's visible width in screen px (boardView.ts boardPxOf): the cap those pills' names are cut to, so the boxes labels keep off are the boxes drawn. */
  boardPx: number | null;
  /** The height the bars leave clear, in screen px, which bounds a plate's lines as `boardPx` does. */
  boardHeightPx?: number | null;
  /** The DM's labels on the map as this viewer has them, in cells. */
  mapLabels: readonly Box[];
  /** Whether a token's padlock shows (Stage.tsx), which shares the bottom left corner with the AC shield. */
  lockShown: (t: ViewToken) => boolean;
  /** The floor or scene shown. Names hold their shapes only while it stays the same. */
  sceneId?: string;
  /** Moves on when the interface font arrives (boardFont.ts), so labels measured in the fallback are placed again. */
  fontEpoch: number;
  /** Every token's label (state/labels.ts). The hook reads the room's own, and a token missing from it is named from its own fields. */
  labels?: Labels;
  /**
   * Where a token's decor lays out, in view units, and the ring under it,
   * as the isometric board draws it (docs/design/design-v1-isometric-view.md 5.4,
   * relief/IsoBoard.tsx): the box's top left, the art's frame, and the ring
   * that hangs below the frame's bottom. Top-down's box is the token's own,
   * at its cell.
   */
  place?: (t: ViewToken) => { x: number; y: number; ring?: Box };
  /** The clear board between the bars in the layout's pixels, as it is now in Top-down and where the camera last stood still in Isometric, which a label or a plate stays inside, so a long name beside an edge is cut by the layout and not by the screen, and none lies under a bar. */
  within?: Box;
};

/** Where a token's label and plate go: its box in the layout's pixels, and how near they come above, below and beside it. */
type Seat = Pick<LabelInput, "box" | "belowY" | "aboveY" | "sideTopY">;

/** What one token's plate needs besides its place. Undefined where the board has no room for one line of it. */
function platePart(label: Label, hp: string | null, sizes: ReturnType<typeof boardSizes>, board: { width: number; height: number } | null): Pick<LabelInput, "style" | "plate"> | undefined {
  const style = focusStyle(sizes);
  // A few pixels are left at each side, so the plate's rounded edge never touches the bars'.
  const room = board && { width: board.width - PLATE_STROKE - 8, height: board.height - 2 * PLATE_PAD - PLATE_STROKE - 8 };
  const lines = focusLines({ name: label.name, tag: label, hp, style }, measureLabel, room);
  return lines ? { style, plate: { lines, bounds: boundsOf } } : undefined;
}

const boundsOf = (b: Box): Box => plateBounds({ x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 });

const linesAt = (p: PlacedLabel, box: Box): PlacedLines => ({ lines: p.lines, x: p.box.x0 - box.x0, y: p.box.y0 - box.y0, width: p.box.x1 - p.box.x0, height: p.box.y1 - p.box.y0 });

const boardRoom = (width: number | null, height: number | null | undefined) => (width === null ? null : { width, height: height ?? Infinity });

/** The box a token's words cover in the layout's pixels, its plate standing for its label, or null with neither. */
function wordsBox(text: TokenText, { box }: Seat): Box | null {
  const b = text.plate ? plateBounds(text.plate) : text.label && { x0: text.label.x, y0: text.label.y, x1: text.label.x + text.label.width, y1: text.label.y + text.label.height };
  return b && { x0: b.x0 + box.x0, y0: b.y0 + box.y0, x1: b.x1 + box.x0, y1: b.y1 + box.y0 };
}

/** The board's text size in force (lib/boardScale.ts), for what lays out or mounts by it. The same value serves a render outside the browser, as a component's unit test makes. */
export const useBoardScale = (): number => useSyncExternalStore(subscribeBoardScale, boardScale, boardScale);

export function useBoardText(input: BoardTextInput): Map<string, TokenText> {
  // The last layout and the sizes and font it was measured in, read and written inside the layout on purpose: its shapes steer the next one, never trigger one.
  const previous = useRef<{ measured: string; placed: Map<string, PlacedLabel>; first: readonly PillSpec[] | null }>({ measured: "", placed: new Map(), first: null });
  const roomLabels = useLabels();
  const { tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plateIds, pills, boardPx, boardHeightPx, mapLabels, lockShown, sceneId, fontEpoch, place, within } = input;
  const plated = selectedId !== null && plateIds.has(selectedId);
  const labels = input.labels ?? roomLabels;
  // Nothing passes the size in, so the layout lists it: a token that moves under another size would else keep that size's letters here.
  const size = useBoardScale();
  // The layouts at the clear board's edge, kept while they run on, and each token's text as they last gave it.
  const edge = useRef<Map<string, PlacedLabel> | null>(null);
  const edgeText = useRef<Map<string, TokenText>>(new Map());
  const layout = useMemo(() => {
    // A new font or text size is a new measure, so labels are laid out afresh, not held to shapes measured in the old one.
    // Another floor too, whose creatures stand elsewhere.
    const measured = `${fontEpoch}:${size}:${sceneId}`;
    // The layers of a floor publish their pills once it is drawn, so its first layout still keeps off the pills of the floor before. A name that gave way to those
    // would hold its place, and with it the room of its neighbor's name, until a reload. So the first pills to come lay the names out afresh as well.
    const first = previous.current.measured !== measured ? pills : previous.current.first;
    const came = sceneId !== undefined && first !== null && first !== pills;
    const kept = previous.current.measured === measured && !came ? previous.current.placed : undefined;
    if (!kept) edge.current = null;
    const laid = layoutBoardText({ tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plated, pills, boardPx, boardHeightPx, mapLabels, lockShown, fontEpoch, place, labels }, kept);
    previous.current = { measured, placed: laid.placed, first: came ? null : first };
    return laid;
  }, [tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plated, pills, boardPx, boardHeightPx, mapLabels, lockShown, sceneId, fontEpoch, size, place, labels]);

  /*
   * A pan moves the clear board over the labels, so it must not lay them
   * all out again (see the pills above): at 200 tokens that cost 5 ms a frame.
   * Only while words cross an edge, or lie wholly past one though their
   * token shows, or a bar has turned another layer's pill onto them, are the tokens that reach the clear board laid out again
   * inside it, and their words replace the others'. Nothing else can meet a
   * box inside it.
   */
  const shown = useMemo(() => {
    const clear = within && within.x1 > within.x0 && within.y1 > within.y0 ? within : null;
    if (!clear) return layout.out;
    const { out, meta, sizes, placed } = layout;
    const plate = selectedId === null ? undefined : out.get(selectedId)?.plate;
    /** The selected token's own body has left the clear board, so its plate would name other ground. */
    const left = plate ? !overlaps(meta.get(selectedId!)!.seat.box, clear) : false;
    const crossing = (id: string, text: TokenText) => {
      const { seat } = meta.get(id)!;
      const box = wordsBox(text, seat);
      if (!box) return false;
      if (left && id === selectedId) return overlaps(box, clear);
      return !holds(clear, box) && (overlaps(box, clear) || overlaps(seat.box, clear));
    };
    const turned = turnedPills(pills, layout.pills, scale, boardPx, clear);
    const under = (id: string, text: TokenText) => {
      const box = turned.length > 0 && wordsBox(text, meta.get(id)!.seat);
      return !!box && turned.some((pill) => overlaps(box, pill));
    };
    /** The tokens whose words, where they stand away from the bars, meet an edge now. */
    const met = new Set<string>();
    for (const [id, text] of out) if (crossing(id, text) || under(id, text)) met.add(id);
    if (met.size === 0) {
      edge.current = null;
      edgeText.current = NO_TEXT;
      return left ? new Map(out).set(selectedId!, { ...out.get(selectedId!)!, plate: null }) : out;
    }
    const reach = grow(clear, sizes.gapPx);
    const near = tokens.filter((t) => {
      const { box } = meta.get(t.id)!.seat;
      const text = out.get(t.id)!;
      const words = wordsBox(text, meta.get(t.id)!.seat);
      return overlaps(box, reach) || (words !== null && overlaps(words, reach)) || (text.marks?.boxes.some((m) => overlaps({ x0: m.x0 + box.x0, y0: m.y0 + box.y0, x1: m.x1 + box.x0, y1: m.y1 + box.y0 }, reach)) ?? false);
    });
    // A token that comes to the edge holds the shape it had away from it, and one the edge has left goes back to that shape at once, whatever else still meets an edge.
    const kept = new Map(placed);
    for (const [id, was] of edge.current ?? []) if (met.has(id)) kept.set(id, was);
    const edged = layoutBoardText({ tokens: near, scale, characters, role, ownsToken, activeTokenId, selectedId, plated, pills, boardPx, boardHeightPx, mapLabels, lockShown, fontEpoch, place, labels, within: clear }, kept);
    edge.current = edged.placed;
    const next = new Map(out);
    if (left) next.set(selectedId!, { ...out.get(selectedId!)!, plate: null });
    for (const [id, text] of edged.out) {
      const was = out.get(id)!;
      const now = { ...was, label: text.label, plate: text.plate, numberBadge: text.numberBadge };
      const before = edgeText.current.get(id);
      // The same text stays the same object, so a pan draws again only the words it changes.
      next.set(id, sameText(was, now) ? was : before && sameText(before, now) ? before : now);
    }
    edgeText.current = next;
    return next;
  }, [layout, within, tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plated, pills, boardPx, boardHeightPx, mapLabels, lockShown, fontEpoch, place, labels]);

  const hovered = useRef<Map<string, PlacedLabel>>(new Map());
  return useMemo(() => {
    const { meta, sizes, fixed } = layout;
    const kept = hovered.current;
    hovered.current = new Map();
    let out: Map<string, TokenText> | null = null;
    for (const id of plateIds) {
      const m = meta.get(id);
      const text = (out ?? shown).get(id);
      const t = tokens.find((x) => x.id === id);
      if (!m || !text || !t || text.plate || (within && !overlaps(m.seat.box, within))) continue;
      const label = labelOf(labels, t);
      const part = platePart(label, m.hpLine, sizes, boardRoom(boardPx, boardHeightPx));
      if (!part) continue;
      const others: Obstacle[] = [...pillObstacles(pills, scale, boardPx, within), ...fixed];
      const names: Obstacle[] = [];
      for (const [other, words] of out ?? shown) {
        const box = other === id ? null : wordsBox(words, meta.get(other)!.seat);
        if (box) names.push({ box, kind: "pill" });
      }
      const beside = (what: readonly Obstacle[]) => placeLabels([{ id, ...m.seat, name: label.name, tag: label, hp: m.hpLine, alert: false, rank: 0, sides: true, nameOnly: false, ...part }], what, measureLabel, kept, within).get(id)!;
      let at = beside([...others, ...names]);
      // With no side free it lies over names before it lies over creatures, as the plate of a click does, which has the names give way.
      if (at.covers) {
        const overNames = beside(others);
        if (!overNames.covers) at = overNames;
      }
      hovered.current.set(id, at);
      out ??= new Map(shown);
      out.set(id, { ...text, plate: linesAt(at, m.seat.box) });
    }
    return out ?? shown;
  }, [layout, shown, within, plateIds, tokens, labels, pills, scale, boardPx, boardHeightPx]);
}

/** The rooms of the pills a bar turns to their points' other sides, `rooms` being each one's on its own side. Only those that cross the clear board's top or bottom are placed again, since a pan asks at every frame. */
function turnedPills(pills: readonly PillSpec[], rooms: readonly Obstacle[], scale: number, boardPx: number | null, clear: Box): Box[] {
  return pills.flatMap((spec, i) => {
    const own = rooms[i]!.box;
    if (own.x1 <= clear.x0 || own.x0 >= clear.x1 || (own.y0 >= clear.y0 && own.y1 <= clear.y1)) return [];
    const { box } = pillObstacles([spec], scale, boardPx, clear)[0]!;
    return box.y0 === own.y0 ? [] : [box];
  });
}

const NO_TEXT: Map<string, TokenText> = new Map();

function sameText(a: TokenText, b: TokenText): boolean {
  return (
    a.widthPx === b.widthPx && a.heightPx === b.heightPx && a.footPx === b.footPx && a.hp === b.hp && a.marks === b.marks && a.notch === b.notch &&
    a.numberBadge?.number === b.numberBadge?.number && a.numberBadge?.preview === b.numberBadge?.preview &&
    sameLines(a.label, b.label) && sameLines(a.plate, b.plate)
  );
}

function sameLines(a: PlacedLines | null, b: PlacedLines | null): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.lines.length === b.lines.length && a.lines.every((line, i) => line.text === b.lines[i]!.text && line.px === b.lines[i]!.px && line.kind === b.lines[i]!.kind);
}

/**
 * The layout `useBoardText` keeps, as a plain function: every token's
 * marks and label at once, `kept` the last layout's labels, whose shapes
 * and sides hold while they fit.
 */
export function layoutBoardText(input: Omit<BoardTextInput, "plateIds"> & { /** Whether the selected token's plate takes its label's place. */ plated?: boolean }, kept: ReadonlyMap<string, PlacedLabel> | undefined) {
  const { tokens, scale, characters, role, ownsToken, activeTokenId, selectedId, plated, pills, boardPx, boardHeightPx, mapLabels, lockShown, place, within, labels } = input;
  const sizes = boardSizes(scale);
  const out = new Map<string, TokenText>();
  const labelInputs: LabelInput[] = [];
  const pillRooms = pillObstacles(pills, scale, boardPx, within);
  const obstacles: Obstacle[] = [];
  for (const b of mapLabels) obstacles.push({ box: scaleBox(b, scale), kind: "map" });
  const meta = new Map<string, { widthPx: number; seat: Seat; hpLine: string | null; image: boolean; number: number | undefined; preview: boolean }>();
  let plate: string | null = null;
  for (const t of tokens) {
    const label = labelOf(labels, t);
    const badge = badgeNumber(label);
    const fp = footprint(t);
    const widthPx = fp.w * scale;
    const heightPx = fp.h * scale;
    const at = place?.(t);
    // Top-down lays decor out where the token is drawn (docs/design/design-v1-snap-off.md 6.2).
    const drawn = at ?? drawnAt(null, t);
    const ox = drawn.x * scale;
    const oy = drawn.y * scale;
    const box: Box = { x0: ox, y0: oy, x1: ox + widthPx, y1: oy + heightPx };
    obstacles.push({ box, owner: t.id, kind: "body" });
    // A standee's ring lies under its frame, where no other label may land and its own goes below it.
    const ring = at?.ring ? scaleBox(at.ring, scale) : null;
    if (ring) obstacles.push({ box: ring, owner: t.id, kind: "body" });
    const actor: Partial<Actor> | undefined = "inline" in t.actor ? t.actor.inline : characters?.[t.actor.ref]?.actor;
    const fullAccess = role === "dm" || ownsToken(t);
    // A creature with no HP to show, such as an effect companion, gets no HP bar, label or Bloodied notch (docs/design/design-v1-combat-flow.md 3.6.6).
    const less = hpLess(actor, t);
    const hp: HpDisplay = less ? { kind: "none" } : hpDisplay({ actor, hpVisibility: t.hpVisibility, fullAccess });
    const state = less ? null : healthState({ actor, hpVisibility: t.hpVisibility, fullAccess });
    const big = widthPx >= DECOR_MIN_PX;
    const marks = big
      ? tokenMarks({
          widthPx,
          heightPx,
          effects: actor?.effects ?? [],
          elevation: t.elevation,
          hasBar: hp.kind === "bar",
          cellPx: scale,
          sizes,
          measure: measureLabel,
          ac: shieldAc(t, actor),
          lock: lockShown(t),
          numberReserve: t.image && badge !== undefined ? numberBadgeWidth(badge, sizes.numberPx) : 0,
        })
      : null;
    for (const m of marks?.boxes ?? []) obstacles.push({ box: { x0: m.x0 + ox, y0: m.y0 + oy, x1: m.x1 + ox, y1: m.y1 + oy }, owner: t.id, kind: "mark" });
    const own = t.kind === "pc" || ownsToken(t);
    const rank = t.id === selectedId ? 3 : t.id === activeTokenId ? 2 : own ? 1 : 0;
    const hpLine = hp.kind === "label" ? hp.label : hp.kind === "bar" ? (hp.text ?? null) : null;
    const seat: Seat = {
      box,
      belowY: Math.max(oy + (marks ? marks.belowY : heightPx + sizes.gapPx), ring ? ring.y1 + sizes.gapPx : -Infinity),
      aboveY: oy + (marks ? marks.aboveY : -sizes.gapPx),
      sideTopY: marks ? oy + marks.sideTopY : undefined,
    };
    meta.set(t.id, { widthPx, seat, hpLine, image: !!t.image, number: badge, preview: label.number === undefined && label.preview !== undefined });
    out.set(t.id, { widthPx, heightPx, ...(ring ? { footPx: ring.y1 - oy } : {}), hp, marks, label: null, plate: null, numberBadge: null, notch: bloodiedNotch(state, widthPx, heightPx, sizes.ringPx) });
    // Under the marks' size only the acting creature and the viewer's own tokens try for a name.
    if (!big && rank < 2 && !ownsToken(t)) continue;
    // A token off the clear board has no plate, so a pan away from the selection leaves no name over other ground.
    const part = plated && t.id === selectedId && (!within || overlaps(box, within)) ? platePart(label, hpLine, sizes, boardRoom(boardPx, boardHeightPx)) : undefined;
    if (part) plate = t.id;
    labelInputs.push({
      id: t.id,
      ...seat,
      name: label.name,
      tag: label,
      hp: hpLine,
      alert: state === "Bloodied" || state === "Dying",
      rank,
      sides: rank >= 2,
      nameOnly: !big,
      style: labelStyle(sizes, widthPx, scale),
      ...part,
    });
  }
  const placed = placeLabels(labelInputs, [...pillRooms, ...obstacles], measureLabel, kept, within);
  for (const [id, p] of placed) {
    const m = meta.get(id)!;
    const text = out.get(id)!;
    if (p.lines.length > 0) text[id === plate ? "plate" : "label"] = linesAt(p, m.seat.box);
    text.numberBadge = badgeOf(m, p);
  }
  for (const [id, m] of meta) if (!placed.has(id)) out.get(id)!.numberBadge = badgeOf(m, undefined);
  return { out, meta, sizes, placed, pills: pillRooms, fixed: obstacles };
}

function badgeOf(m: { image: boolean; number: number | undefined; preview: boolean; widthPx: number }, label: PlacedLabel | undefined): TokenText["numberBadge"] {
  return showsNumberBadge(m, label) && m.number !== undefined ? { number: m.number, preview: m.preview } : null;
}
