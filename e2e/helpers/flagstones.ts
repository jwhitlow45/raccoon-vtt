import sharp from "sharp";

/** Flagstones of `ppg` px drawn here in one tint, so no art is downloaded and two tints look different. */
export async function flagstones(cols: number, rows: number, ppg: number, tint: [number, number, number]): Promise<Buffer> {
  const width = cols * ppg;
  const height = rows * ppg;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const grout = x % ppg < 2 || y % ppg < 2;
      const shade = (Math.floor(x / ppg) + Math.floor(y / ppg)) % 2 === 0 ? 1 : 0.85;
      for (let c = 0; c < 3; c++) pixels[i + c] = grout ? 30 : Math.round(tint[c]! * shade);
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
