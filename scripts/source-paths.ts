import { readdirSync } from "node:fs";

/*
 * A source scan compares the files it finds with names written with "/",
 * and Windows answers with "\". There a scan then fails, or skips nothing
 * and passes by luck. Every scan takes such names through here, or joins
 * them with "/" itself.
 */

/** A path with forward slashes, whichever system wrote it. */
export function slashed(path: string): string {
  return path.replaceAll("\\", "/");
}

/** Every file and folder under `root`, as paths from it with forward slashes. */
export function namesUnder(root: string | URL): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).map(slashed);
}
