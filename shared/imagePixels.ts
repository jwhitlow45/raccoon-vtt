/**
 * How many pixels the server decodes in one image, and how long its longest
 * side may be, by format and by what the image's header says about how its
 * decoder holds it. The server reads the header and refuses an image over
 * either limit before anything decodes it (server/assets/process.ts). A
 * map's picker reads the same header and draws the map down to fit before
 * it uploads (client/features/scenes/upload.ts).
 *
 * Decoders differ by a hundred times in memory per pixel, and one that
 * reads rows costs more the wider the image. Together the two limits keep
 * one decode's peak, over the decoder process's idle size, within
 * DECODE_BUDGET_MIB with a tenth to spare, as measured on Linux with the
 * server's own libvips build (Node 24, sharp 0.35.5, libvips 8.18.7), at
 * each pixel limit from square to the widest and tallest each format
 * allows, for every variant size the server makes. The bytes per pixel
 * below are those peaks over the pixels, for a token or a handout, whose
 * small outputs leave the decode alone. A map's largest variant adds a
 * share for that output, which its WebP encode holds whole, and the
 * encoder's working memory grows with fine detail and with how the alpha
 * varies. At 8192 by 8192 an opaque map took 330 to 1,370 MiB, and a
 * whole job for a photograph with film grain or fine texture 400 to 730.
 * One with transparency, whose alpha is encoded as an image of its own,
 * took 930 to about 2,900. So a transparent map's variant is held to 6144 by 6144 pixels' worth and
 * encoded at effort 3 (server/assets/kinds.ts), where a whole job for
 * every drawn or painted map measured took at most about 830 MiB, and up
 * to about 850 by the measure the decoder's memory limit counts once a
 * map's picker draws a WebP with transparency down to that size first
 * (TRANSPARENT_MAP_PIXELS), against about 1,070 for a 100 megapixel one
 * sent as it is. An image its EXIF turns, or whose decoder holds it whole,
 * is made upright at that size in a step of its own before the encode
 * (server/assets/process.ts), which held at most about 630 MiB. The decode
 * reads a copy of the image that holds only its pixels, colours and
 * orientation (server/assets/decodeCopy.ts), so other metadata costs it
 * nothing.
 *
 * A limit holds only where the header's size is the size the decoder
 * makes, and for these four formats it is: a JPEG's frame, a PNG's IHDR, a
 * WebP's canvas, and a GIF's screen grown to its first frame, each of
 * which its decoder is held to. Under the limits, each decode runs in a
 * process of its own, which holds its memory to what the container has
 * left beside everything else in it, so an image that needs more is
 * refused and the container never runs out of memory
 * (server/assets/decoder.ts). The
 * server decodes no AVIF, whose decoded size depends on parts of the file
 * that a check made before the decode cannot reliably read, so the app
 * draws one again before it uploads (shared/imageHeader.ts isAvif).
 */

/** The formats the server decodes, as their headers name them. */
export type ImageFormat = "jpeg" | "png" | "webp" | "gif";

/** What a header says that sets the limit. A fact the reader could not tell counts as its costliest value. */
export type ImageHeader = {
  format: ImageFormat;
  width: number;
  height: number;
  /** A progressive JPEG or an interlaced PNG, whose decoder holds the whole image. */
  progressive?: boolean;
  /** Channels as decoded, 1 to 4: a palette PNG decodes to 3 or 4. */
  channels?: number;
  /** Bits a sample: 8, or 16 for a deep PNG. */
  bits?: number;
};

/** One decode's peak, in MiB over the decoder process's idle size, that every limit keeps within. */
export const DECODE_BUDGET_MIB = 350;

/**
 * The most pixels the server keeps a map with transparency at, whatever
 * its shape (server/assets/kinds.ts): 6,144 by 6,144. A map's picker draws
 * a WebP with transparency down to it before it uploads
 * (client/features/images/sizing.ts redrawsForTransparency).
 */
export const TRANSPARENT_MAP_PIXELS = 6144 * 6144;

const MP = 1_000_000;

/**
 * The limits, with the measured peak per pixel each one is set from. A
 * format the measurement found flat (under 150 MiB at 100 MP) keeps the
 * 100 MP that has always been the most the server takes.
 */
export const PIXEL_LIMITS = {
  /** Read in strips and shrunk on load: under 60 MiB at 100 MP for any subsampling, CMYK too. */
  jpeg: 100 * MP,
  /**
   * The decoder holds every DCT coefficient, 2 bytes a sample, so the cost
   * follows the channels, read as if none were subsampled, since a header's
   * subsampling need not be what its scans hold: grey 2.3 B/px (100 MP),
   * 3 channels 7.1 B/px (45 MP), 4, CMYK, 9.8 B/px (32 MP).
   */
  jpegProgressive: { 1: 100 * MP, 3: 45 * MP, 4: 32 * MP },
  /** Read in strips: under 240 MiB at 100 MP at 16 bits with alpha. */
  png: 100 * MP,
  /**
   * Adam7 holds the whole image, so the cost follows the bytes a pixel
   * decodes to: 3.9 B/px at 3 (80 MP), 5.8 at 4 (55 MP), 8.0 at 6 (40 MP),
   * 12.2 at 8 (26 MP). Grey and grey with alpha decode to fewer than 3.
   */
  pngInterlaced: { 3: 80 * MP, 4: 55 * MP, 6: 40 * MP, 8: 26 * MP },
  /** Decoded at the output's scale: under 150 MiB at 100 MP, lossy or lossless, with alpha or animated. */
  webp: 100 * MP,
  /** The first frame is decoded whole, the only one a variant reads: 6.5 B/px. */
  gif: 50 * MP,
} as const;

/** The most pixels an image with this header may have. */
export function pixelLimit(header: Omit<ImageHeader, "width" | "height">): number {
  const L = PIXEL_LIMITS;
  const channels = header.channels ?? 4;
  switch (header.format) {
    case "jpeg":
      if (header.progressive === false) return L.jpeg;
      return channels <= 1 ? L.jpegProgressive[1] : channels === 3 || channels === 2 ? L.jpegProgressive[3] : L.jpegProgressive[4];
    case "png": {
      if (header.progressive === false) return L.png;
      const bytes = channels * ((header.bits ?? 16) > 8 ? 2 : 1);
      return bytes <= 3 ? L.pngInterlaced[3] : bytes <= 4 ? L.pngInterlaced[4] : bytes <= 6 ? L.pngInterlaced[6] : L.pngInterlaced[8];
    }
    case "webp":
      return L.webp;
    case "gif":
      return L.gif;
  }
}

/**
 * The longest side each format may have, by the same facts as its pixels.
 * A decoder reads rows, or a band of them, at a time, and the resize
 * gathers whole rows, so a decode's peak follows the image's width as well
 * as its pixels: an image within its pixel limit but wider than this needs
 * more than the budget. Measured the same way, at each pixel limit, from
 * square to the widest and tallest each format allows. A tall image costs
 * far less than a wide one, but the limit holds the longest side all the
 * same, as a map's redraw goes by its longest side. A format whose peak
 * stayed flat at its widest keeps the most its decoder reads.
 */
export const SIDE_LIMITS = {
  /** Read in strips and shrunk on load: a token or handout under 50 MiB at 65,500 px wide, the most the decoder reads. */
  jpeg: 65_500,
  /** The coefficients are held whole whatever the shape, and a wide one adds its rows: at most 268 MiB for 3 channels at 12,288 px, 256 for 4 at 10,240, and grey 196 at 65,500. */
  jpegProgressive: { 1: 65_500, 3: 12_288, 4: 10_240 },
  /** Read in strips, whose rows cost the bytes a pixel decodes to: at most 248 MiB for 2 at 131,072 px, 189 for 3 at 65,535, 213 for 4 at 32,768, 236 for 6 at 24,576, 302 for 8 at 20,480. */
  png: { 2: 131_072, 3: 65_535, 4: 32_768, 6: 24_576, 8: 20_480 },
  /** Adam7 holds the whole image, and a wide one adds its rows: at most 311 MiB for 3 at 24,576 px, 307 for 4 at 16,384, 315 for 6 at 10,240, 304 for 8 at 8,192. */
  pngInterlaced: { 3: 24_576, 4: 16_384, 6: 10_240, 8: 8_192 },
  /** Decoded at the output's scale, so no wider shape cost more than the square: the most a WebP can be. */
  webp: 16_383,
  /** The first frame is decoded whole, and a wide one adds its rows: at most 306 MiB at 14,336 px. */
  gif: 14_336,
} as const;

/** The longest side an image with this header may have. */
export function sideLimit(header: Omit<ImageHeader, "width" | "height">): number {
  const S = SIDE_LIMITS;
  const channels = header.channels ?? 4;
  switch (header.format) {
    case "jpeg":
      if (header.progressive === false) return S.jpeg;
      return channels <= 1 ? S.jpegProgressive[1] : channels === 3 || channels === 2 ? S.jpegProgressive[3] : S.jpegProgressive[4];
    case "png": {
      const bytes = channels * ((header.bits ?? 16) > 8 ? 2 : 1);
      if (header.progressive === false) return bytes <= 2 ? S.png[2] : bytes <= 3 ? S.png[3] : bytes <= 4 ? S.png[4] : bytes <= 6 ? S.png[6] : S.png[8];
      return bytes <= 3 ? S.pngInterlaced[3] : bytes <= 4 ? S.pngInterlaced[4] : bytes <= 6 ? S.pngInterlaced[6] : S.pngInterlaced[8];
    }
    case "webp":
      return S.webp;
    case "gif":
      return S.gif;
  }
}

/** Whether the server decodes an image with this header: within its pixel limit and its side limit. */
export function pixelsFit(header: ImageHeader): boolean {
  return header.width > 0 && header.height > 0 && header.width * header.height <= pixelLimit(header) && Math.max(header.width, header.height) <= sideLimit(header);
}
