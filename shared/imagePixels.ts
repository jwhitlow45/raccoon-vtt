/**
 * How many pixels the server decodes in one image, by format and by what the
 * image's header says about how its decoder holds it. The server reads the
 * header and refuses an image over its limit before anything decodes it
 * (server/assets/process.ts). A map's picker reads the same header and draws
 * the map down to fit before it uploads (client/features/scenes/upload.ts).
 *
 * Decoders differ by a hundred times in memory per pixel. Each limit keeps
 * one decode's peak, over the decoder process's idle size, within
 * DECODE_BUDGET_MIB with a tenth to spare, as measured on Linux with the
 * server's own libvips build (Node 24, sharp 0.35.5, libvips 8.18.7). The
 * bytes per pixel below are those peaks over the pixels, for a token or a
 * handout, whose small outputs leave the decode alone. A map's own WebP
 * encode of its 8192 px variant adds its own share, which depends only on
 * that output's size: up to about 310 MiB opaque and 930 MiB with
 * transparency.
 */

/** The formats the server decodes, as their headers name them. */
export type ImageFormat = "jpeg" | "png" | "webp" | "gif" | "avif";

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
  /**
   * The AV1 decoder and the conversion to RGB hold several copies: 25 B/px
   * at 8 bits, 39.5 B/px at 10 or 12 bits, alpha included. The decoder
   * follows the depth the AV1 stream codes, which the header's own depth
   * need not match, so every AVIF has the deeper stream's limit.
   */
  avif: 8 * MP,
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
    case "avif":
      return L.avif;
  }
}

/** Whether the server decodes an image with this header. */
export function pixelsFit(header: ImageHeader): boolean {
  return header.width > 0 && header.height > 0 && header.width * header.height <= pixelLimit(header);
}

/** The lowest limit of any variant of a format, for a header the reader could not read. */
export function lowestPixelLimit(format: ImageFormat): number {
  return pixelLimit({ format });
}
