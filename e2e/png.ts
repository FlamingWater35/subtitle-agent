import { inflateSync } from 'node:zlib';

export interface DecodedPng {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel. */
  data: Uint8Array;
}

/**
 * Minimal PNG reader for Playwright screenshots (8-bit RGB/RGBA, non-interlaced).
 * Keeping it in-repo avoids adding an image dependency just to assert rendered pixels.
 */
export function decodePng(buffer: Buffer): DecodedPng {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) {
    throw new Error('Screenshot is not a PNG file.');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9];
      const interlace = data[12];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
        throw new Error('Unsupported PNG format for the screenshot pixel check.');
      }
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (width <= 0 || height <= 0) throw new Error('PNG has no image data.');
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const data = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos]!;
    pos += 1;
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const current = new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= bpp ? current[i - bpp]! : 0;
      const up = previous[i]!;
      const upLeft = i >= bpp ? previous[i - bpp]! : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter ${filter}.`);
      }
      current[i] = (line[i]! + predictor) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4;
      const source = x * bpp;
      data[out] = current[source]!;
      data[out + 1] = current[source + 1]!;
      data[out + 2] = current[source + 2]!;
      data[out + 3] = bpp === 4 ? current[source + 3]! : 255;
    }
    previous = current;
  }
  return { width, height, data };
}

/** Counts bright pixels in a normalized region of the image. */
export function countBrightPixels(
  image: DecodedPng,
  region: { x0: number; y0: number; x1: number; y1: number; threshold: number },
): number {
  const left = Math.max(0, Math.floor(image.width * region.x0));
  const right = Math.min(image.width, Math.ceil(image.width * region.x1));
  const top = Math.max(0, Math.floor(image.height * region.y0));
  const bottom = Math.min(image.height, Math.ceil(image.height * region.y1));
  let count = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const i = (y * image.width + x) * 4;
      if (
        image.data[i]! >= region.threshold &&
        image.data[i + 1]! >= region.threshold &&
        image.data[i + 2]! >= region.threshold
      ) {
        count += 1;
      }
    }
  }
  return count;
}
