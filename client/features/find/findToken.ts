import type { MemberId, RoomState, SceneId, Token } from "#shared/model.ts";
import { cameraAt, type Camera, type Insets, type Rect, type Size } from "../../lib/camera.ts";
import { toView, viewBox, type View, type ViewBox } from "../../lib/view.ts";
import { drawnAt, footprint, sceneGate } from "../../lib/scene.ts";
import { clearMiddle, readableCell, ruleZ, type Target } from "../../canvas/clearMap.ts";
import { liftIn, tokenBase, type BoardPick } from "../../canvas/boardPick.ts";
import type { FootprintToken } from "#shared/rules/footprint.ts";
import { sameScene } from "#shared/rules/floors.ts";
import { compareById } from "#shared/order.ts";
import type { RoomView } from "../../state/types.ts";
import { ownsToken } from "../tokens/access.ts";

/**
 * "Find my token" (features section 5), for a player in the top bar, the name
 * menu and the search: it brings their own token into view, for a phone
 * zoomed into the far corner of a big map or a player who lost track of which
 * token is theirs. Each press goes on to the next token they own on the
 * scene, so a player with a familiar or a summoned creature reaches each in
 * turn.
 */

/** Cells of room around a found token on each side: enough to see what stands next to it. */
export const FIND_ROOM_CELLS = 1;

const KIND_ORDER: Record<Token["kind"], number> = { pc: 0, npc: 1, monster: 1, object: 2 };

/** Player characters first, then other creatures, then objects, each by id. */
export function byFindOrder(a: Pick<Token, "id" | "kind">, b: Pick<Token, "id" | "kind">): number {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareById(a, b);
}

/**
 * The token a press finds: the next one this member owns on the scene after
 * the one found last, wrapping round, in `byFindOrder`. Ownership counts
 * through a character, as on the server.
 * With floors, the next one on any floor the player holds (D-261107-222),
 * and the caller shows the floor the token stands on. Null when they own
 * none there.
 */
export function nextOwnToken(input: {
  view: Pick<RoomState, "tokens" | "characters" | "scenes">;
  sceneId: SceneId;
  memberId: MemberId;
  lastId: string | null;
}): Token | null {
  const own = Object.values(input.view.tokens)
    .filter((t) => sameScene(input.view, t.sceneId, input.sceneId) && ownsToken(input.view, input.memberId, t))
    .sort(byFindOrder);
  if (own.length === 0) return null;
  const last = own.findIndex((t) => t.id === input.lastId);
  return own[(last + 1) % own.length] ?? null;
}

/**
 * Whether Find my token has one to go to now: the player owns a token on a
 * floor of the scene they look at, and the map draws that scene, without
 * which there is no camera to move. The name menu and the search offer it
 * only then. The top bar's button stays, and says what gets them a token.
 */
export function findable(state: Pick<RoomView, "view" | "sceneId" | "you">): boolean {
  const { view, sceneId, you } = state;
  if (!view || !sceneId || !you) return false;
  return sceneGate({ view, sceneId, role: you.role }).kind === "ready" && nextOwnToken({ view, sceneId, memberId: you.memberId, lastId: null }) !== null;
}

/** What the camera keeps in view for a found token: its drawn box (docs/design/design-v1-snap-off.md 6.2) with room around it. */
export function findRect(token: Pick<Token, "x" | "y" | "size" | "w" | "h" | "nudge">): Rect {
  return grownBy(tokenRect(token), FIND_ROOM_CELLS);
}

/** A token's drawn box, in cells. */
export function tokenRect(token: Pick<Token, "x" | "y" | "size" | "w" | "h" | "nudge">): Rect {
  const fp = footprint(token);
  const at = drawnAt(null, token);
  return { x: at.x, y: at.y, width: fp.w, height: fp.h };
}

/** A box with this many cells more on every side. */
export function grownBy(rect: Rect, cells: number): Rect {
  return { x: rect.x - cells, y: rect.y - cells, width: rect.width + cells * 2, height: rect.height + cells * 2 };
}

/** What a zoom reads of its target. */
export type Found = Pick<Target, "grown" | "middle" | "cell">;

/**
 * A rectangle as the board draws it, for the moves that frame one
 * (canvas/clearMap.ts): its box raised to the highest drawn ground in it,
 * as a fit's is, and its middle at `z` cells of height, a token's ring or
 * the ground under an outline row's box
 * (docs/design/design-v1-isometric-view.md 4.2).
 */
export function targetOn(pick: Pick<BoardPick, "view" | "heights">, rect: Rect, z: number): Found {
  const { view } = pick;
  const flat = view.kind === "topDown";
  const grown = viewBox(view, rect, flat ? 0 : liftIn(pick.heights, rect));
  return { grown, middle: toView(view, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, flat ? 0 : z), cell: cellWidth(view) };
}

/** How wide a cell draws at a scale of 1: a diamond's points in Isometric. */
function cellWidth(view: View): number {
  return viewBox(view, { x: 0, y: 0, width: 1, height: 1 }).width;
}

/**
 * A token as the board draws it now, for a move that keeps the zoom: its
 * drawn box, or in Isometric its ring's at the height it draws at, with a
 * cell of room round it. No room past the scene's edge, where nothing
 * stands to be seen: a fitted map would jump at a tap on any token by its
 * border.
 */
export function tokenTarget(pick: BoardPick, token: FootprintToken & Pick<Token, "nudge">, bounds: { w: number; h: number }): Target {
  const { view } = pick;
  const rect = tokenRect(token);
  const z = tokenBase(pick, token);
  const { x, y, width, height } = grownBy(rect, FIND_ROOM_CELLS);
  const x0 = Math.min(rect.x, Math.max(0, x));
  const y0 = Math.min(rect.y, Math.max(0, y));
  const x1 = Math.max(rect.x + rect.width, Math.min(bounds.w, x + width));
  const y1 = Math.max(rect.y + rect.height, Math.min(bounds.h, y + height));
  return {
    body: boxAt(view, rect, z),
    grown: boxAt(view, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, z),
    middle: toView(view, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, z),
    cell: cellWidth(view),
  };
}

/** The box a rectangle draws in at `z` cells of height. */
function boxAt(view: View, rect: Rect, z: number): ViewBox {
  const box = viewBox(view, rect);
  return { ...box, y: box.y + toView(view, { x: 0, y: 0 }, z).y };
}

/** The map a find frames in: the canvas, the part of it nothing covers that holds a size (canvas/clearMap.ts clearMap), and the interface size. */
export type FindMap = { viewport: Size; clearFor(shows: Size): Insets; ui: number };

/** Where a found target's middle draws on a board, in cells of height: what the fit makes room for, and what it then centers. */
export type FindMiddle = { fit(pick: BoardPick): number; at(pick: BoardPick): number };

/**
 * The camera that finds a target, its middle in the middle of the clear
 * map, on the board as it draws at the zoom `zoom` picks for it, rule Z
 * for a token (canvas/clearMap.ts ruleZ). That zoom decides whether heights
 * stand at all (the stand threshold, Low power's too) and how far a
 * standee's lift may rise, so the board is read again at it, built the way
 * the board builds it (BoardPick.at), and the zoom returned is always one fitted on a board
 * that stands as the board at that zoom does (ISO34-ASTRA-13, ASTRA-16):
 *
 * - a fit that lands where heights stand as they did keeps its zoom;
 * - one that lands where they stand otherwise fits again on that board,
 *   and keeps that zoom if heights there stand as on that board;
 * - else each side sends the fit to the other: no zoom where heights stand
 *   fits the target with them, so it shows flat, at the closest zoom flat
 *   ground both fits at and stays flat at, just under the threshold.
 *
 * The middle then centers on the board at that zoom, as a scene's fit
 * reads its lift again at the zoom it found (Stage.tsx fitScene).
 */
export function findOnBoard(map: { viewport: Size; clear: Insets }, rect: Rect, pick: BoardPick, middle: FindMiddle, zoom: (found: Found, board: BoardPick) => number): Camera {
  const fit = (board: BoardPick) => zoom(targetOn(board, rect, middle.fit(board)), board);
  const center = (scale: number) => {
    const shown = pick.at({ ...pick.camera, scale });
    return cameraAt(clearMiddle(map.viewport, map.clear), targetOn(shown, rect, middle.at(shown)).middle, scale);
  };
  const stands = (scale: number) => pick.at({ ...pick.camera, scale }).src?.stand;
  const first = fit(pick);
  if (stands(first) === pick.src?.stand) return center(first);
  const there = pick.at({ ...pick.camera, scale: first });
  const second = fit(there);
  if (stands(second) === there.src?.stand) return center(second);
  const flat = pick.src?.stand ? second : first;
  return center(Math.min(flat, pick.standScale - FLAT_MARGIN));
}

/** How far under the stand threshold a fit that must show flat ground zooms, so its heights surely lie flat. */
const FLAT_MARGIN = 1e-6;

/**
 * The camera that finds a token, its ring centered where it draws at the
 * zoom found, from the zoom the map has now. A standee's lift is capped by
 * the zoom (relief/standee.ts cappedBase), so the fit makes room for its
 * uncapped base, and its ring centers capped at the zoom found. Outline
 * rows for tokens share it.
 */
export function findTokenCamera(map: FindMap, pick: BoardPick, token: FootprintToken & Pick<Token, "nudge">): Camera {
  const middle = { fit: (board: BoardPick) => tokenBase({ ...board, canvasHeight: Infinity }, token), at: (board: BoardPick) => tokenBase(board, token) };
  // Whatever its size: rule Z goes out as far as a larger one needs.
  const { viewport, ui } = map;
  const clear = map.clearFor(readableCell(ui));
  return findOnBoard({ viewport, clear }, findRect(token), pick, middle, (found, board) =>
    ruleZ(viewport, clear, { ...found, body: boxAt(board.view, tokenRect(token), middle.fit(board)) }, pick.camera.scale, ui),
  );
}
