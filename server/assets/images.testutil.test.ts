import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readlinkSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { test } from "node:test";
import sharp from "sharp";
import { solid, tempDir, writeImage } from "./images.testutil.ts";

/** The files this process holds open, or null where the system lists none (Windows). */
function openFiles(): string[] | null {
  if (process.platform === "linux") {
    return readdirSync("/proc/self/fd").flatMap((fd) => {
      try {
        return [readlinkSync(`/proc/self/fd/${fd}`)];
      } catch {
        return [];
      }
    });
  }
  if (process.platform === "darwin") {
    const listed = execFileSync("lsof", ["-p", String(process.pid), "-Fn"], { encoding: "utf8" });
    return listed.split("\n").flatMap((line) => (line.startsWith("n") ? [line.slice(1)] : []));
  }
  return null;
}

// Windows refuses to delete a file that is open, so an image sharp kept
// open failed the asset tests' cleanup there with EBUSY. Elsewhere the
// delete works anyway, so the open handles are what is checked.
test("a folder from tempDir holds no image open once sharp has read it, and its cleanup removes it", async () => {
  const { dir, cleanup } = await tempDir("rvtt-tempdir-");
  const real = await realpath(dir);
  const images: [string, Buffer][] = [
    ["solid.png", await solid(32, 16).png().toBuffer()],
    ["solid.webp", await solid(32, 16).webp().toBuffer()],
    ["solid.jpg", await solid(32, 16).jpeg().toBuffer()],
  ];
  for (const [name, data] of images) {
    const path = await writeImage(dir, name, data);
    assert.equal((await sharp(path).metadata()).width, 32);
    await sharp(path).raw().toBuffer();
  }
  const open = openFiles();
  if (open) assert.deepEqual(open.filter((file) => file.startsWith(real) || file.startsWith(dir)), []);
  await cleanup();
  await assert.rejects(stat(dir), { code: "ENOENT" });
});
