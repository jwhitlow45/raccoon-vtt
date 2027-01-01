/**
 * The DM guide's picture of an animated map (docs/dm-guide.md, "Animated
 * maps"): animated-map.webp, the Map image group of a scene whose map is a
 * video. Run as scripts/guideRoom.ts says.
 *
 * The video is recorded here: two seconds of the shipped cavern map
 * (public/starter/cavern-battlemap, credited in CREDITS) with torchlight that
 * flickers on it, rebuilt as a plain file the way scripts/video-fixtures.ts
 * rebuilds the e2e tests' loops.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import { readWebmRecording, webmFile } from "../server/assets/video/videoTestutil.ts";
import { openNewScene, openSceneGroup, ROOT, waitFor } from "../e2e/harness.ts";
import { guideRoom, openPanel, picture, pressKey, scrollToTop } from "./guideRoom.ts";

const SIZE = { width: 1280, height: 1280 };
const CAVERN = path.join(ROOT, "public", "starter", "cavern-battlemap", "fe-01.webp");
const FRAMES = 60;

/** What the recording's page code uses of the browser, typed here since this file is typed without the DOM. */
type Paint = { fillStyle: unknown; globalCompositeOperation: string; drawImage(image: unknown, x: number, y: number, w: number, h: number): void; fillRect(x: number, y: number, w: number, h: number): void; createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(at: number, color: string): void } };
type Canvas = { width: number; height: number; getContext(kind: "2d", options: { alpha: boolean }): Paint; captureStream(fps: number): unknown };
type Recorder = { ondataavailable: (e: { data: Blob }) => void; onstop: () => void; start(): void; stop(): void };
type Win = { document: { createElement(tag: "canvas"): Canvas }; Image: new () => { src: string; decode(): Promise<void> }; MediaRecorder: new (stream: unknown, options: { mimeType: string; videoBitsPerSecond: number }) => Recorder };

/** Two seconds of the map under torchlight, as Chrome records them. */
async function record(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ map, width, height }) => {
      const { document, Image, MediaRecorder } = globalThis as unknown as Win;
      const image = new Image();
      image.src = map;
      await image.decode();
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width, height });
      // Opaque, or Chrome records the canvas's alpha as a plane of its own, which animated maps refuse.
      const ctx = canvas.getContext("2d", { alpha: false });
      let frame = 0;
      const draw = () => {
        ctx.globalCompositeOperation = "source-over";
        ctx.drawImage(image, 0, 0, width, height);
        ctx.globalCompositeOperation = "soft-light";
        for (const [x, y, beat] of [[0.3, 0.3, 5], [0.7, 0.55, 7], [0.35, 0.8, 6]] as const) {
          const radius = width * (0.24 + 0.02 * Math.sin((frame * Math.PI * 2 * beat) / 60));
          const glow = ctx.createRadialGradient(x * width, y * height, 0, x * width, y * height, radius);
          glow.addColorStop(0, "rgba(255, 176, 64, 0.9)");
          glow.addColorStop(1, "rgba(255, 176, 64, 0)");
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, width, height);
        }
        frame++;
      };
      draw();
      const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm;codecs=vp9", videoBitsPerSecond: 4_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      const timer = setInterval(draw, 1000 / 30);
      recorder.start();
      await new Promise((done) => setTimeout(done, 4000));
      const stopped = new Promise<void>((done) => (recorder.onstop = done));
      recorder.stop();
      await stopped;
      clearInterval(timer);
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    },
    { map: `data:image/webp;base64,${readFileSync(CAVERN).toString("base64")}`, ...SIZE },
  );
  const recorded = readWebmRecording(Buffer.from(base64, "base64"));
  const start = recorded.frames.findIndex((f) => f.key);
  const frames = recorded.frames.slice(start, start + FRAMES).map((f, i) => ({ ...f, ms: Math.round((i * 1000) / 30) }));
  if (frames.length !== FRAMES) throw new Error(`the recording held ${frames.length} frames`);
  return webmFile({ width: recorded.width, height: recorded.height, codec: recorded.codecId, ...(recorded.codecPrivate ? { codecPrivate: recorded.codecPrivate } : {}), frames, durationMs: 2000 });
}

process.env.ANIMATED_MAPS = "1";
await guideRoom("animmap", {}, async ({ context, dm, dmSocket, ops, work }) => {
  const file = path.join(work, "cavern_40x40.webm");
  const recorder = await (await context({ width: 400, height: 300 })).newPage();
  await recorder.setContent("<!doctype html><title>recording</title>");
  writeFileSync(file, await record(recorder));
  await recorder.close();

  const scenes = await openPanel(dm, "Scenes");
  const form = await openNewScene(scenes);
  await form.getByRole("radio", { name: "Map image", exact: true }).check();
  await form.getByRole("textbox", { name: "Scene name" }).fill("Torchlit cavern");
  await form.locator('input[type="file"]').first().setInputFiles(file);
  await form.getByRole("button", { name: "Upload and create" }).click();
  const scene = await waitFor("the scene with its video", () => Object.values(dmSocket.state!.scenes).find((s) => s?.map?.video), 60_000);
  // The cavern has a grid of its own drawn on it.
  await ops.send({ t: "scene.update", sceneId: scene.id, patch: { grid: { ...scene.grid, show: false } } });
  await ops.send({ t: "fog.reset", sceneId: scene.id, to: "revealed" });
  await dm.locator("[data-rvtt-arrival]").getByRole("button", { name: "Not now", exact: true }).click();
  await pressKey(dm, "v");
  await pressKey(dm, "0");
  const group = await openSceneGroup(scenes, "Map image");
  await group.getByText("Moving on this device.").waitFor();
  await scrollToTop(group, 0);
  await dm.mouse.move(5, 790);
  await picture(dm, "animated-map");
});
