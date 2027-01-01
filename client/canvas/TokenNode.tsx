import type Konva from "konva";
import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { Arc, Circle, Ellipse, Group, Image as KImage, Line, Rect, Shape, Text } from "react-konva";
import { useStore } from "zustand";
import { liftInPlane, pressRects, type PressCell } from "./isoPlace.ts";
import type { Actor, Effect, GridShape } from "#shared/model.ts";
import { shownLife } from "#shared/rules/hp.ts";
import { boardSizes } from "../lib/boardScale.ts";
import { isAppleDevice } from "../lib/device.ts";
import { lineHeight, type LabelLine } from "../lib/boardText.ts";
import { drawnAt, footprint, hexFootprintOutline, rulesOutline, type ViewToken } from "../lib/scene.ts";
import { gridOfShape } from "#shared/rules/grid.ts";
import { boardTheme, theme } from "../lib/theme.ts";
import { BOARD_DISPOSITION_RING, cropSourceRect, DECOR_MIN_PX, effectChip, effectCount, type Chip } from "../lib/tokenView.ts";
import { useAccent } from "../state/accent.ts";
import { localDragSlot } from "../state/localDrags.ts";
import { useInitials } from "../state/labels.ts";
import { useScoped } from "../state/scope.ts";
import { addsToSelection } from "../state/selection.ts";
import { useAssets, useRoomView } from "../state/view.ts";
import { useChipIcon } from "./chipIcons.ts";
import { LABEL_FAMILY } from "./measureText.ts";
import { PLATE_STROKE, plateRect } from "./textBoxes.ts";
import { TokenShadow } from "./TokenShadow.tsx";
import { hostileInnerRing, numberBadgeWidth, screenRing, type InnerRing, type Notch, type TokenMarks } from "./tokenMarks.ts";
import { SHIELD_BOUNDS, SHIELD_PATH } from "../components/acBadge.ts";
import type { PlacedLines, TokenText } from "./useBoardText.ts";
import { useTokenImage } from "./useImage.ts";
import { isAssetImage } from "#shared/imageRef.ts";
import { glyphColor, glyphSide, iconPath2D, imageFace, useIconGlyph } from "../features/images/icons.ts";
import { COVER_INSET, pressBoxes, type CellBox } from "../features/attach/groups.ts";
import { groundGroups, type Turn } from "../lib/view.ts";
import { pitSweep } from "./relief/drawRelief.ts";
import { standeeParts, type ModelParts, type StandeeModel } from "./relief/standee.ts";
import { drawnCrop } from "../features/models/frames.ts";
import type { SheetImage } from "../features/models/sheets.ts";
import { useTreeShown } from "./relief/context.ts";
import { CAUGHT_RING } from "../features/areas/TemplateLayer.tsx";

/** How the canvas wants to hear about taps, menus, drags and the mouse over tokens. */
export type TokenInteraction = {
  /** The mouse over a token, or off it (null): a desktop shows that token's whole label. */
  hover(tokenId: string | null): void;
  /** `add` is Shift or Ctrl held (Cmd on a Mac, state/selection.ts addsToSelection): add the token to the selection or take it out. */
  select(tokenId: string, add: boolean): void;
  menu(tokenId: string): void;
  dragStart(node: Konva.Node, token: ViewToken): void;
  /** A drag reads the token as its start found it, never this node's later props, which another device may have moved (LP55-DRAG-1). */
  dragMove(node: Konva.Node): void;
  dragEnd(node: Konva.Node, token: ViewToken): void;
};

export const TokenInteractionContext = createContext<TokenInteraction | null>(null);

/**
 * A token on the isometric view's relief (docs/design/design-v1-isometric-view.md
 * 5.4): a standee, its art upright on its ring, or for a creature the stand
 * rule lays flat (5.2), only an invisible press area on its footprint, its
 * picture lying on the ground stage under the fog.
 */
export type IsoToken = {
  turn: Turn;
  /** Its drawn base and the drawn ground under its footprint, in cells (view.ts drawnBase). */
  base: number;
  ground: number;
  /** The base as it draws, in cells: `base`, or lower where the lift on screen is capped (standee.ts standeeShape). */
  drawn: number;
  /** The lift on screen was capped, so the stem shows a break (5.4). */
  capped: boolean;
  /** How far up its holder it rides, in view units: half the holder's art height. */
  rise: number;
  /** The share of its size its art draws at: COVER_INSET when it rides a holder it covers, else 1. */
  inset: number;
  /** The openings at 0 of the pit region it stands in, world polygons, that clip it (5.5). */
  pits: readonly (readonly { x: number; y: number }[])[];
  /** On the DM's device, a standee the players cannot see draws dimmed (5.4). */
  dim: boolean;
  pressOnly: boolean;
  /** A flat creature's press area, piece by piece on each cell's drawn ground (isoPlace.ts pressCells). Empty for a standee. */
  press: readonly PressCell[];
  /**
   * The colors of the rings of the areas standing as their real shapes that
   * catch it, drawn round its ring at its base rather than on the ground
   * (docs/design/design-v1-iso-area-shapes.md 4.4, D-261026-31). None by default.
   */
  rings?: readonly string[];
  /** The 3D model it stands as, by the layout's modelShown (features/models/shown.ts), or none for its picture. */
  model?: IsoModel | null;
};

/** A model a standee draws: its decoded sheet, the frame its turn and facing pick, and that frame's shape (relief/standee.ts). */
export type IsoModel = { image: SheetImage; frame: number; shape: StandeeModel };

const APPLE = isAppleDevice();

type DecorProps = {
  /** The token's marks, label and plate, laid out with every other token's (useBoardText.ts). */
  text: TokenText | undefined;
  /** Show a lock on a locked token whose lock this viewer would otherwise be able to drag past. */
  lockMark: boolean;
};

/**
 * One token (design sections 11.4 and 14.2). The body is drawn in world
 * cells, so it grows with the zoom. Its ring, chips, badge, HP bar and
 * label are sized for the zoom by lib/boardScale.ts and drawn in screen
 * pixels inside groups scaled by the inverse of the camera zoom.
 *
 * Those decorations normally come from TokenDecor in a pass above every
 * token and the fog (Stage.tsx). A token this device is dragging draws its
 * own instead (`decor`), so they travel with it.
 *
 * A carried token that covers its holder's whole footprint draws `inset`,
 * at COVER_INSET of its size about its middle, so the mount's edge and
 * ring show around the rider (docs/design/design-v1-attach.md 4.4). A tap on the
 * mount's edge then reaches the mount.
 *
 * A carried token smaller than its holder leaves the holder's middle to it
 * (`holes`, groups.ts holderMiddles, reviews LP12-AT-3 and FU20A-ASTRA-5),
 * and the middle of every holder below that carries it: only the rest of
 * its footprint, or of its inset face, takes a press, so a press in a
 * holder's middle reaches the holder under it, and a phone can drag a
 * Medium creature that carries a lamp, an owl and a chest, a gem in the
 * lamp too. Everywhere else a press hits the topmost token.
 */
export const TokenNode = memo(function TokenNode(props: DecorProps & {
  token: ViewToken;
  scale: number;
  selected: boolean;
  active: boolean;
  draggable: boolean;
  decor: boolean;
  inset?: boolean;
  holes?: readonly CellBox[] | null;
  /** On the isometric view's relief: a standee or a press area. Absent in Top-down and on the ground stage. */
  iso?: IsoToken | null;
  /**
   * Draw the dashed outline of the box the rules count a nudged token in
   * (docs/design/design-v1-snap-off.md section 4): Stage asks while it is
   * selected, dragged, measured or under an area preview. Nothing draws
   * for a token with no nudge.
   */
  rulesOutline?: boolean;
}) {
  const { token, scale, selected, active, draggable, holes } = props;
  const iso = props.iso ?? null;
  const interaction = useContext(TokenInteractionContext);
  const character = useRoomView((s) => ("ref" in token.actor ? s.floorView?.characters[token.actor.ref] : undefined));
  const actor: Partial<Actor> | undefined = "inline" in token.actor ? token.actor.inline : character?.actor;
  const fp = footprint(token);
  const face = useInitials(token);
  const gridShape = useRoomView((s) => s.floorView?.scenes[token.sceneId]?.gridShape);
  const hexes = useSelectedHexes(gridShape, token, selected);
  // The node sits where the token is drawn, its stored spot moved by its nudge (snap-off 6.2), so its picture, decor and hit area move together.
  const at = drawnAt(gridOfShape(gridShape), token);
  const rules = useRulesOutline(props.rulesOutline === true, gridShape, token);
  const ground = iso ? liftInPlane(iso.turn, iso.ground) : null;
  const dim = iso?.dim ? theme.relief.hiddenOpacity : token.visibility === "dm" ? 0.5 : 1;
  /*
   * A drag moves the node by hand, and a drop puts it where the plan lands
   * it (Stage.tsx landDrop). react-konva then sets only the coordinates
   * whose props changed, so where the move lands elsewhere on one axis
   * alone, as the DM's own copy stops a walk at a pit on the row it
   * started on, the other kept the drop's value and the picture stood
   * apart from its badges. Each new place sets both.
   */
  const groupRef = useRef<Konva.Group>(null);
  useLayoutEffect(() => {
    const node = groupRef.current;
    if (!node || node.isDragging() || (node.x() === at.x && node.y() === at.y)) return;
    node.position({ x: at.x, y: at.y });
    node.getLayer()?.batchDraw();
  }, [at.x, at.y]);

  return (
    <>
      <Group
        ref={groupRef}
        id={token.id}
        name="token"
        x={at.x}
        y={at.y}
        draggable={draggable}
        opacity={dim}
        clipFunc={iso && iso.pits.length > 0 ? (ctx) => clipToOpenings(ctx, iso, token) : undefined}
        onPointerClick={(e) => interaction?.select(token.id, addsToSelection(e.evt, APPLE))}
        onMouseEnter={() => interaction?.hover(token.id)}
        onMouseLeave={() => interaction?.hover(null)}
        onContextMenu={(e) => {
          e.evt.preventDefault();
          interaction?.menu(token.id);
        }}
        onDragStart={(e) => interaction?.dragStart(e.target, token)}
        onDragMove={(e) => interaction?.dragMove(e.target)}
        onDragEnd={(e) => interaction?.dragEnd(e.target, token)}
      >
        {iso ? (
          iso.pressOnly ? (
            // Each piece where the ground stage lays that part of its picture, and its decor on the highest drawn ground under it (5.2).
            <>
              <FootprintPress rects={pressRects(iso.turn, iso.press)} />
              <Group {...liftInPlane(iso.turn, iso.ground)}>
                {props.decor ? <DecorParts token={token} effects={actor?.effects ?? []} scale={scale} text={props.text} lockMark={props.lockMark} part="all" dim={dim} /> : null}
              </Group>
            </>
          ) : (
            <Standee
              token={token}
              actor={actor}
              w={fp.w}
              h={fp.h}
              scale={scale}
              face={face}
              active={active}
              selected={selected}
              hexes={hexes}
              iso={iso}
              decor={props.decor ? <DecorParts token={token} effects={actor?.effects ?? []} scale={scale} text={props.text} lockMark={props.lockMark} part="all" dim={dim} /> : null}
            />
          )
        ) : props.inset ? (
          <>
            <Group x={(fp.w * (1 - COVER_INSET)) / 2} y={(fp.h * (1 - COVER_INSET)) / 2} scaleX={COVER_INSET} scaleY={COVER_INSET} listening={!holes}>
              <TokenFace token={token} actor={actor} w={fp.w} h={fp.h} scale={scale * COVER_INSET} face={face} active={active} selected={selected} />
            </Group>
            {holes ? <PressArea w={fp.w} h={fp.h} inset holes={holes} /> : null}
          </>
        ) : holes ? (
          <>
            <Group listening={false}>
              <TokenFace token={token} actor={actor} w={fp.w} h={fp.h} scale={scale} face={face} active={active} selected={selected} hexes={hexes} />
            </Group>
            <PressArea w={fp.w} h={fp.h} inset={false} holes={holes} />
          </>
        ) : (
          <TokenFace token={token} actor={actor} w={fp.w} h={fp.h} scale={scale} face={face} active={active} selected={selected} hexes={hexes} />
        )}
        {props.decor && !iso ? <DecorParts token={token} effects={actor?.effects ?? []} scale={scale} text={props.text} lockMark={props.lockMark} part="all" dim={dim} /> : null}
      </Group>
      {/* Beside the node, never in it: a drag moves the node with the pointer, and the outline stays on the box the rules count (SNAPBUILD-ASTRA-03). */}
      {rules ? <RulesOutline tokenId={token.id} box={rules} scale={scale} ground={ground} /> : null}
    </>
  );
});

/**
 * The rules box of a nudged token on the board, when asked for (scene.ts
 * rulesOutline). While this device drags it, the box the drop would land
 * it in, which the drag writes as its landing changes (state/localDrags.ts):
 * a lone drag's planned landing, squeezed where it squeezes and half a cell
 * off the grid there (SNAPBUILD-ASTRA-04). So it re-renders per box
 * crossed, not per frame.
 */
function useRulesOutline(shown: boolean, gridShape: GridShape | undefined, token: ViewToken): { x: number; y: number; w: number; h: number } | null {
  const { x, y, size, w, h, squeeze, nudge } = token;
  const nx = nudge?.x;
  const ny = nudge?.y;
  const read = shown && nx !== undefined;
  // In a hidden tree (relief/context.ts) a drag's box is never read.
  const tree = useTreeShown();
  const spot = useStore(useScoped(localDragSlot), (s) => (read && tree ? s.spots[token.id] : undefined));
  const sx = spot?.x;
  const sy = spot?.y;
  const sq = spot?.squeeze;
  return useMemo(() => {
    if (!shown || nx === undefined || ny === undefined) return null;
    const live = sx !== undefined && sy !== undefined ? { x: sx, y: sy, ...(sq === undefined ? {} : { squeeze: sq }) } : undefined;
    return rulesOutline(gridOfShape(gridShape), { x, y, size, w, h, squeeze, nudge: { x: nx, y: ny } }, live);
  }, [shown, gridShape, x, y, size, w, h, squeeze, nx, ny, sx, sy, sq]);
}

/** The Konva id of a token's rules outline, beside its node. */
export function rulesOutlineId(tokenId: string): string {
  return `${tokenId}-rules`;
}

/**
 * The dashed box the rules count a nudged token in, in the selection's
 * color, as dashed and as wide as the selection's ring. In the isometric
 * view it lies on the drawn ground under the token (`ground`, the lift in
 * the ground plane), never on the standee's raised base.
 */
function RulesOutline(props: { tokenId: string; box: { x: number; y: number; w: number; h: number }; scale: number; ground: { x: number; y: number } | null }) {
  const { accent } = useAccent();
  const { box, scale } = props;
  const k = boardSizes(scale).ringPx / 3;
  return (
    <Rect
      id={rulesOutlineId(props.tokenId)}
      name="rulesOutline"
      x={box.x + (props.ground?.x ?? 0)}
      y={box.y + (props.ground?.y ?? 0)}
      width={box.w}
      height={box.h}
      stroke={accent}
      strokeWidth={Math.max(2, 2 * k)}
      strokeScaleEnabled={false}
      dash={[(6 * Math.max(1, k)) / scale, (4 * Math.max(1, k)) / scale]}
      listening={false}
      perfectDrawEnabled={false}
    />
  );
}

/** A flat creature's press area on the isometric relief: its footprint, on the hit canvas alone, over its picture on the ground stage below (5.2). */
function FootprintPress(props: { rects: readonly { x: number; y: number; w: number; h: number }[] }) {
  return (
    <Shape
      sceneFunc={() => {}}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        for (const r of props.rects) ctx.rect(r.x, r.y, r.w, r.h);
        ctx.fillStrokeShape(shape);
      }}
    />
  );
}

/**
 * Clips a standee in a pit to the openings of its pit region swept up past
 * the canvas's top, so the near rim hides what is below it (5.5). Drawn in
 * view units: the clip undoes the ground's turn and squash, then restores
 * the transform, so the path stays and Konva's own transform is untouched.
 * The openings go in unclosed, as the clip closes each: Chrome's closePath
 * costs as much as the path already holds, the square of a wide pit's
 * openings closed one by one (D-261109-051).
 */
export function clipToOpenings(ctx: Pick<Konva.Context, "save" | "translate" | "rotate" | "scale" | "beginPath" | "moveTo" | "lineTo" | "restore">, iso: Pick<IsoToken, "turn" | "pits">, at: { x: number; y: number }): void {
  const g = groundGroups(iso.turn);
  ctx.save();
  ctx.translate(-at.x, -at.y);
  ctx.rotate((g.upright.rotation * Math.PI) / 180);
  ctx.scale(1, g.upright.scaleY);
  ctx.beginPath();
  for (const poly of iso.pits) {
    const pts = pitSweep(iso.turn, poly);
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
  ctx.restore();
}

/**
 * A standee (5.4): the token's art upright, never turned by its rotation,
 * on its ring, the footprint's ellipse at the base filled 25% black. The
 * art is its picture, its bottom middle on the footprint's center at its
 * base, or the 3D model the layout found it standing as (`iso.model`,
 * docs/design/design-v1-token-models.md 6), its sheet's frame hung from its
 * anchor there, which takes a press only on the frame's drawn box. A base
 * above the drawn ground casts a shadow there, joined to the ring by a
 * stem. A turned token shows a short tick on its ring toward its facing,
 * and a model turns with it, one frame each 45 degrees. The node itself
 * stays at the token's world x and y inside the ground group, so a drag
 * reads world cells as it does in Top-down. A standee this device drags
 * carries its own decor (`decor`), upright on the box the overlay lays it
 * out on (standee.ts frame), so it travels with the standee in the drag
 * layer.
 */
function Standee(props: { token: ViewToken; actor: Partial<Actor> | undefined; w: number; h: number; scale: number; face: Face; active: boolean; selected: boolean; hexes: SelectedHexes | null; iso: IsoToken; decor?: ReactNode }) {
  const { token, w, h, scale, iso } = props;
  const model = iso.model ?? null;
  // Drawn from the capped base and the model the layout read, so the art is where it culls, decorates and casts silhouettes.
  const parts = standeeParts(iso.turn, iso.drawn, iso.ground, { w, h }, iso, model?.shape ?? null);
  const upright = groundGroups(iso.turn).upright;
  const ringPx = boardSizes(scale).ringPx;
  const ring = BOARD_DISPOSITION_RING[token.disposition] ?? boardTheme.color.neutral;
  // A picture's disc carries its own second ring (TokenBody). A model has no disc, so its base does.
  const inner = model ? hostileInnerRing(token.disposition, w * scale, h * scale, ringPx) : null;
  const turnedBy = Number.isFinite(token.rotation) ? token.rotation : 0;
  const facing = (turnedBy * Math.PI) / 180;
  return (
    <>
      {parts.shadow ? <Ellipse x={w / 2 + parts.shadow.x} y={h / 2 + parts.shadow.y} radiusX={w / 2} radiusY={h / 2} fill={theme.relief.shadow} listening={false} /> : null}
      <Group x={parts.base.x} y={parts.base.y}>
        <Ellipse name="standeeRing" x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2} fill={theme.relief.ring} stroke={ring} strokeWidth={ringPx} strokeScaleEnabled={false} />
        {inner ? <EnemyRings x={w / 2} y={h / 2} ring={inner} color={ring} scale={scale} radiusX={w / 2} radiusY={h / 2} /> : null}
        {turnedBy !== 0 ? (
          <Line
            points={[w / 2 + (Math.sin(facing) * w) / 2, h / 2 - (Math.cos(facing) * h) / 2, w / 2 + Math.sin(facing) * (w / 2 + 0.18), h / 2 - Math.cos(facing) * (h / 2 + 0.18)]}
            stroke={ring}
            strokeWidth={Math.max(2, ringPx)}
            strokeScaleEnabled={false}
            lineCap="round"
            listening={false}
          />
        ) : null}
        {iso.rings?.map((color, i) => <CaughtRing key={i} w={w} h={h} scale={scale} color={color} />)}
        {props.active ? <Outline w={w} h={h} scale={scale} gapPx={7} color={boardTheme.color.accentSoft} widthPx={3} /> : null}
        {props.selected ? <SelectedOutline w={w} h={h} scale={scale} hexes={props.hexes} /> : null}
        <Group x={w / 2} y={h / 2} rotation={upright.rotation} scaleY={upright.scaleY}>
          {parts.stem > 0 ? <Line points={[0, 0, 0, parts.stem]} stroke={theme.relief.stem} strokeWidth={1} strokeScaleEnabled={false} dash={iso.capped ? [6 / scale, 4 / scale] : undefined} listening={false} /> : null}
          <Group x={parts.art.x} y={parts.art.y} scaleX={parts.art.scale} scaleY={parts.art.scale}>
            {model && parts.model ? <ModelArt model={model} parts={parts.model} /> : <TokenBody token={token} actor={props.actor} w={w} h={h} scale={scale * parts.art.scale} face={props.face} upright />}
          </Group>
          {props.decor ? (
            <Group x={parts.decor.x} y={parts.decor.y} listening={false}>
              {props.decor}
            </Group>
          ) : null}
        </Group>
      </Group>
    </>
  );
}

/**
 * A model's frame in one image draw with no clip: only the frame's drawn
 * box, cropped from its sheet, since the rest of the frame is clear. A
 * frame's whole square is up to 16 times a footprint, and painting its clear
 * part made a pan dearer than with pictures. Presses go through Konva's hit
 * canvas, and the image's own hit is its box, so a tap on the frame's clear
 * corner reaches the creature behind (D-261127-379).
 */
function ModelArt(props: { model: IsoModel; parts: ModelParts }) {
  const { image, frame, shape } = props.model;
  const { drawn } = props.parts;
  const crop = useMemo(() => drawnCrop(frame, shape.box, image), [frame, shape.box, image]);
  return <KImage name="standeeModel" image={image} x={drawn.x} y={drawn.y} width={drawn.w} height={drawn.h} crop={crop} perfectDrawEnabled={false} />;
}

/**
 * A caught creature's ring at its standee's base: Top-down's ring round its
 * footprint (areas/draw.tsx TokenRing, CAUGHT_RING's width and gap) as an
 * ellipse round the standee's own ring, on the ground plane at its base.
 */
function CaughtRing(props: { w: number; h: number; scale: number; color: string }) {
  const { w, h, scale } = props;
  // A ring's screen sizes grow with the token's own ring, as Top-down's do (areas/draw.tsx).
  const k = boardSizes(scale).ringPx / 3;
  const gap = (CAUGHT_RING.gapPx * k) / scale;
  return <Ellipse name="caughtRing" x={w / 2} y={h / 2} radiusX={w / 2 + gap} radiusY={h / 2 + gap} stroke={props.color} strokeWidth={CAUGHT_RING.widthPx * k} strokeScaleEnabled={false} listening={false} perfectDrawEnabled={false} />;
}

/** Where a carried token takes a press: the part of it that draws less its holders' middles (`holes`, groups.ts pressBoxes), drawn on the hit canvas alone. */
function PressArea(props: { w: number; h: number; inset: boolean; holes: readonly CellBox[] }) {
  const boxes = useMemo(() => pressBoxes(props.w, props.h, props.inset, props.holes), [props.w, props.h, props.inset, props.holes]);
  return (
    <Shape
      sceneFunc={() => {}}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        for (const b of boxes) ctx.rect(b.x, b.y, b.w, b.h);
        ctx.fillStrokeShape(shape);
      }}
    />
  );
}

/** The token's own picture: its shadow, its body and the rings that mark it active or selected. */
function TokenFace(props: { token: ViewToken; actor: Partial<Actor> | undefined; w: number; h: number; scale: number; face: Face; active: boolean; selected: boolean; hexes?: SelectedHexes | null }) {
  const { token, actor, w, h, scale, face } = props;
  return (
    <>
      <TokenShadow token={token} w={w} h={h} />
      <TokenBody token={token} actor={actor} w={w} h={h} scale={scale} face={face} />
      {props.active ? <Outline w={w} h={h} scale={scale} gapPx={7} color={boardTheme.color.accentSoft} widthPx={3} /> : null}
      {props.selected ? <SelectedOutline w={w} h={h} scale={scale} hexes={props.hexes ?? null} /> : null}
    </>
  );
}

/**
 * A token's marks, label or plate, in a pass of their own above every
 * token body and the fog (Stage.tsx). Drawn inside each token, a label
 * hung under a token in the row above would hide under the token below it,
 * and a label beside the fog edge would be cut by the fog. Every token a
 * player's view holds is at least partly in sight (design 13.4), so its
 * name over the fog shows nothing new. Marks, labels and plates are
 * separate passes, so a plate draws over every label and mark.
 */
export const TokenDecor = memo(function TokenDecor(props: DecorProps & {
  token: ViewToken;
  scale: number;
  part: "marks" | "label" | "plate";
  /** Where its box's top left sits, when not at the token's own corner: the isometric view lays decor out on the standee's art box (5.4). */
  atX?: number;
  atY?: number;
}) {
  const { token } = props;
  const character = useRoomView((s) => ("ref" in token.actor ? s.floorView?.characters[token.actor.ref] : undefined));
  const effects = ("inline" in token.actor ? token.actor.inline.effects : character?.actor.effects) ?? NO_EFFECTS;
  const gridShape = useRoomView((s) => s.floorView?.scenes[token.sceneId]?.gridShape);
  // On its token's drawn spot (snap-off 6.2), as useBoardText laid it out.
  const at = drawnAt(gridOfShape(gridShape), token);
  return (
    // A hidden token's plate stays solid, since what it covers would show through its words. Its body is dim, which says it is hidden.
    <Group x={props.atX ?? at.x} y={props.atY ?? at.y} opacity={token.visibility === "dm" && props.part !== "plate" ? 0.5 : 1} listening={false}>
      <DecorParts {...props} effects={effects} />
    </Group>
  );
});

const NO_EFFECTS: readonly Effect[] = [];

function DecorParts(props: DecorProps & {
  token: ViewToken;
  effects: readonly Effect[];
  scale: number;
  part: "marks" | "label" | "plate" | "all";
  /** The opacity of the node this draws in, which a plate undoes: it stays solid over what it covers. */
  dim?: number;
}) {
  const { token, scale, part, text } = props;
  if (!text) return null;
  const marks = part === "marks" || part === "all";
  const label = part === "label" || part === "all";
  const plate = part === "plate" || part === "all";
  const sizes = boardSizes(scale);
  return (
    <Group scaleX={1 / scale} scaleY={1 / scale}>
      {marks && text.marks ? <TopDecor effects={props.effects} marks={text.marks} /> : null}
      {marks && text.notch ? <BloodiedNotch notch={text.notch} /> : null}
      {marks && text.numberBadge ? <NumberBadge widthPx={text.widthPx} heightPx={text.heightPx} number={text.numberBadge.number} preview={text.numberBadge.preview} px={sizes.numberPx} /> : null}
      {marks && text.marks?.lock && props.lockMark && token.locked ? <LockMark place={text.marks.lock} /> : null}
      {marks && text.marks?.ac ? <AcMark ac={text.marks.ac} /> : null}
      {marks && text.marks?.bar && text.hp.kind === "bar" ? <HpBar box={text.marks.bar} fraction={text.hp.fraction} /> : null}
      {label && text.label && !text.plate ? <Lines block={text.label} /> : null}
      {plate && text.plate ? (
        // Konva multiplies opacities down the tree.
        <Group opacity={1 / (props.dim ?? 1)}>
          <Lines block={text.plate} plate />
        </Group>
      ) : null}
    </Group>
  );
}

/** A padlock at the bottom left, in its corner or above the AC shield (tokenMarks.ts), so a locked token says why a drag does nothing. Named for the e2e. */
function LockMark(props: { place: { x: number; y: number; size: number } }) {
  const { x, y, size } = props.place;
  const k = size / 18;
  return (
    <Group name="lock-mark" x={x + 9 * k} y={y + 9 * k} scaleX={k} scaleY={k}>
      <Rect x={-9} y={-9} width={18} height={18} cornerRadius={9} fill={boardTheme.color.surfaceRaised} stroke={boardTheme.color.accentSoft} strokeWidth={1} />
      <Arc x={0} y={-1} innerRadius={2} outerRadius={3.6} angle={180} rotation={180} fill={boardTheme.color.accentSoft} />
      <Rect x={-4.5} y={-1} width={9} height={6.5} cornerRadius={1.5} fill={boardTheme.color.accentSoft} />
    </Group>
  );
}

let shieldPath: Path2D | null = null;

/**
 * The creature's AC on the party bar's shield (docs/design/design-v1-token-panel.md
 * 3.9), in the token's bottom left corner as the number badge sits in the
 * bottom right, filled and outlined as that badge is. Named for the e2e.
 */
function AcMark(props: { ac: NonNullable<TokenMarks["ac"]> }) {
  const { ac } = props;
  // The outline stretched to fill the badge's box, as the page's AcBadge draws it.
  const sx = ac.width / SHIELD_BOUNDS.width;
  const sy = ac.height / SHIELD_BOUNDS.height;
  return (
    <Group name="ac-badge" x={ac.x} y={ac.y}>
      {/* A plain Shape over the outline's Path2D, as IconGlyph draws, so the board needs no Konva Path and its SVG parser (konvaSetup.ts). */}
      <Shape
        width={ac.width}
        height={ac.height}
        sceneFunc={(ctx) => {
          shieldPath ??= new Path2D(SHIELD_PATH);
          ctx.save();
          ctx.scale(sx, sy);
          ctx.translate(-SHIELD_BOUNDS.x, -SHIELD_BOUNDS.y);
          ctx.setAttr("fillStyle", boardTheme.color.surfaceRaised);
          ctx.fill(shieldPath);
          ctx.setAttr("strokeStyle", boardTheme.color.text);
          ctx.setAttr("lineWidth", 2 / (sx + sy));
          ctx.stroke(shieldPath);
          ctx.restore();
        }}
      />
      {/* In the top 85%, where the shield is widest, so the number never reaches its point. */}
      <Text text={ac.text} width={ac.width} height={ac.height * 0.85} align="center" verticalAlign="middle" fontSize={ac.textPx} fontFamily={LABEL_FAMILY} fontStyle="700" fill={boardTheme.color.text} />
    </Group>
  );
}

/**
 * A Bloodied creature's mark (tokenMarks.ts): an amber notch cut into the
 * right of its ring, outlined in black, so it is a shape as well as a color
 * and reads without color vision. It sits at the ring's side because the
 * top and bottom edges belong to chips, the chips of the token below
 * included, and the corners to the badges.
 */
function BloodiedNotch(props: { notch: Notch }) {
  return <Line points={props.notch.points} closed fill={boardTheme.color.warning} stroke={boardTheme.color.textHalo} strokeWidth={props.notch.strokeWidth} lineJoin="round" />;
}

/**
 * A numbered picture token's number, in its bottom right corner, when its
 * name has given way. A DM's preview is outlined instead of filled, in the
 * same box, its number haloed so it reads over the picture (D-261110-303).
 * Named for the e2e.
 */
function NumberBadge(props: { widthPx: number; heightPx: number; number: number; preview: boolean; px: number }) {
  const text = String(props.number);
  const d = Math.ceil(props.px + 6);
  const width = numberBadgeWidth(props.number, props.px);
  const x = props.widthPx - width;
  const y = props.heightPx - d;
  return (
    <Group name={props.preview ? "number-badge-preview" : "number-badge"} x={x} y={y}>
      <Rect width={width} height={d} cornerRadius={d / 2} fill={props.preview ? undefined : boardTheme.color.surfaceRaised} stroke={boardTheme.color.text} strokeWidth={1} dash={props.preview ? [3, 2] : undefined} />
      <Text
        text={text}
        width={width}
        height={d}
        align="center"
        verticalAlign="middle"
        fontSize={props.px}
        fontFamily={LABEL_FAMILY}
        fontStyle="700"
        fill={boardTheme.color.text}
        stroke={props.preview ? boardTheme.color.textHalo : undefined}
        strokeWidth={props.preview ? 3 : 0}
        fillAfterStrokeEnabled={props.preview}
      />
    </Group>
  );
}

function HpBar(props: { box: { x0: number; y0: number; x1: number; y1: number }; fraction: number }) {
  const width = props.box.x1 - props.box.x0;
  const height = props.box.y1 - props.box.y0;
  return (
    <Group x={props.box.x0} y={props.box.y0}>
      <Rect width={width} height={height} cornerRadius={height / 2} fill="rgba(0, 0, 0, 0.7)" />
      <Rect width={width * props.fraction} height={height} cornerRadius={height / 2} fill={barColor(props.fraction)} />
    </Group>
  );
}

/**
 * Another member's drag of a token (design section 7.6): a translucent copy
 * at the preview point, ringed in the dragger's color. The token itself
 * stays where the server last put it until the drop commits.
 */
export const TokenGhost = memo(function TokenGhost(props: {
  token: ViewToken;
  x: number;
  y: number;
  scale: number;
  color: string;
  /** In the isometric view's ground group: a standing ghost, or a flat one clipped to the revealed sub-cells of its box (`clip`, in cells). */
  iso?: IsoToken | null;
  clip?: readonly { x: number; y: number; w: number; h: number }[] | null;
}) {
  const { token, x, y, scale, color } = props;
  const character = useRoomView((s) => ("ref" in token.actor ? s.floorView?.characters[token.actor.ref] : undefined));
  const actor: Partial<Actor> | undefined = "inline" in token.actor ? token.actor.inline : character?.actor;
  const fp = footprint(token);
  const face = useInitials(token);
  const clip = props.clip;
  if (props.iso) {
    return (
      <Group x={x} y={y} opacity={theme.relief.ghostOpacity} listening={false}>
        <Standee token={token} actor={actor} w={fp.w} h={fp.h} scale={scale} face={face} active={false} selected={false} hexes={null} iso={props.iso} />
      </Group>
    );
  }
  return (
    <Group
      x={x}
      y={y}
      opacity={0.6}
      listening={false}
      clipFunc={
        clip
          ? (ctx) => {
              ctx.beginPath();
              for (const r of clip) ctx.rect(r.x - x, r.y - y, r.w, r.h);
            }
          : undefined
      }
    >
      <TokenShadow token={token} w={fp.w} h={fp.h} at={{ x, y }} />
      <TokenBody token={token} actor={actor} w={fp.w} h={fp.h} scale={scale} face={face} />
      <Outline w={fp.w} h={fp.h} scale={scale} gapPx={3} color={color} widthPx={3} />
    </Group>
  );
});

function TokenBody(props: {
  token: ViewToken;
  actor: Partial<Actor> | undefined;
  w: number;
  h: number;
  scale: number;
  face: Face;
  /** A standee's art, which its rotation never turns (ISO-D4): a turned figure reads as a fallen one. */
  upright?: boolean;
}) {
  const { token, actor, w, h, scale, face } = props;
  const assets = useAssets();
  const upload = token.image && isAssetImage(token.image) ? token.image : undefined;
  // A shipped icon is a disk of its color with the glyph on it, initials until its file arrives (docs/design/design-v1-dm-tools.md 3.12).
  const icon = token.image && !isAssetImage(token.image) ? token.image : undefined;
  const glyph = useIconGlyph(icon?.icon ?? null);
  const url = upload ? assets.url(upload.assetId, "full") : null;
  const image = useTokenImage(url);
  const square = token.kind === "object";
  const drawn = imageFace(token.image, image !== null, glyph) !== "initials";
  const crop = useMemo(() => (image ? cropSourceRect(image, upload?.crop, w / h) : undefined), [image, upload?.crop, w, h]);
  // No HP rule kills an object, so the map draws no dead or dying mark on one, and an HP-less creature shows no life it
  // stores underneath (docs/design/design-v1-combat-flow.md 3.6.6).
  const life = token.kind === "object" ? undefined : shownLife(actor, token);
  const ring = BOARD_DISPOSITION_RING[token.disposition] ?? boardTheme.color.neutral;
  const ringPx = boardSizes(scale).ringPx;
  const inner = hostileInnerRing(token.disposition, w * scale, h * scale, ringPx);
  return (
    <Group x={w / 2} y={h / 2} rotation={props.upright || !Number.isFinite(token.rotation) ? 0 : token.rotation}>
      <Group
        clipFunc={(ctx) => {
          if (square) ctx.rect(-w / 2, -h / 2, w, h);
          else ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        }}
      >
        {image ? (
          <KImage image={image} x={-w / 2} y={-h / 2} width={w} height={h} crop={crop} />
        ) : (
          <Rect x={-w / 2} y={-h / 2} width={w} height={h} fill={icon ? icon.color : boardTheme.color.surfaceRaised} />
        )}
        {icon && glyph.status === "ready" ? (
          <IconGlyph iconKey={icon.icon} d={glyph.d} side={glyphSide(w, h, square ? "square" : "circle")} color={glyphColor(icon.color)} />
        ) : null}
        {life === "dead" || life === "dying" || life === "stable" ? (
          <Rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            fill={life === "dead" ? "rgba(0, 0, 0, 0.55)" : "rgba(120, 0, 0, 0.35)"}
          />
        ) : null}
      </Group>
      {inner ? <EnemyRings ring={inner} color={ring} scale={scale} radiusX={w / 2} radiusY={h / 2} square={square} firstPx={ringPx} /> : null}
      {!drawn && w * scale >= DECOR_MIN_PX ? (
        <Group scaleX={1 / scale} scaleY={1 / scale} listening={false}>
          {/* A DM's preview is drawn hollow in the same box, so "G3" never reads as a number the table gave (D-261110-303). */}
          <Text
            text={face.text}
            x={(-w * scale) / 2}
            y={(-h * scale) / 2}
            width={w * scale}
            height={h * scale}
            align="center"
            verticalAlign="middle"
            fontSize={Math.max(9, Math.min(w, h) * scale * 0.38)}
            fontFamily={LABEL_FAMILY}
            fontStyle="600"
            fill={icon ? glyphColor(icon.color) : boardTheme.color.text}
            fillEnabled={!face.preview}
            stroke={face.preview ? (icon ? glyphColor(icon.color) : boardTheme.color.text) : undefined}
            strokeWidth={face.preview ? 1 : 0}
          />
        </Group>
      ) : null}
      {life === "dead" ? (
        <Line
          points={[-w * 0.3, -h * 0.3, w * 0.3, h * 0.3, 0, 0, w * 0.3, -h * 0.3, -w * 0.3, h * 0.3]}
          stroke={boardTheme.color.danger}
          strokeWidth={Math.max(3, ringPx)}
          strokeScaleEnabled={false}
          listening={false}
        />
      ) : null}
      {inner ? null : square ? (
        <Rect x={-w / 2} y={-h / 2} width={w} height={h} stroke={ring} strokeWidth={ringPx} strokeScaleEnabled={false} />
      ) : (
        <Ellipse radiusX={w / 2} radiusY={h / 2} stroke={ring} strokeWidth={ringPx} strokeScaleEnabled={false} />
      )}
    </Group>
  );
}

/**
 * A hostile creature's second ring over its black band (tokenMarks.ts
 * hostileInnerRing), about the middle of the ring it sits inside. With
 * `firstPx`, that ring's width, the shape draws the first ring too and takes
 * its press, so 200 enemies cost the nodes they did with one ring and no
 * more time to draw than noise. All of it is stroked in the canvas's own
 * pixels, as the first ring is on any other token, so it is as wide at the
 * front as at the sides on a creature lying flat in Isometric. Named for
 * the e2e.
 */
function EnemyRings(props: { x?: number; y?: number; ring: InnerRing; color: string; scale: number; radiusX: number; radiusY: number; square?: boolean; firstPx?: number }) {
  const { ring, color, scale, radiusX, radiusY, firstPx } = props;
  const square = props.square === true;
  // As far as the first ring's stroke reaches past its middle, in cells.
  const reach = (firstPx ?? 0) / 2 / scale;
  return (
    <Shape
      name="hostileRing"
      x={props.x}
      y={props.y}
      listening={firstPx !== undefined}
      perfectDrawEnabled={false}
      selfRectFunc={() => ({ x: -radiusX - reach, y: -radiusY - reach, width: 2 * (radiusX + reach), height: 2 * (radiusY + reach) })}
      hitFunc={(ctx, shape) => {
        ctx.beginPath();
        if (square) ctx.rect(-radiusX - reach, -radiusY - reach, 2 * (radiusX + reach), 2 * (radiusY + reach));
        else ctx.ellipse(0, 0, radiusX + reach, radiusY + reach, 0, 0, Math.PI * 2);
        ctx.fillStrokeShape(shape);
      }}
      sceneFunc={(ctx) => {
        const g = ctx._context;
        const ratio = ctx.getCanvas().getPixelRatio();
        const t = g.getTransform();
        const path = (inPx: number) => {
          const r = screenRing(t, radiusX, radiusY, square, inPx * ratio);
          g.beginPath();
          if ("corners" in r) {
            for (const [x, y] of r.corners) g.lineTo(x, y);
            g.closePath();
          } else g.ellipse(0, 0, r.radiusX, r.radiusY, r.rotation, 0, Math.PI * 2);
        };
        const stroke = (widthPx: number, style: string) => {
          g.lineWidth = widthPx * ratio;
          g.strokeStyle = style;
          g.stroke();
        };
        g.save();
        g.setTransform(1, 0, 0, 1, t.e, t.f);
        path(ring.insetPx);
        stroke(ring.bandPx, boardTheme.color.textHalo);
        stroke(ring.widthPx, color);
        if (firstPx !== undefined) {
          path(0);
          stroke(firstPx, color);
        }
        g.restore();
      }}
    />
  );
}

/**
 * An icon's glyph, centered on the token and scaled from the file's 512 px
 * box. It fills the icon's one path as a vector, so it stays sharp at any
 * zoom, where a raster would blur on a large token. The path is parsed once
 * per icon and shared by every token wearing it (iconPath2D), so it is drawn
 * by a plain Shape rather than a Konva Path, which would parse it again for
 * each token.
 */
function IconGlyph(props: { iconKey: string; d: string; side: number; color: string }) {
  const { side, color } = props;
  const path = iconPath2D(props.iconKey, props.d);
  const k = side / 512;
  return (
    <Shape
      x={-side / 2}
      y={-side / 2}
      scaleX={k}
      scaleY={k}
      listening={false}
      sceneFunc={(ctx) => {
        ctx.setAttr("fillStyle", color);
        ctx.fill(path);
      }}
    />
  );
}

/**
 * The hexes a selected token stands on, as its node draws them: the
 * outline in cells from the node's own corner, the token's stored x and y,
 * so a drag moves it with the token. Null on squares or while unselected.
 */
type SelectedHexes = { points: number[] };

/** A token's initials as its body draws them (tokenView.ts initialsOf): hollow for a DM's preview. */
type Face = { text: string; preview: boolean };

function useSelectedHexes(gridShape: GridShape | undefined, token: ViewToken, selected: boolean): SelectedHexes | null {
  const { x, y, size, w, h } = token;
  return useMemo(() => {
    const g = gridOfShape(gridShape);
    if (!selected || g.shape !== "hex") return null;
    // On the hex sides themselves, so the outline says which hexes the creature takes.
    const loop = hexFootprintOutline(g, { size, x, y, w, h });
    return { points: loop.map((v, i) => (i % 2 === 0 ? v - x : v - y)) };
  }, [gridShape, selected, x, y, size, w, h]);
}

/**
 * The selection's ring: on a hex scene the outline of the creature's hexes
 * (docs/design/design-v1-hex-grids.md 3), drawn on the ground in both views, the
 * same stroke and accent as the ring a square scene draws. Its own
 * component, so only a selected token reads the accent.
 */
function SelectedOutline(props: { w: number; h: number; scale: number; hexes: SelectedHexes | null }) {
  const { accent } = useAccent();
  if (props.hexes) return <HexOutline points={props.hexes.points} scale={props.scale} color={accent} widthPx={2} />;
  return <Outline {...props} gapPx={3} color={accent} widthPx={2} dash />;
}

/** A closed outline along hex sides, as wide and dashed as `Outline`'s ring at this zoom. */
function HexOutline(props: { points: number[]; scale: number; color: string; widthPx: number }) {
  const { scale } = props;
  const k = boardSizes(scale).ringPx / 3;
  return (
    <Line
      points={props.points}
      closed
      stroke={props.color}
      strokeWidth={Math.max(props.widthPx, props.widthPx * k)}
      strokeScaleEnabled={false}
      lineJoin="round"
      dash={[(6 * Math.max(1, k)) / scale, (4 * Math.max(1, k)) / scale]}
      listening={false}
      perfectDrawEnabled={false}
    />
  );
}

/**
 * A ring a few pixels outside the footprint: the selection, the turn
 * marker, a remote drag. It grows with the zoom like the token's own ring,
 * but never gets thinner than its old fixed width, since it exists to be
 * seen.
 */
function Outline(props: { w: number; h: number; scale: number; gapPx: number; color: string; widthPx: number; dash?: boolean }) {
  const { w, h, scale, color, dash } = props;
  const k = boardSizes(scale).ringPx / 3;
  const widthPx = Math.max(props.widthPx, props.widthPx * k);
  const gap = (props.gapPx * Math.max(0.5, k)) / scale;
  return (
    <Ellipse
      x={w / 2}
      y={h / 2}
      radiusX={w / 2 + gap}
      radiusY={h / 2 + gap}
      stroke={color}
      strokeWidth={widthPx}
      strokeScaleEnabled={false}
      dash={dash ? [(6 * Math.max(1, k)) / scale, (4 * Math.max(1, k)) / scale] : undefined}
      listening={false}
    />
  );
}

function TopDecor(props: { effects: readonly Effect[]; marks: TokenMarks }) {
  const { effects, marks } = props;
  return (
    <Group listening={false}>
      {marks.xs.map((x, i) => {
        const effect = effects[i];
        if (i === marks.shown || !effect) {
          return <ChipView key="overflow" x={x} marks={marks} chip={{ glyph: `+${marks.overflow}`, color: "#3a3a44", label: "" }} iconKey={null} />;
        }
        const chip = effectChip(effect);
        // An exhaustion glyph ("E2") already says its level, so only an icon needs the corner number for it.
        return (
          <ChipView
            key={effect.id}
            x={x}
            marks={marks}
            chip={chip}
            iconKey={effect.key === "custom" ? null : effect.key}
            level={effectCount(effect)}
            levelInGlyph={effect.key === "exhaustion"}
            hidden={effect.hiddenFromPlayers === true}
          />
        );
      })}
      {marks.badge ? <Badge badge={marks.badge} /> : null}
    </Group>
  );
}

/** Icons are white on the chip's color, so color is never the only cue (features section 17). */
const CHIP_ICON_COLOR = "#ffffff";

/**
 * One chip: the condition's icon when it has loaded, the letter glyph until
 * then (and for custom effects), and its number in the corner: an exhaustion
 * level or a counter. A condition hidden from players, which only the DM's
 * view holds, is dimmed with a dashed edge, as a hidden token is dimmed.
 * Letters and numbers never draw under the board's text floor
 * (lib/boardScale.ts): a row holding them is sized to fit (tokenMarks.ts).
 */
function ChipView(props: { x: number; marks: TokenMarks; chip: Chip; iconKey: string | null; level?: number | null; levelInGlyph?: boolean; hidden?: boolean }) {
  const { x, chip, iconKey, level, marks } = props;
  const side = marks.chip;
  const icon = useChipIcon(iconKey ?? "", CHIP_ICON_COLOR);
  const showIcon = iconKey !== null && icon !== null;
  const showLevel = level !== null && level !== undefined && (showIcon || !props.levelInGlyph);
  const levelText = String(level ?? "");
  const levelHeight = Math.ceil(marks.counterPx + 2);
  const levelWidth = Math.max(levelHeight, Math.ceil(levelText.length * marks.counterPx * 0.62 + 4));
  const inset = Math.max(1.5, side / 9);
  return (
    <Group x={x} y={-side / 2} opacity={props.hidden ? 0.6 : 1}>
      <Rect
        width={side}
        height={side}
        cornerRadius={Math.max(3, side / 4.5)}
        fill={chip.color}
        stroke={props.hidden ? boardTheme.color.text : boardTheme.color.textHalo}
        strokeWidth={1}
        dash={props.hidden ? [3, 2] : undefined}
      />
      {showIcon ? (
        <KImage image={icon} x={inset} y={inset} width={side - 2 * inset} height={side - 2 * inset} />
      ) : (
        <Text text={chip.glyph} width={side} height={side} align="center" verticalAlign="middle" fontSize={marks.glyphPx} fontFamily={LABEL_FAMILY} fontStyle="700" fill="#ffffff" wrap="none" />
      )}
      {showLevel ? (
        <Group x={side - levelWidth + 2} y={side - levelHeight + 3}>
          <Rect width={levelWidth} height={levelHeight} cornerRadius={levelHeight / 2} fill={boardTheme.color.textHalo} />
          <Text text={levelText} width={levelWidth} height={levelHeight} align="center" verticalAlign="middle" fontSize={marks.counterPx} fontFamily={LABEL_FAMILY} fontStyle="700" fill="#ffffff" />
        </Group>
      ) : null}
    </Group>
  );
}

function Badge(props: { badge: NonNullable<TokenMarks["badge"]> }) {
  const { badge } = props;
  return (
    <Group x={badge.x} y={badge.y}>
      <Rect width={badge.width} height={badge.height} cornerRadius={badge.height / 2} fill={boardTheme.color.surfaceRaised} stroke={boardTheme.color.accentSoft} strokeWidth={1} />
      <Text text={badge.text} width={badge.width} height={badge.height} align="center" verticalAlign="middle" fontSize={badge.textPx} fontFamily={LABEL_FAMILY} fontStyle="700" fill={boardTheme.color.accentSoft} />
    </Group>
  );
}

const LEADING = 1.17;

/**
 * The HP line is quieter than the name, and its state words are colored:
 * amber for Bloodied, red for Dying and Dead. Each is still a word, so
 * color is never the only cue.
 */
function lineColor(line: LabelLine): string {
  if (line.kind === "name") return boardTheme.color.text;
  if (line.text === "Bloodied") return boardTheme.color.warning;
  if (line.text === "Dying" || line.text === "Dead") return boardTheme.color.dangerText;
  return boardTheme.color.textMuted;
}

/**
 * A label's lines, centered in their block, with a black halo that reads on
 * any map art. A plate (the selected or hovered token's whole label) sits
 * on a dark rounded box instead, over everything.
 */
function Lines(props: { block: PlacedLines; plate?: boolean }) {
  const { block } = props;
  let top = block.y;
  return (
    <Group>
      {props.plate ? (
        <Rect {...plateRect(block)} cornerRadius={6} fill="rgba(16, 16, 20, 0.92)" stroke={boardTheme.color.border} strokeWidth={PLATE_STROKE} />
      ) : null}
      {block.lines.map((line, i) => {
        const y = top;
        top += lineHeight(line.px, LEADING);
        return (
          <Text
            key={i}
            text={line.text}
            x={block.x}
            y={y}
            width={block.width}
            align="center"
            wrap="none"
            fontSize={line.px}
            fontFamily={LABEL_FAMILY}
            fontStyle="600"
            fill={lineColor(line)}
            stroke={props.plate ? undefined : boardTheme.color.textHalo}
            strokeWidth={props.plate ? 0 : line.px / 4}
            fillAfterStrokeEnabled
          />
        );
      })}
    </Group>
  );
}

function barColor(fraction: number): string {
  if (fraction > 0.5) return boardTheme.color.success;
  if (fraction > 0.25) return boardTheme.color.warning;
  return boardTheme.color.danger;
}
