import { memo, useMemo } from "react";
import { Circle, Ellipse, Group, Line } from "react-konva";
import { footprintRect } from "#shared/rules/footprint.ts";
import { halvedAt, speedAreas } from "#shared/rules/walkWorld.ts";
import { useBoardPx, usePublishPills } from "../../canvas/boardView.ts";
import { MarkPill } from "../../canvas/IsoParts.tsx";
import { useIsoGround, useTreeShownView } from "../../canvas/relief/context.ts";
import { measureLabel } from "../../canvas/measureText.ts";
import { boardSizes } from "../../lib/boardScale.ts";
import { overlaps, type Box } from "../../lib/boardText.ts";
import { displayName } from "../../lib/scene.ts";
import { boardTheme } from "../../lib/theme.ts";
import { riderLine, turnMoverId } from "../attach/turns.ts";
import type { LayerProps } from "../layers.ts";
import { speedsOf } from "../movement/preview.ts";
import { halvedSpeeds, movementText, speedsLeft, trailSegments, turnTrail, type MovingToken, type TurnTrail } from "./movement.ts";
import { pillPlace } from "./Pill.tsx";
import type { DistanceRules } from "./ruler.ts";
import { sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { useLabels } from "../../state/labels.ts";
import type { Labels } from "../../lib/labels.ts";

/**
 * Where the active creature has been this turn (features sections 4 and
 * 10), on the overlay layer: a ring where its moves on this floor began,
 * which is where its turn began or where it landed on this floor
 * (docs/design/design-v1-floors.md phase 2, 5), a dashed line through
 * every stop with a dot at each corner, and how far it has moved this
 * turn, the floors it left included, with what is left of its speeds. The table reads off it which squares
 * the creature crossed, for opportunity attacks.
 *
 * The path comes from the shared state, so every device and a reload draw
 * the same trail. The server sends a player a path only for a creature
 * they see now, on a turn whose row they see, and only the stops they
 * could see (design 7.3), so whatever arrives may be drawn above the fog.
 * It clears when the turn passes, because the path then belongs to an
 * earlier turn.
 *
 * A leg marked as not counting, such as a shove, is drawn faint and left
 * out of the distance.
 *
 * Speeds are on the creature's actor, which only the DM and its owners
 * receive (design 7.3), so everyone else reads only the feet moved. They
 * also read what the turn used where it differs ("Moved 25 ft, used 35
 * ft"), and what is left by the Speed the creature has where it stands,
 * halved inside a Half Speed area that affects it
 * (docs/design/design-v1-movement.md 3.2 and 4.2).
 *
 * While the active creature rides a controlled mount that shares its turn
 * (docs/design/design-v1-attach.md 7.2, attach/turns.ts), the mount's walk is the
 * turn's movement: the one pill sits on the mount and reads its path and
 * speeds, with a second line for the rider's own feet when they are not
 * 0. The rider's own trail still draws, without a pill. Until the mount
 * has moved, the rider's pill reads as before.
 *
 * In Isometric the trail lies on the ground stage, above the fog, and the
 * pill stands on the overlay at the drawn height under its point, since
 * Top-down draws it above the fog (docs/design/design-v1-isometric-view.md 5.3).
 */

const LINE_PX = 2.5;
const HALO_PX = 5;
const DOT_PX = 3.5;
/** How faint a leg that does not count is drawn. */
const UNCOUNTED_OPACITY = 0.4;

export const TurnStartLayer = memo(function TurnStartLayer(props: LayerProps) {
  const labels = useLabels();
  const encounter = useTreeShownView((s) => s.floorView?.encounter);
  const role = useTreeShownView((s) => s.you?.role ?? "player");
  const activeTokenId = useTreeShownView((s) => {
    const e = s.floorView?.encounter;
    return e?.entries.find((entry) => entry.id === e.activeEntryId)?.tokenId;
  });
  const moverId = useTreeShownView((s) => turnMoverId(s.floorView));
  const rider = useTreeShownView((s) => (activeTokenId ? s.floorView?.tokens[activeTokenId] : undefined));
  const mount = useTreeShownView((s) => (moverId !== undefined && moverId !== activeTokenId ? s.floorView?.tokens[moverId] : undefined));
  const feetPerCell = useTreeShownView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const diagonal = useTreeShownView((s) => s.floorView?.meta.settings.diagonal ?? "five");
  const rules = useMemo<DistanceRules>(() => ({ feetPerCell, diagonal }), [feetPerCell, diagonal]);
  const gridShape = props.scene.gridShape;
  const grid = useMemo(() => sceneGrid({ gridShape }), [gridShape]);
  const riderTrail = useMemo(() => turnTrail({ encounter, sceneId: props.scene.id, grid, token: rider, rules, role }), [encounter, props.scene.id, grid, rider, rules, role]);
  const mountTrail = useMemo(() => (mount ? turnTrail({ encounter, sceneId: props.scene.id, grid, token: mount, rules, role }) : null), [encounter, props.scene.id, grid, mount, rules, role]);
  // The pill's creature: the mount once it has a trail, else the active creature.
  const token = mountTrail ? mount : rider;
  const trail = mountTrail ?? riderTrail;
  const speeds = useTreeShownView((s) => (token && s.floorView ? speedsOf(s.floorView, token) : undefined));
  const second = mountTrail && rider ? riderLine(displayName(rider, labels), riderTrail) : null;
  const templates = useTreeShownView((s) => s.floorView?.templates);
  const halved = useTreeShownView((s) => {
    // Only a viewer who knows the speeds reads them, and a Half Speed area halves them where the creature stands.
    if (!s.floorView || !token || !speeds || !templates || !Object.values(templates).some((t) => t?.slows?.kind === "halfSpeed")) return false;
    return halvedAt(speedAreas(s.floorView, token, { role }), token) !== null;
  });
  const scale = props.scale;
  const boardPx = useBoardPx();
  const marker = useMemo(() => {
    if (!trail || !token) return null;
    const moved = movementText(trail.movedFt, speedsLeft(halved ? halvedSpeeds(speeds) : speeds, token.elevation, trail.usedFt), trail.usedFt);
    return markerPlace({ from: trail.from, token, value: second ? `${moved}\n${second}` : moved, scale, boardPx, grid, labels });
  }, [trail, token, speeds, halved, scale, boardPx, second, grid, labels]);
  // Token labels keep off the marker (useBoardText.ts).
  const spec = marker ? { x: marker.x, y: marker.y, value: marker.value, size: "screen" as const, small: true, below: marker.below, above: !marker.below } : null;
  const specKey = spec ? JSON.stringify(spec) : "";
  usePublishPills("turnStart", useMemo(() => (spec ? [spec] : []), [specKey]));
  const iso = useIsoGround();
  if (!trail || !token || !marker) return null;

  const color = boardTheme.color.accentSoft;
  const lines = iso === null || iso.place === "ground";
  const pill = iso === null || iso.place === "upright";
  return (
    <>
      {lines && mountTrail && riderTrail ? <TrailLines trail={riderTrail} color={color} scale={scale} /> : null}
      {lines ? <TrailLines trail={trail} color={color} scale={scale} /> : null}
      {pill ? <MarkPill x={marker.x} y={marker.y} scale={scale} value={marker.value} size="screen" color={color} small below={marker.below} above={!marker.below} /> : null}
    </>
  );
});

/**
 * The move marker hangs under the ring where its moves on this floor began, or over it
 * when that would cover the creature or the band its name hangs in, as
 * when it has moved one square down. The name's band is estimated from
 * the token alone, never from where its label went, since the label keeps
 * off the marker (useBoardText.ts).
 */
function markerPlace(input: { from: { x: number; y: number; w: number; h: number }; token: MovingToken & { name: string; number?: number }; value: string; scale: number; boardPx: number | null; grid: Grid; labels: Labels }) {
  const { from, token, value, scale, boardPx } = input;
  const fp = footprintRect(input.grid, token);
  const sizes = boardSizes(scale);
  const nameHalf = Math.min(measureLabel(displayName(token, input.labels), sizes.namePx) / 2 + 4, 120) / scale;
  const cx = fp.x + fp.w / 2;
  const band: Box = { x0: Math.min(fp.x, cx - nameHalf), y0: fp.y, x1: Math.max(fp.x + fp.w, cx + nameHalf), y1: fp.y + fp.h + (3 * sizes.namePx * 1.2 + 12) / scale };
  const at = (below: boolean) => {
    const place = pillPlace({ x: from.x + from.w / 2, y: below ? from.y + from.h : from.y, scale, boardPx, value, size: "screen", small: true, below, above: !below }, null);
    return { ...place, below, value };
  };
  const under = at(true);
  if (!overlaps(under.box, band)) return under;
  const over = at(false);
  return overlaps(over.box, band) ? under : over;
}

/**
 * A ring where its moves on this floor began, the legs (movement.ts trailSegments) and a
 * dot at each stop, never at a route's corners.
 */
function TrailLines(props: { trail: TurnTrail; color: string; scale: number }) {
  const { trail, color, scale } = props;
  const { from } = trail;
  const centers = trail.rects.map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }));
  return (
    <>
      <Ellipse
        x={from.x + from.w / 2}
        y={from.y + from.h / 2}
        radiusX={from.w / 2}
        radiusY={from.h / 2}
        stroke={color}
        strokeWidth={LINE_PX}
        strokeScaleEnabled={false}
        dash={[6, 4]}
        listening={false}
      />
      {trailSegments(trail).map((seg) => {
        const points = seg.points.flatMap((p) => [p.x, p.y]);
        return (
          <Group key={seg.leg} opacity={seg.counted ? 1 : UNCOUNTED_OPACITY} listening={false}>
            <Line points={points} stroke={boardTheme.color.textHalo} opacity={0.45} strokeWidth={HALO_PX} strokeScaleEnabled={false} lineCap="round" lineJoin="round" />
            <Line points={points} stroke={color} strokeWidth={LINE_PX} strokeScaleEnabled={false} lineCap="round" lineJoin="round" dash={[2, 6]} />
          </Group>
        );
      })}
      {centers.slice(1, centers.length - 1).map((c, i) => (
        <Circle key={i} x={c.x} y={c.y} radius={DOT_PX / scale} fill={color} stroke={boardTheme.color.textHalo} strokeWidth={1.5} strokeScaleEnabled={false} listening={false} />
      ))}
    </>
  );
}
