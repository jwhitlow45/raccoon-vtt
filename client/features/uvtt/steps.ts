import { placeMap } from "./batch.ts";
import { canonicalDiffers, canonicalOfFile, canonicalOfPlan } from "./compare.ts";
import { convertUvtt, frameOf, type ImportOptions, type ImportPlan } from "./convert.ts";
import type { ImagePlan } from "./image.ts";
import { GRID_PROBLEM } from "./limits.ts";
import { readUvtt, type ReadResult, type UvttMap } from "./schema.ts";

/**
 * The worker's checks, by what the import makes (worker.ts), as plain
 * functions so the tests run them on synthetic files.
 */

/** A new scene from the whole file, or a phase of a scene from its image alone (section 3.4). */
export type ReadTarget = "scene" | "phase";

/**
 * Step 1 for the target. A new scene takes the file's walls, doors, lights
 * and size, so they are checked against the map and a scene's 200 squares
 * first. A phase keeps its scene's own walls, size and grid, so neither
 * check applies to it, and a file that fails them can still give a phase
 * its image.
 */
export function checkFile(raw: unknown, target: ReadTarget): ReadResult {
  const checked = readUvtt(raw, { geometry: target === "scene" });
  if (!checked.ok || target === "phase") return checked;
  const framed = frameOf(checked.map);
  return framed.ok ? checked : framed;
}

/**
 * Steps 3 to 7, then the grid as the upload will place it. The server
 * keeps a map at the size it is sent when that is at most 8,192 px, and
 * the import sends nothing larger, so the canonical width is known now:
 * the resize's, or the file's own. A map with transparency over 37.7
 * megapixels is the one exception: the server keeps it up to a quarter
 * smaller a side (server/assets/kinds.ts), and the dialog places the grid
 * by the size the upload answers. A `pixels_per_grid` that puts a cell
 * outside what a map may store is refused here, on the summary sheet,
 * rather than after a full upload that would leave its image unused.
 */
export function planScene(
  map: UvttMap,
  options: ImportOptions,
  image: { width: number; height: number; plan: ImagePlan },
): { plan: ImportPlan | null; problem: string | null } {
  const result = convertUvtt(map, options);
  if (!result.ok) return { plan: null, problem: result.error };
  const canonical = image.plan.kind === "resize" ? image.plan : image;
  const placed = placeMap(result.plan, { assetId: "", width: canonical.width, height: canonical.height, fileImageWidth: image.width });
  return placed ? { plan: result.plan, problem: null } : { plan: null, problem: GRID_PROBLEM };
}

/**
 * What this app's import would make of an exported file: a refusal in its
 * own words, or whether any wall would change, and whether a door or
 * window cut a wall it lies along, the one cause the note names.
 */
export type ExportCheck = { refused: string } | { changes: boolean; portalCut: boolean };

/**
 * Stands in for an exported file's image, which the check never reads:
 * readUvtt refuses an empty image before anything else.
 */
export const STAND_IN = "iVBORw0KGgo=";

/**
 * The export's own import check (docs/design/design-v1-uvtt-export.md
 * section 6, D-261127-251, 292, 295): the file as New scene's import takes
 * it, with the dialog's defaults, so the schema's counts, the walls far
 * outside and the 200 squares all run before the conversion. A file the
 * import would refuse is still made, since other VTTs read it as written.
 */
export function checkExport(json: Record<string, unknown>, feetPerCell: number): ExportCheck {
  const checked = checkFile({ ...json, image: STAND_IN }, "scene");
  if (!checked.ok) return { refused: checked.error };
  const converted = convertUvtt(checked.map, { objects: true, portals: "window", feetPerCell });
  if (!converted.ok) return { refused: converted.error };
  const changes = canonicalDiffers(canonicalOfFile(checked.map), canonicalOfPlan(converted.plan));
  return { changes, portalCut: changes && converted.plan.summary.portalCuts > 0 };
}
